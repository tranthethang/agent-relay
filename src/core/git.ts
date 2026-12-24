import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { RelayError } from "./error.js";

export function gitProgramFor(platform: NodeJS.Platform = process.platform): string {
  return platform === "win32" ? String.raw`C:\Program Files\Git\cmd\git.exe` : "/usr/bin/git";
}

export const gitProgram = gitProgramFor();

export type DiffSize = {
  files: number;
  added: number;
  deleted: number;
};

export async function gitRoot(cwd: string): Promise<string> {
  try {
    return (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  } catch {
    throw new RelayError("not_found", "git root not found", "base");
  }
}

/**
 * Name of the main repository directory, also from a linked worktree. A submodule or a separate git
 * directory uses its own top level. Outside git, use the name of `cwd`.
 */
export async function mainRepoName(cwd: string): Promise<string> {
  try {
    const top = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
    const gitDir = (await git(cwd, ["rev-parse", "--git-dir"])).trim();
    const commonDir = (await git(cwd, ["rev-parse", "--git-common-dir"])).trim();
    // Git can print both directories relative to the real path of `cwd`.
    const base = await realpath(cwd);
    const common = resolve(base, commonDir);
    const linked = resolve(base, gitDir) !== common && basename(common) === ".git";
    return basename(linked ? dirname(common) : top);
  } catch {
    return basename(resolve(cwd));
  }
}

export async function gitHead(cwd: string, ref = "HEAD"): Promise<string> {
  let head: string;
  try {
    head = (await git(cwd, ["rev-parse", ref])).trim();
  } catch {
    throw new RelayError("validation", "git HEAD not found", "base");
  }
  if (head.length === 0) throw new RelayError("validation", "git HEAD not found", "base");
  return head;
}

// Run artifacts under .agent-relay/ are not part of the change.
const outsideRuns = [".", ":(exclude).agent-relay"];

export async function workTree(cwd: string): Promise<string> {
  let root: string;
  let indexPath: string;
  let repoObjects: string;
  try {
    root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
    indexPath = resolve(root, (await git(root, ["rev-parse", "--git-path", "index"])).trim());
    repoObjects = resolve(root, (await git(root, ["rev-parse", "--git-path", "objects"])).trim());
  } catch {
    throw new RelayError("validation", "git index not found", "base");
  }
  const objectDir = join(root, ".agent-relay", "objects");
  const tempDir = await mkdtemp(join(tmpdir(), "atry-index-"));
  const tempIndex = join(tempDir, "index");
  try {
    await mkdir(objectDir, { recursive: true });
    const indexEnv = { ...process.env, GIT_INDEX_FILE: tempIndex };
    const writeEnv = objectWriteEnv(indexEnv, objectDir, repoObjects);
    try {
      await copyFile(indexPath, tempIndex);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "ENOENT")) throw error;
    }
    await git(root, ["rm", "-rf", "--cached", "--ignore-unmatch", "--", ".agent-relay"], indexEnv);
    // `git add -A` errors when `.agent-relay` is ignored. `git add -A -f` also
    // hashes other ignored files, so update tracked paths and add untracked
    // paths that are not ignored.
    const tracked = await git(root, ["ls-files", "-z"], indexEnv);
    if (tracked.length > 0) await git(root, ["add", "-u", "--", ...outsideRuns], writeEnv);
    const untracked = await git(root, [
      "ls-files",
      "--others",
      "--exclude-standard",
      "-z",
      "--",
      ...outsideRuns,
    ], indexEnv);
    if (untracked.length > 0) {
      await git(
        root,
        ["add", "--pathspec-from-file=-", "--pathspec-file-nul", "--"],
        writeEnv,
        untracked,
      );
    }
    return (await git(root, ["write-tree"], writeEnv)).trim();
  } catch {
    throw new RelayError("validation", "git working tree hash failed", "base");
  } finally {
    await rm(tempDir, { recursive: true, force: true });
  }
}

// Changes outside .agent-relay/, staged or not, plus untracked files that are not ignored.
export async function treeStatus(cwd: string): Promise<string> {
  try {
    const root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
    return await git(root, ["status", "--porcelain", "--", ...outsideRuns]);
  } catch {
    throw new RelayError("validation", "git status failed", "tree");
  }
}

export async function changedPaths(cwd: string, from: string, to: string): Promise<string[]> {
  let text: string;
  try {
    const { root, env } = await repoDiffContext(cwd);
    text = await git(
      root,
      ["diff", "--name-only", "--no-renames", "-z", from, to, "--", ...outsideRuns],
      env,
    );
  } catch {
    throw new RelayError("validation", "git diff failed", "base");
  }
  return text.split("\0").filter((name) => name.length > 0);
}

export async function treeDiffSize(cwd: string, from: string, to: string): Promise<DiffSize> {
  let text: string;
  try {
    const { root, env } = await repoDiffContext(cwd);
    text = await git(
      root,
      ["diff", "--numstat", from, to, "--", ...outsideRuns],
      env,
    );
  } catch {
    throw new RelayError("validation", "git diff failed", "base");
  }
  let files = 0;
  let added = 0;
  let deleted = 0;
  for (const line of text.split("\n")) {
    if (line.length === 0) continue;
    const [add, del] = line.split("\t");
    files += 1;
    added += count(add);
    deleted += count(del);
  }
  return { files, added, deleted };
}

function count(value: string | undefined): number {
  if (value === undefined || !/^\d+$/.test(value)) return 0;
  return Number(value);
}

function objectWriteEnv(
  indexEnv: NodeJS.ProcessEnv,
  objectDir: string,
  repoObjects: string,
): NodeJS.ProcessEnv {
  return {
    ...indexEnv,
    GIT_OBJECT_DIRECTORY: objectDir,
    GIT_ALTERNATE_OBJECT_DIRECTORIES: appendAlternate(
      indexEnv.GIT_ALTERNATE_OBJECT_DIRECTORIES,
      repoObjects,
    ),
  };
}

// Diffs keep the repo object directory. New trees live under .agent-relay/objects.
async function repoDiffContext(
  cwd: string,
): Promise<{ root: string; env?: NodeJS.ProcessEnv }> {
  const root = (await git(cwd, ["rev-parse", "--show-toplevel"])).trim();
  const objectDir = join(root, ".agent-relay", "objects");
  if (!(await directoryExists(objectDir))) return { root };
  return {
    root,
    env: {
      ...process.env,
      GIT_ALTERNATE_OBJECT_DIRECTORIES: appendAlternate(
        process.env.GIT_ALTERNATE_OBJECT_DIRECTORIES,
        objectDir,
      ),
    },
  };
}

function appendAlternate(current: string | undefined, next: string): string {
  if (current === undefined || current.length === 0) return next;
  return `${current}${delimiter}${next}`;
}

async function directoryExists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

function git(
  cwd: string,
  args: string[],
  env?: NodeJS.ProcessEnv,
  input?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      gitProgram,
      args,
      { cwd, maxBuffer: 64 * 1024 * 1024, ...(env === undefined ? {} : { env }) },
      (error, stdout) => {
        if (error === null) {
          resolve(stdout);
          return;
        }
        reject(error instanceof Error ? error : new Error("git failed"));
      },
    );
    if (input !== undefined) child.stdin?.end(input);
  });
}
