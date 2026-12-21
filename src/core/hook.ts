import { mkdir, readFile, realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { rebuildRun } from "./cache.js";
import { findRelayDir, listRunNames } from "./discover.js";
import { RelayError } from "./error.js";
import { atomicWrite, isEnoent, readJson } from "./files.js";
import { gitRoot } from "./git.js";
import { guardPath, realExisting } from "./guard.js";
import { readPolicy } from "./policy.js";
import { runJsonSchema } from "./run.js";
import { schemaVersion } from "./vocab.js";

export const hookCommand = "atry hook check";
export const hookMatcher = "Edit|MultiEdit|Write|NotebookEdit";
const settingsRel = ".claude/settings.json";

export type HookInstallResult = {
  schema: 1;
  path: string;
  status: "added" | "present";
};

export type HookDecision = {
  hookSpecificOutput: {
    hookEventName: "PreToolUse";
    permissionDecision: "ask" | "deny";
    permissionDecisionReason: string;
  };
};

type Settings = Record<string, unknown>;

export function hookInstallText(result: HookInstallResult): string {
  return `path: ${result.path}\nhook: ${result.status}\n`;
}

// Project settings only; a user-level settings file is outside this repo.
export async function installHook(cwd: string, tool: string): Promise<HookInstallResult> {
  if (tool !== "claude-code") {
    throw new RelayError("usage", "hook install supports only claude-code", "tool");
  }
  const path = join(await gitRoot(cwd), ".claude", "settings.json");
  const settings = await readSettings(path);
  const hooks = objectField(settings.hooks, "hooks");
  const preToolUse = arrayField(hooks.PreToolUse, "hooks.PreToolUse");
  if (preToolUse.some(runsHookCommand)) {
    return { schema: schemaVersion, path, status: "present" };
  }
  preToolUse.push({ matcher: hookMatcher, hooks: [{ type: "command", command: hookCommand }] });
  hooks.PreToolUse = preToolUse;
  settings.hooks = hooks;
  await mkdir(dirname(path), { recursive: true });
  await atomicWrite(path, `${JSON.stringify(settings, null, 2)}\n`);
  return { schema: schemaVersion, path, status: "added" };
}

// Returns null when the edit may go ahead without a question.
export async function hookCheck(inputText: string): Promise<HookDecision | null> {
  const input = parseHookInput(inputText);
  if (input.path === undefined) return null;
  let relayDir: string;
  try {
    relayDir = await findRelayDir(input.cwd);
  } catch (error) {
    if (error instanceof RelayError && error.code === "not_found") return null;
    throw error;
  }
  const runNames = await listRunNames(relayDir);
  if (runNames.length === 0) return null;
  const root = await gitRoot(relayDir);
  if (!(await underRoot(root, input.path))) return null;
  const outside: { name: string; strict: boolean }[] = [];
  for (const name of runNames) {
    const runDir = join(relayDir, name);
    if (await isCachedNonImplementing(runDir)) continue;
    const loaded = await rebuildRun(runDir);
    if (loaded.run.state.lifecycle !== "implementing") continue;
    if ((await guardPath(runDir, input.path, undefined, { root, loaded })).allowed) return null;
    const policy = await readPolicy(runDir, loaded.run.base);
    outside.push({ name, strict: policy.strict.scope });
  }
  if (outside.length === 0) return null;
  const names = outside.map((run) => run.name).join(", ");
  return {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: outside.some((run) => run.strict) ? "deny" : "ask",
      permissionDecisionReason: `${input.path} is outside the in-progress task files of ${names}. `
        + "Start the task that lists this file, or amend the plan.",
    },
  };
}

async function isCachedNonImplementing(runDir: string): Promise<boolean> {
  try {
    const parsed = runJsonSchema.safeParse(await readJson(join(runDir, "run.json")));
    return parsed.success && parsed.data.state.lifecycle !== "implementing";
  } catch (error) {
    if (isEnoent(error) || error instanceof RelayError) return false;
    throw error;
  }
}

// A path outside the root, or the root itself, is not under it.
// A name such as `..cache` is under the root, so only `..` and `..<sep>` mean outside.
async function underRoot(root: string, path: string): Promise<boolean> {
  const rel = relative(await realpath(root), await realExisting(path));
  return rel.length > 0 && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

function parseHookInput(text: string): { cwd: string; path?: string } {
  const value = JSON.parse(text) as unknown;
  if (!isRecord(value)) throw new RelayError("validation", "hook input must be an object");
  const cwd = typeof value.cwd === "string" ? value.cwd : process.cwd();
  const toolInput = isRecord(value.tool_input) ? value.tool_input : {};
  const raw = stringField(toolInput.file_path) ?? stringField(toolInput.notebook_path);
  if (raw === undefined) return { cwd };
  return { cwd, path: isAbsolute(raw) ? raw : resolve(cwd, raw) };
}

async function readSettings(path: string): Promise<Settings> {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    if (isEnoent(error)) return {};
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new RelayError("validation", "invalid JSON", settingsRel);
  }
  if (!isRecord(value)) {
    throw new RelayError("validation", "settings must be an object", settingsRel);
  }
  return value;
}

function objectField(value: unknown, field: string): Settings {
  if (value === undefined) return {};
  if (!isRecord(value)) {
    throw new RelayError("validation", "must be an object", `${settingsRel}:${field}`);
  }
  return value;
}

function arrayField(value: unknown, field: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new RelayError("validation", "must be an array", `${settingsRel}:${field}`);
  }
  return value as unknown[];
}

function runsHookCommand(entry: unknown): boolean {
  if (!isRecord(entry) || !Array.isArray(entry.hooks)) return false;
  return entry.hooks.some((hook: unknown) => isRecord(hook) && hook.command === hookCommand);
}

function stringField(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
