import { execFile } from "node:child_process";
import { readFile, realpath, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { fromZod, RelayError } from "./error.js";
import { isEnoent } from "./files.js";
import { gitProgram, gitRoot } from "./git.js";

const execFileAsync = promisify(execFile);

const docsPathSchema = z.string().min(1)
  .refine((value) => !isAbsolute(value), "docs path must be repo-relative")
  .refine((value) => !value.split(/[\\/]/).includes(".."), "docs path cannot contain ..");

export const policySchema = z.object({
  schema: z.literal(1),
  requireReviews: z.array(z.enum(["self", "cross"])).min(1)
    .refine((items) => new Set(items).size === items.length, "review kinds must be unique"),
  smallChange: z.number().int().nonnegative(),
  testCommand: z.string().optional(),
  worktree: z.object({
    enabled: z.boolean(),
    dir: z.string().min(1).optional(),
  }).strict().optional(),
  docs: z.object({
    paths: z.array(docsPathSchema),
  }).strict().optional(),
  strict: z.object({
    scope: z.boolean().default(false),
    plan: z.boolean().default(false),
    reviewIntegrity: z.boolean().default(false),
  }).strict().default({ scope: false, plan: false, reviewIntegrity: false }),
}).strict();

export function policyDocsPaths(policy: Policy): string[] | null {
  return policy.docs === undefined ? null : [...policy.docs.paths];
}

export type Policy = z.infer<typeof policySchema>;

export const defaultPolicy: Policy = {
  schema: 1,
  requireReviews: ["self", "cross"],
  smallChange: 20,
  strict: { scope: false, plan: false, reviewIntegrity: false },
};

export const policyPresets = {
  lenient: {
    schema: 1,
    requireReviews: ["self"],
    smallChange: 100,
    worktree: { enabled: false },
    strict: { scope: false, plan: false, reviewIntegrity: false },
  },
  standard: {
    ...defaultPolicy,
    requireReviews: [...defaultPolicy.requireReviews],
    worktree: { enabled: false },
    strict: { ...defaultPolicy.strict },
  },
  strict: {
    schema: 1,
    requireReviews: ["self", "cross"],
    smallChange: 0,
    worktree: { enabled: false },
    strict: { scope: true, plan: true, reviewIntegrity: true },
  },
} as const satisfies Record<string, Policy>;

export type PolicyPreset = keyof typeof policyPresets;

export const policyTemplate: Policy = policyPresets.standard;

export type PolicyInitResult = { schema: 1; path: string; preset: PolicyPreset };

export type PolicyCheckResult = { schema: 1; path: string; policy: Policy };

export async function readPolicy(cwd: string, base: string): Promise<Policy> {
  let text: string;
  try {
    const result = await execFileAsync(gitProgram, ["show", `${base}:.agent-relay.json`], {
      cwd,
      // The missing-file check reads git's English message.
      env: { ...process.env, LC_ALL: "C" },
    });
    text = result.stdout;
  } catch (error) {
    const stderr = error instanceof Error && "stderr" in error ? String(error.stderr) : "";
    if (
      stderr.includes(".agent-relay.json")
      && (stderr.includes("does not exist") || stderr.includes("exists on disk, but not in"))
    ) {
      return { ...defaultPolicy, requireReviews: [...defaultPolicy.requireReviews] };
    }
    throw new RelayError("validation", "could not read policy from base", ".agent-relay.json");
  }
  const policy = parsePolicy(text);
  if (policy.worktree?.dir !== undefined) {
    await validateWorktreeDir(await gitRoot(cwd), policy.worktree.dir);
  }
  return policy;
}

export function parsePolicy(text: string): Policy {
  let value: unknown;
  try {
    value = JSON.parse(text) as unknown;
  } catch {
    throw new RelayError("validation", "invalid JSON", ".agent-relay.json");
  }
  const parsed = policySchema.safeParse(value);
  if (!parsed.success) {
    const issue = fromZod(parsed.error);
    throw new RelayError(
      "validation",
      issue.message,
      issue.fieldPath.length === 0 ? ".agent-relay.json" : `.agent-relay.json:${issue.fieldPath}`,
    );
  }
  return parsed.data;
}

export async function initPolicy(cwd: string, preset = "standard"): Promise<PolicyInitResult> {
  if (!isPolicyPreset(preset)) {
    throw new RelayError("usage", "preset must be lenient, standard, or strict", "preset");
  }
  const path = join(await gitRoot(cwd), ".agent-relay.json");
  try {
    await writeFile(path, `${JSON.stringify(policyPresets[preset], null, 2)}\n`, { flag: "wx" });
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new RelayError("gate", ".agent-relay.json already exists", ".agent-relay.json");
    }
    throw error;
  }
  return { schema: 1, path, preset };
}

export async function checkPolicy(cwd: string): Promise<PolicyCheckResult> {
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
  const policy = parsePolicy(text);
  if (policy.worktree?.dir !== undefined) {
    await validateWorktreeDir(root, policy.worktree.dir);
  }
  return { schema: 1, path, policy };
}

export async function validateWorktreeDir(root: string, dir: string | undefined): Promise<void> {
  if (dir === undefined) return;
  const canonicalRoot = await realpath(root);
  const canonicalTarget = await canonicalPath(resolve(root, dir));
  const rel = relative(canonicalRoot, canonicalTarget);
  if (rel === "" || (!rel.startsWith("..") && !isAbsolute(rel))) {
    throw new RelayError(
      "validation",
      "worktree directory cannot be inside the repository",
      ".agent-relay.json:worktree.dir",
    );
  }
}

async function canonicalPath(filePath: string): Promise<string> {
  try {
    return await realpath(filePath);
  } catch (error) {
    if (!isEnoent(error)) throw error;
    const parent = dirname(filePath);
    if (parent === filePath) return filePath;
    return join(await canonicalPath(parent), basename(filePath));
  }
}

function isPolicyPreset(value: string): value is PolicyPreset {
  return Object.hasOwn(policyPresets, value);
}
