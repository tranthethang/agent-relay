import { readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RelayError } from "./error.js";
import { isEnoent } from "./files.js";
import { gitRoot } from "./git.js";
import { parsePolicy, policyDocsPaths } from "./policy.js";
import { schemaVersion } from "./vocab.js";

const docDirCandidates = ["docs", "documents", "specs"] as const;
const docFileCandidates = ["README.md", "CONTRIBUTING.md"] as const;

export type DocsDetectResult = {
  schema: typeof schemaVersion;
  candidates: string[];
  configured: boolean;
  paths: string[] | null;
};

export type DocsInitResult = {
  schema: typeof schemaVersion;
  path: string;
  paths: string[];
};

export async function detectDocs(cwd: string): Promise<DocsDetectResult> {
  const root = await gitRoot(cwd);
  const candidates = await findDocCandidates(root);
  const policyPath = join(root, ".agent-relay.json");
  let configured = false;
  let paths: string[] | null = null;
  try {
    const text = await readFile(policyPath, "utf8");
    const policy = parsePolicy(text);
    const docsPaths = policyDocsPaths(policy);
    if (docsPaths !== null) {
      configured = true;
      paths = docsPaths;
    }
  } catch (error) {
    if (!isEnoent(error)) throw error;
  }
  return {
    schema: schemaVersion,
    candidates,
    configured,
    paths,
  };
}

export async function initDocs(cwd: string, rawPaths: string): Promise<DocsInitResult> {
  const root = await gitRoot(cwd);
  const path = join(root, ".agent-relay.json");
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isEnoent(error)) {
      throw new RelayError("not_found", ".agent-relay.json not found", ".agent-relay.json");
    }
    throw error;
  }
  parsePolicy(text);
  const parsed = JSON.parse(text) as Record<string, unknown>;
  const paths = parseDocsPathsArg(rawPaths);
  const updated = { ...parsed, docs: { paths } };
  const serialized = `${JSON.stringify(updated, null, 2)}\n`;
  parsePolicy(serialized);
  await writeFile(path, serialized, "utf8");
  return {
    schema: schemaVersion,
    path,
    paths,
  };
}

export function detectDocsText(result: DocsDetectResult): string {
  const lines = [
    `configured: ${result.configured}`,
    `paths: ${result.paths === null ? "(not configured)" : (result.paths.join(", ") || "(none)")}`,
    `candidates: ${result.candidates.join(", ") || "(none)"}`,
  ];
  return `${lines.join("\n")}\n`;
}

export function initDocsText(result: DocsInitResult): string {
  return `path: ${result.path}\ndocs.paths: ${
    result.paths.join(", ") || "(none)"
  }\ncommit the file to apply it\n`;
}

function parseDocsPathsArg(rawPaths: string): string[] {
  if (rawPaths.trim() === "") return [];
  return rawPaths.split(",").map((entry) => entry.trim());
}

async function findDocCandidates(root: string): Promise<string[]> {
  const found: string[] = [];
  for (const name of docDirCandidates) {
    if (await pathMatches(join(root, name), "dir")) found.push(name);
  }
  for (const name of docFileCandidates) {
    if (await pathMatches(join(root, name), "file")) found.push(name);
  }
  return found;
}

async function pathMatches(target: string, kind: "dir" | "file"): Promise<boolean> {
  try {
    const info = await stat(target);
    return kind === "dir" ? info.isDirectory() : info.isFile();
  } catch (error) {
    if (isEnoent(error)) return false;
    throw error;
  }
}
