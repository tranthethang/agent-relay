import { realpath } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type RebuildResult, rebuildRun } from "./cache.js";
import { exitCodes } from "./error.js";
import { isEnoent, readJson } from "./files.js";
import { gitRoot } from "./git.js";
import { normalizePath, pathsOverlap } from "./overlap.js";
import { type PlanIndex, planIndexSchema } from "./tasks.js";
import { schemaVersion } from "./vocab.js";

const runRoot = ".agent-relay";

export type GuardResult = {
  schema: 1;
  allowed: boolean;
  task: string | null;
};

export function guardText(result: GuardResult): string {
  const lines = [`allowed: ${result.allowed ? "yes" : "no"}`];
  if (result.task !== null) lines.push(`task: ${result.task}`);
  return `${lines.join("\n")}\n`;
}

export async function guardPath(
  runDir: string,
  inputPath: string,
  session?: string,
  preloaded?: { root?: string; loaded?: RebuildResult },
): Promise<GuardResult> {
  const root = preloaded?.root ?? await gitRoot(runDir);
  const relativePath = await repoRelative(root, inputPath);
  if (relativePath === null) return { schema: schemaVersion, allowed: false, task: null };
  if (relativePath === runRoot || relativePath.startsWith(`${runRoot}/`)) {
    return { schema: schemaVersion, allowed: true, task: null };
  }
  const loaded = preloaded?.loaded ?? await rebuildRun(runDir);
  const index = planIndexSchema.parse(await readJson(join(runDir, "10-plan", "index.json")));
  const task = coveringTask(index, loaded.run.state.tasks, relativePath, session);
  if (task === null) return { schema: schemaVersion, allowed: false, task: null };
  return { schema: schemaVersion, allowed: true, task };
}

export function guardExit(result: GuardResult): number {
  return result.allowed ? exitCodes.ok : exitCodes.gate;
}

// Real path of the nearest existing ancestor, with the missing tail joined back.
// ENOTDIR (a path through a regular file, such as README.md/x) walks up like ENOENT.
export async function realExisting(path: string): Promise<string> {
  try {
    return await realpath(path);
  } catch (error) {
    if (!isEnoent(error) && !isEnotdir(error)) throw error;
    const parent = dirname(path);
    if (parent === path) return path;
    return join(await realExisting(parent), basename(path));
  }
}

function isEnotdir(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOTDIR";
}

async function repoRelative(root: string, inputPath: string): Promise<string | null> {
  const slashed = inputPath.replaceAll("\\", "/");
  const absolute = resolve(slashed);
  const rel = relative(await realpath(root), await realExisting(absolute));
  if (rel.length === 0 || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return null;
  }
  try {
    return normalizePath(rel.split(sep).join("/"));
  } catch {
    return null;
  }
}

function coveringTask(
  index: PlanIndex,
  tasks: readonly { id: string; status: string; session?: string }[],
  path: string,
  session: string | undefined,
): string | null {
  for (const item of index.tasks) {
    const state = tasks.find((task) => task.id === item.id);
    if (state?.status !== "in-progress") continue;
    if (session !== undefined && state.session !== session) continue;
    if (item.files.some((file) => pathsOverlap(path, file))) return item.id;
  }
  return null;
}
