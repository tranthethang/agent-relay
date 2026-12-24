// Behavioral eval layer that drives the real CLI.
//
// Usage:
//   node --experimental-strip-types evals/real.ts [--scenario NAME] [--drift]
//
// Each scenario creates a temporary git repository and a temporary HOME. It
// runs `node dist/atry.js` with `ATRY_DEV=1`. It asserts exit codes, JSON
// fields, file contents, and git state. It never calls a model. The only server
// it contacts is a fake agentmemory server on 127.0.0.1 inside this process.
//
// `--drift` flips one recorded expectation on purpose. The harness must then
// fail, which shows that a behavior drift is caught.

import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const cliPath = join(here, "..", "dist", "atry.js");

type Cmd = { code: number; stdout: string; stderr: string };

type Check = { failures: string[]; steps: number };

type Context = {
  repo: string;
  home: string;
  env: NodeJS.ProcessEnv;
  drift: boolean;
  root: string;
};

export type RealResult = {
  scenario: string;
  steps: number;
  failures: string[];
};

type Scenario = {
  name: string;
  summary: string;
  run: (check: Check, ctx: Context) => Promise<void>;
};

class ScenarioStop extends Error {}

const readyOverview = `# Overview

## Goal

Ship the eval fixture.

## Non-goals

Nothing else.

## Decisions

Use one task.

## Constraints

Stay small.
`;

function taskText(title: string): string {
  return `# ${title}\n\n## Detail\n\nDo the task.\n\n## Acceptance\n\n- It works.\n`;
}

function exec(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<Cmd> {
  return new Promise((resolve) => {
    execFile(
      command,
      args,
      { cwd, env, encoding: "utf8", windowsHide: true },
      (error, stdout, stderr) => {
        const code = error === null
          ? 0
          : typeof error.code === "number"
          ? error.code
          : 1;
        resolve({ code, stdout: String(stdout), stderr: String(stderr) });
      },
    );
  });
}

function oneLine(text: string): string {
  return text.trim().replace(/\s+/g, " ").slice(0, 200);
}

function expectExit(check: Check, cmd: Cmd, expected: number, label: string): void {
  if (cmd.code === expected) return;
  check.failures.push(
    `${label}: exit ${cmd.code} does not match ${expected} (${oneLine(cmd.stderr)})`,
  );
  throw new ScenarioStop();
}

function expectText(check: Check, cmd: Cmd, needle: string, label: string): void {
  const haystack = `${cmd.stdout}\n${cmd.stderr}`;
  if (haystack.includes(needle)) return;
  check.failures.push(`${label}: output does not contain "${needle}"`);
}

function parseJson(check: Check, cmd: Cmd, label: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(cmd.stdout);
  } catch {
    check.failures.push(`${label}: stdout is not JSON`);
    throw new ScenarioStop();
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    check.failures.push(`${label}: stdout is not a JSON object`);
    throw new ScenarioStop();
  }
  return value as Record<string, unknown>;
}

function expectField(
  check: Check,
  value: Record<string, unknown>,
  field: string,
  expected: unknown,
  label: string,
): void {
  const actual = value[field];
  if (JSON.stringify(actual) === JSON.stringify(expected)) return;
  check.failures.push(
    `${label}: ${field} is ${JSON.stringify(actual)}, expected ${JSON.stringify(expected)}`,
  );
}

function textField(
  check: Check,
  value: Record<string, unknown>,
  field: string,
  label: string,
): string {
  const actual = value[field];
  if (typeof actual === "string" && actual.length > 0) return actual;
  check.failures.push(`${label}: ${field} is not a non-empty string`);
  throw new ScenarioStop();
}

async function cli(check: Check, ctx: Context, args: string[]): Promise<Cmd> {
  check.steps += 1;
  return exec(process.execPath, [cliPath, ...args], ctx.repo, ctx.env);
}

async function git(ctx: Context, args: string[], cwd = ctx.repo): Promise<string> {
  const result = await exec(
    "git",
    ["-c", "user.email=eval@example.com", "-c", "user.name=eval", ...args],
    cwd,
    ctx.env,
  );
  if (result.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${oneLine(result.stderr)}`);
  }
  return result.stdout;
}

async function commitAll(ctx: Context, message: string, cwd = ctx.repo): Promise<void> {
  await git(ctx, ["add", "-A"], cwd);
  await git(ctx, ["commit", "-m", message], cwd);
}

async function write(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

async function newRun(check: Check, ctx: Context, slug: string): Promise<string> {
  const result = await cli(check, ctx, ["run", "new", "--slug", slug, "--title", slug, "--json"]);
  expectExit(check, result, 0, `run new ${slug}`);
  return textField(check, parseJson(check, result, `run new ${slug}`), "path", `run new ${slug}`);
}

async function writePlan(
  check: Check,
  ctx: Context,
  runPath: string,
  taskFiles: string[][],
): Promise<void> {
  const plan = join(runPath, "10-plan");
  const tasks = taskFiles.map((files, index) => ({
    title: `Task ${index + 1}`,
    deps: [],
    files,
  }));
  await write(join(plan, "overview.md"), readyOverview);
  await write(join(plan, "tasks.input.json"), `${JSON.stringify({ schema: 1, tasks })}\n`);
  expectExit(check, await cli(check, ctx, ["plan", "done", runPath]), 0, "plan done");
  for (let index = 0; index < taskFiles.length; index += 1) {
    await write(join(plan, `T${index + 1}.md`), taskText(`T${index + 1}: Task ${index + 1}`));
  }
}

async function approveAndImplement(check: Check, ctx: Context, runPath: string): Promise<void> {
  expectExit(
    check,
    await cli(check, ctx, ["approve", runPath, "--via", "arg"]),
    0,
    "approve",
  );
  expectExit(
    check,
    await cli(check, ctx, ["stage", "start", runPath, "implement", "--tool", "cursor"]),
    0,
    "stage start implement",
  );
}

async function reachReview(check: Check, ctx: Context, runPath: string): Promise<void> {
  await writePlan(check, ctx, runPath, [["notes.txt"]]);
  await approveAndImplement(check, ctx, runPath);
  expectExit(
    check,
    await cli(check, ctx, ["task", "skip", runPath, "T1", "--reason", "eval fixture"]),
    0,
    "task skip",
  );
  expectExit(
    check,
    await cli(check, ctx, ["stage", "done", runPath, "implement", "--tool", "cursor"]),
    0,
    "stage done implement",
  );
}

async function writeReviewPair(
  check: Check,
  started: Record<string, unknown>,
  kind: "self" | "cross",
  question: string | undefined,
  findings: { id: string; severity: string; status: string }[] = [],
): Promise<void> {
  const markdown = textField(check, started, "markdown", `review new ${kind}`);
  const jsonPath = textField(check, started, "json", `review new ${kind}`);
  const open = question === undefined ? [] : [{ q: question, a: "Stop", b: "Close anyway" }];
  const cards = question === undefined
    ? ""
    : `\n- Q1: ${question}\n  - a. Stop\n  - b. Close anyway\n`;
  const lines = findings.map((finding) => `\n- ${finding.id}: eval defect\n`).join("");
  await write(markdown, `# ${kind}\n\n## Findings\n${lines}${cards}\n## Acceptance\n`);
  await write(
    jsonPath,
    `${
      JSON.stringify({
        schema: 1,
        kind,
        tool: kind === "self" ? "cursor" : "codex",
        model: kind === "self" ? "unknown" : "gpt-5.4",
        findings: findings.map((finding) => ({
          ...finding,
          file: null,
          line: null,
          evidence: "eval fixture",
        })),
        open,
      })
    }\n`,
  );
}

async function planGate(check: Check, ctx: Context): Promise<void> {
  const runPath = await newRun(check, ctx, "real-plan");
  expectExit(
    check,
    await cli(check, ctx, ["stage", "start", runPath, "plan", "--tool", "cursor"]),
    0,
    "stage start plan",
  );
  expectExit(check, await cli(check, ctx, ["plan", "new", runPath]), 0, "plan new");
  await write(
    join(runPath, "10-plan", "tasks.input.json"),
    `${JSON.stringify({ schema: 1, tasks: [] })}\n`,
  );
  // A drift run expects the wrong exit code. The harness must fail.
  const empty = await cli(check, ctx, ["plan", "done", runPath]);
  expectExit(check, empty, ctx.drift ? 0 : 4, "plan done with no tasks");
  expectText(check, empty, "plan has no tasks", "plan done with no tasks");

  await write(
    join(runPath, "10-plan", "tasks.input.json"),
    `${
      JSON.stringify({
        schema: 1,
        tasks: [{ title: "One", deps: [], files: ["notes.txt"] }],
      })
    }\n`,
  );
  const done = await cli(check, ctx, ["plan", "done", runPath]);
  expectExit(check, done, 0, "plan done");
  const index = JSON.parse(
    await readFile(join(runPath, "10-plan", "index.json"), "utf8"),
  ) as { tasks?: { id?: string }[] };
  if (index.tasks?.[0]?.id !== "T1") {
    check.failures.push("plan done: index.json does not name T1");
  }

  const preview = await cli(check, ctx, ["approve", runPath, "--preview", "--json"]);
  expectExit(check, preview, 0, "approve preview");
  expectField(
    check,
    parseJson(check, preview, "approve preview"),
    "ready",
    false,
    "approve preview",
  );

  const refused = await cli(check, ctx, ["approve", runPath, "--via", "arg"]);
  expectExit(check, refused, 4, "approve an incomplete plan");
  expectText(check, refused, "plan is not ready", "approve an incomplete plan");
  expectExit(
    check,
    await cli(check, ctx, ["stage", "start", runPath, "implement", "--tool", "cursor"]),
    4,
    "stage start implement before approve",
  );

  await write(join(runPath, "10-plan", "overview.md"), readyOverview);
  await write(join(runPath, "10-plan", "T1.md"), taskText("T1: One"));
  const ready = await cli(check, ctx, ["approve", runPath, "--preview", "--json"]);
  expectExit(check, ready, 0, "approve preview after the fill");
  expectField(
    check,
    parseJson(check, ready, "approve preview"),
    "ready",
    true,
    "approve preview after the fill",
  );
  const approved = await cli(check, ctx, ["approve", runPath, "--via", "arg", "--json"]);
  expectExit(check, approved, 0, "approve");
  expectField(check, parseJson(check, approved, "approve"), "approved", true, "approve");
  expectExit(
    check,
    await cli(check, ctx, ["stage", "start", runPath, "implement", "--tool", "cursor"]),
    0,
    "stage start implement",
  );
}

async function externalWorktreeFlow(check: Check, ctx: Context): Promise<void> {
  await write(
    join(ctx.repo, ".agent-relay.json"),
    `${JSON.stringify({ schema: 1, requireReviews: ["self"], smallChange: 0 })}\n`,
  );
  await commitAll(ctx, "policy");
  const wtDir = join(dirname(ctx.repo), "ext-wt");
  await git(ctx, ["worktree", "add", "-b", "ext-worktree-branch", wtDir, "HEAD"]);
  try {
    const wtCtx: Context = { ...ctx, repo: wtDir };
    const runPath = await newRun(check, wtCtx, "real-ext-worktree");
    await writePlan(check, wtCtx, runPath, [["a.txt"]]);
    await approveAndImplement(check, wtCtx, runPath);
    expectExit(
      check,
      await cli(check, wtCtx, ["task", "start", runPath, "T1"]),
      0,
      "task start in external worktree",
    );
    await write(join(wtDir, "a.txt"), "external\n");
    await write(join(runPath, "20-implement", "T1.md"), "# T1\n\n## Files\n\n- `a.txt`\n");
    await commitAll(wtCtx, "task one", wtDir);
    expectExit(
      check,
      await cli(check, wtCtx, ["task", "done", runPath, "T1"]),
      0,
      "task done in external worktree",
    );
    expectExit(
      check,
      await cli(check, wtCtx, ["stage", "done", runPath, "implement", "--tool", "cursor"]),
      0,
      "stage done implement in external worktree",
    );
    const selfNew = await cli(check, wtCtx, [
      "review",
      "new",
      runPath,
      "self",
      "--tool",
      "cursor",
      "--json",
    ]);
    expectExit(check, selfNew, 0, "review new self in external worktree");
    const review = parseJson(check, selfNew, "review new self");
    await write(
      textField(check, review, "markdown", "review new self"),
      "# self\n\n## Findings\n\n## Acceptance\n\n- T1: met\n",
    );
    expectExit(
      check,
      await cli(check, wtCtx, ["review", "done", runPath, "self"]),
      0,
      "review done self in external worktree",
    );
    expectExit(
      check,
      await cli(check, wtCtx, ["close", runPath, "--via", "confirm"]),
      0,
      "close in external worktree",
    );
  } finally {
    await git(ctx, ["worktree", "remove", "--force", wtDir]);
  }
}

async function closeAck(check: Check, ctx: Context): Promise<void> {
  await write(
    join(ctx.repo, ".agent-relay.json"),
    `${JSON.stringify({ schema: 1, requireReviews: ["self"], smallChange: 0 })}\n`,
  );
  await commitAll(ctx, "policy");

  const openRun = await newRun(check, ctx, "real-close-open");
  await reachReview(check, ctx, openRun);
  const selfNew = await cli(check, ctx, [
    "review",
    "new",
    openRun,
    "self",
    "--tool",
    "cursor",
    "--json",
  ]);
  expectExit(check, selfNew, 0, "review new self");
  await writeReviewPair(
    check,
    parseJson(check, selfNew, "review new self"),
    "self",
    "Continue?",
  );
  expectExit(
    check,
    await cli(check, ctx, ["review", "done", openRun, "self"]),
    0,
    "review done self",
  );
  const unacked = await cli(check, ctx, [
    "close",
    openRun,
    "--via",
    "confirm",
    "--ack-warnings",
  ]);
  expectExit(check, unacked, 4, "soft close with an open question");
  expectText(
    check,
    unacked,
    "open: latest review has open questions",
    "soft close with an open question",
  );
  const opened = await cli(check, ctx, [
    "close",
    openRun,
    "--via",
    "confirm",
    "--ack-open",
    "--json",
  ]);
  expectExit(check, opened, 0, "soft close with --ack-open");
  expectField(check, parseJson(check, opened, "soft close"), "lifecycle", "closed", "soft close");

  const deltaRun = await newRun(check, ctx, "real-close-delta");
  await reachReview(check, ctx, deltaRun);
  expectExit(
    check,
    await cli(check, ctx, ["review", "new", deltaRun, "self", "--tool", "cursor"]),
    0,
    "review new self",
  );
  expectExit(
    check,
    await cli(check, ctx, ["review", "done", deltaRun, "self"]),
    0,
    "review done self",
  );
  expectExit(
    check,
    await cli(check, ctx, [
      "review",
      "new",
      deltaRun,
      "cross",
      "--tool",
      "codex",
      "--model",
      "gpt-5.4",
    ]),
    0,
    "review new cross",
  );
  await write(join(ctx.repo, "fix.txt"), "fixed during the review\n");
  expectExit(
    check,
    await cli(check, ctx, ["review", "done", deltaRun, "cross"]),
    0,
    "review done cross",
  );
  const blocked = await cli(check, ctx, [
    "close",
    deltaRun,
    "--via",
    "confirm",
    "--ack-warnings",
  ]);
  expectExit(check, blocked, 4, "soft close with a cross-review delta");
  expectText(check, blocked, "review.self", "soft close with a cross-review delta");
  expectText(check, blocked, "no later self-review", "soft close with a cross-review delta");

  expectExit(
    check,
    await cli(check, ctx, ["review", "new", deltaRun, "self", "--tool", "cursor"]),
    0,
    "review new self after the delta",
  );
  expectExit(
    check,
    await cli(check, ctx, ["review", "done", deltaRun, "self"]),
    0,
    "review done self after the delta",
  );
  const closed = await cli(check, ctx, ["close", deltaRun, "--via", "confirm", "--json"]);
  expectExit(check, closed, 0, "soft close after the later self-review");
  expectField(
    check,
    parseJson(check, closed, "soft close after the later self-review"),
    "lifecycle",
    "closed",
    "soft close after the later self-review",
  );
}

// The decision command runs exactly as the CLI printed it. The same command
// without its ack flags is refused, so the flags in `onYes` are required.
async function decisionClose(check: Check, ctx: Context): Promise<void> {
  await write(
    join(ctx.repo, ".agent-relay.json"),
    `${JSON.stringify({ schema: 1, requireReviews: ["self"], smallChange: 0 })}\n`,
  );
  await commitAll(ctx, "policy");
  const run = await newRun(check, ctx, "real-decision-close");
  await reachReview(check, ctx, run);
  const selfNew = await cli(check, ctx, [
    "review",
    "new",
    run,
    "self",
    "--tool",
    "cursor",
    "--json",
  ]);
  expectExit(check, selfNew, 0, "review new self");
  await writeReviewPair(check, parseJson(check, selfNew, "review new self"), "self", "Continue?");
  expectExit(check, await cli(check, ctx, ["review", "done", run, "self"]), 0, "review done self");

  const preview = await cli(check, ctx, ["close", run, "--preview", "--json"]);
  expectExit(check, preview, 0, "close preview");
  const decision = parseJson(check, preview, "close preview").decision as
    | { onYes?: string | null }
    | undefined;
  const onYes = decision?.onYes;
  if (typeof onYes !== "string") {
    check.failures.push("close preview: decision.onYes is not a command");
    return;
  }
  const args = onYes.split(" ").slice(1);
  const stripped = args.filter((arg) => arg !== "--ack-open" && arg !== "--ack-warnings");
  const refused = await cli(check, ctx, stripped);
  expectExit(check, refused, 4, "decision command without its ack flags");
  const closed = await cli(check, ctx, [...args, "--json"]);
  expectExit(check, closed, 0, "decision.onYes as given");
  expectField(check, parseJson(check, closed, "decision close"), "lifecycle", "closed", "decision");
}

// An open high finding refuses close with exit 4. A later review that sets it fixed lets close pass.
async function highFindingGate(check: Check, ctx: Context): Promise<void> {
  await write(
    join(ctx.repo, ".agent-relay.json"),
    `${JSON.stringify({ schema: 1, requireReviews: ["self"], smallChange: 0 })}\n`,
  );
  await commitAll(ctx, "policy");
  const run = await newRun(check, ctx, "real-high-finding");
  await reachReview(check, ctx, run);
  const round = async (status: string): Promise<void> => {
    const started = await cli(check, ctx, [
      "review",
      "new",
      run,
      "self",
      "--tool",
      "cursor",
      "--json",
    ]);
    expectExit(check, started, 0, `review new self (${status})`);
    await writeReviewPair(
      check,
      parseJson(check, started, `review new self (${status})`),
      "self",
      undefined,
      [{ id: "F1", severity: "high", status }],
    );
    expectExit(
      check,
      await cli(check, ctx, ["review", "done", run, "self"]),
      0,
      `review done self (${status})`,
    );
  };
  await round("open");
  const preview = await cli(check, ctx, ["close", run, "--preview", "--json"]);
  expectExit(check, preview, 0, "close preview with an open high finding");
  expectText(check, preview, "open high finding: self F1", "close preview");
  const refused = await cli(check, ctx, [
    "close",
    run,
    "--via",
    "confirm",
    "--ack-warnings",
    "--ack-open",
  ]);
  expectExit(check, refused, 4, "close with an open high finding");
  expectText(check, refused, "open high finding: self F1", "close with an open high finding");
  await round("fixed");
  const closed = await cli(check, ctx, ["close", run, "--via", "confirm", "--json"]);
  expectExit(check, closed, 0, "close after the finding is fixed");
  expectField(
    check,
    parseJson(check, closed, "close after the finding is fixed"),
    "lifecycle",
    "closed",
    "close after the finding is fixed",
  );
}

// A review without a line for each task that is not skipped is refused. The line lets it pass.
async function acceptanceGate(check: Check, ctx: Context): Promise<void> {
  const run = await newRun(check, ctx, "real-acceptance");
  await writePlan(check, ctx, run, [["notes.txt"], ["other.txt"]]);
  await approveAndImplement(check, ctx, run);
  for (
    const [args, label] of [
      [["task", "start", run, "T1"], "task start T1"],
      [["task", "done", run, "T1"], "task done T1"],
      [["task", "skip", run, "T2", "--reason", "eval fixture"], "task skip T2"],
      [["stage", "done", run, "implement", "--tool", "cursor"], "stage done implement"],
    ] as const
  ) {
    expectExit(check, await cli(check, ctx, [...args]), 0, label);
  }
  const started = await cli(check, ctx, [
    "review",
    "new",
    run,
    "self",
    "--tool",
    "cursor",
    "--json",
  ]);
  expectExit(check, started, 0, "review new self");
  const pair = parseJson(check, started, "review new self");
  await writeReviewPair(check, pair, "self", undefined);
  const events = join(run, "events.jsonl");
  const before = await readFile(events, "utf8");
  const refused = await cli(check, ctx, ["review", "done", run, "self"]);
  expectExit(check, refused, 2, "review done without a T1 line");
  expectText(
    check,
    refused,
    "30-self-review/01.json:## Acceptance:T1",
    "review done without a T1 line",
  );
  if (await readFile(events, "utf8") !== before) {
    check.failures.push("review done without a T1 line: events.jsonl changed");
  }
  const markdown = textField(check, pair, "markdown", "review new self");
  await write(markdown, `${await readFile(markdown, "utf8")}\n- T1: met\n`);
  expectExit(
    check,
    await cli(check, ctx, ["review", "done", run, "self"]),
    0,
    "review done with a T1 line",
  );
}

// Distill extracts source metadata, validates knowledge items, writes manifest, and verifies it.
async function distillKnowledge(check: Check, ctx: Context): Promise<void> {
  const run = await newRun(check, ctx, "real-distill");
  await writePlan(check, ctx, run, [["notes.txt"]]);
  await approveAndImplement(check, ctx, run);
  for (
    const [args, label] of [
      [["task", "start", run, "T1"], "task start T1"],
      [["task", "done", run, "T1"], "task done T1"],
      [["stage", "done", run, "implement", "--tool", "cursor"], "stage done implement"],
    ] as const
  ) {
    expectExit(check, await cli(check, ctx, [...args]), 0, label);
  }
  const source = await cli(check, ctx, ["distill", "source", run, "--json"]);
  expectExit(check, source, 0, "distill source");
  const sourceJson = parseJson(check, source, "distill source");
  if (
    !Array.isArray(sourceJson.candidateScope) || !sourceJson.candidateScope.includes("notes.txt")
  ) {
    check.failures.push("distill source: candidateScope missing notes.txt");
  }
  if (!Array.isArray(sourceJson.ruleFiles)) {
    check.failures.push("distill source: ruleFiles is not an array");
  }
  const created = await cli(check, ctx, [
    "distill",
    "knowledge",
    "new",
    run,
    "--type",
    "decision",
    "--slug",
    "eval-choice",
    "--title",
    "Eval choice",
    "--evidence",
    "10-plan/overview.md",
    "--tag",
    "cli",
    "--json",
  ]);
  expectExit(check, created, 0, "distill knowledge new");
  const createdJson = parseJson(check, created, "distill knowledge new");
  const filePath = textField(check, createdJson, "filePath", "distill knowledge new");
  const indexPath = textField(check, createdJson, "indexPath", "distill knowledge new");
  const placeholderRefused = await cli(check, ctx, ["distill", "knowledge", "done", run]);
  expectExit(
    check,
    placeholderRefused,
    ctx.drift ? 0 : 2,
    "distill knowledge done refuses placeholder",
  );
  await write(
    filePath,
    "# Eval choice\n\n## Context\n\n- Eval fixture.\n\n## Decision\n\n- Keep notes.txt.\n\n## Consequences\n\n- Verified in eval.\n\n## Evidence\n\n- `10-plan/overview.md`: plan decision.\n",
  );
  expectExit(
    check,
    await cli(check, ctx, ["distill", "knowledge", "done", run]),
    0,
    "distill knowledge done",
  );
  const indexContent = JSON.parse(await readFile(indexPath, "utf8")) as {
    items?: Array<Record<string, unknown> & { sha256?: string | null; tags?: string[] }>;
  };
  const firstItem = indexContent.items?.[0];
  if (typeof firstItem?.sha256 !== "string") {
    check.failures.push("distill knowledge done: sha256 was not recorded");
  }
  if (!Array.isArray(firstItem?.tags) || firstItem.tags[0] !== "cli") {
    check.failures.push("distill knowledge new: tags was not recorded");
  }
  if (firstItem !== undefined && "supersedes" in firstItem) {
    check.failures.push("distill knowledge new: supersedes should be omitted when unused");
  }
  expectExit(check, await cli(check, ctx, ["distill", run]), 0, "distill manifest");
  await pushKnowledge(check, ctx, run);
  expectExit(check, await cli(check, ctx, ["distill", "verify", run]), 0, "distill verify");
}

// The first push sends one request. The second push of the same item sends none.
async function pushKnowledge(check: Check, ctx: Context, run: string): Promise<void> {
  const paths: string[] = [];
  const server = createServer((request, response) => {
    paths.push(request.url ?? "");
    request.resume();
    response.writeHead(201, { "content-type": "application/json" });
    response.end(JSON.stringify({ success: true, memory: { id: "mem_eval" } }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  const env = { ...ctx.env, AGENTMEMORY_URL: origin, AGENTMEMORY_SECRET: "eval-secret" };
  try {
    for (const status of ["created", "unchanged"]) {
      const label = `distill push ${status}`;
      const pushed = await cli(check, { ...ctx, env }, [
        "distill",
        "push",
        run,
        "--item",
        "01",
        "--json",
      ]);
      expectExit(check, pushed, 0, label);
      const json = parseJson(check, pushed, label);
      expectField(check, json, "server", origin, label);
      const item = Array.isArray(json.items) ? json.items[0] as Record<string, unknown> : {};
      expectField(check, item, "status", status, label);
      expectField(check, item, "memoryId", "mem_eval", label);
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  if (JSON.stringify(paths) !== JSON.stringify(["/agentmemory/remember"])) {
    check.failures.push(`distill push: expected one remember request, got ${paths.join(", ")}`);
  }
}

async function driftSync(check: Check, ctx: Context): Promise<void> {
  await mkdir(join(ctx.repo, "docs"), { recursive: true });
  await write(join(ctx.repo, "README.md"), "# Demo\n");
  expectExit(check, await cli(check, ctx, ["policy", "init"]), 0, "policy init");
  await commitAll(ctx, "init");

  const srcRun = await cli(check, ctx, [
    "run",
    "new",
    "--slug",
    "src-change",
    "--title",
    "Source change",
    "--json",
  ]);
  expectExit(check, srcRun, 0, "run new source");
  const srcJson = parseJson(check, srcRun, "run new source");
  const srcName = textField(check, srcJson, "name", "run new source");

  const before = await cli(check, ctx, ["docs", "detect", "--json"]);
  expectExit(check, before, 0, "docs detect before init");
  const beforeJson = parseJson(check, before, "docs detect before init");
  if (beforeJson.configured !== false) {
    check.failures.push("docs detect: expected configured=false before init");
  }

  const invalid = await cli(check, ctx, ["docs", "init", "--paths", "/abs"]);
  expectExit(check, invalid, ctx.drift ? 0 : 2, "docs init rejects absolute path");

  const init = await cli(check, ctx, ["docs", "init", "--paths", "docs,README.md", "--json"]);
  expectExit(check, init, 0, "docs init");

  const after = await cli(check, ctx, ["docs", "detect", "--json"]);
  expectExit(check, after, 0, "docs detect after init");
  const afterJson = parseJson(check, after, "docs detect after init");
  if (afterJson.configured !== true) {
    check.failures.push("docs detect: expected configured=true after init");
  }

  const docsRun = await cli(check, ctx, [
    "run",
    "new",
    "--slug",
    "docs-sync",
    "--title",
    "Docs sync",
    "--from",
    srcName,
    "--json",
  ]);
  expectExit(check, docsRun, 0, "run new --from run");
  const docsRunJson = parseJson(check, docsRun, "run new --from run");
  if (docsRunJson.from !== srcName) {
    check.failures.push(`run new --from: expected ${srcName}, got ${String(docsRunJson.from)}`);
  }
}

const scenarios: Scenario[] = [
  {
    name: "real-plan-gate",
    summary: "The plan gate refuses an empty plan and an incomplete task file.",
    run: planGate,
  },
  {
    name: "real-external-worktree",
    summary: "Running atry inside an externally created git worktree succeeds end-to-end.",
    run: externalWorktreeFlow,
  },
  {
    name: "real-close-ack",
    summary: "A soft close needs --ack-open and a self-review after a cross delta.",
    run: closeAck,
  },
  {
    name: "real-decision-close",
    summary: "The close preview onYes command closes the run as printed.",
    run: decisionClose,
  },
  {
    name: "real-high-finding-gate",
    summary: "An open high finding refuses close until a later review sets it fixed.",
    run: highFindingGate,
  },
  {
    name: "real-acceptance-gate",
    summary: "Review done refuses a missing Acceptance task line, then passes with it.",
    run: acceptanceGate,
  },
  {
    name: "real-distill-knowledge",
    summary:
      "Distill extracts source, validates knowledge, writes a manifest, pushes an item, and verifies.",
    run: distillKnowledge,
  },
  {
    name: "real-drift-sync",
    summary: "Drift sync runs docs detect, docs init, and run new --from <run>.",
    run: driftSync,
  },
];

export function realScenarioNames(): string[] {
  return scenarios.map((scenario) => scenario.name);
}

export function realScenarios(): { name: string; summary: string }[] {
  return scenarios.map((scenario) => ({ name: scenario.name, summary: scenario.summary }));
}

function evalEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    ATRY_DEV: "1",
    HOME: home,
    USERPROFILE: home,
  };
  delete env.CODEX_THREAD_ID;
  delete env.CLAUDE_CODE_ENTRYPOINT;
  delete env.CURSOR_TRACE_ID;
  // An inherited value could point a scenario at a real agentmemory server.
  for (const key of Object.keys(env)) {
    if (key.startsWith("AGENTMEMORY_")) delete env[key];
  }
  return env;
}

export async function runRealEvals(
  options: { only?: string; drift?: boolean } = {},
): Promise<RealResult[]> {
  const selected = scenarios.filter((scenario) =>
    options.only === undefined || scenario.name === options.only
  );
  if (selected.length === 0) return [];
  const root = await realpath(await mkdtemp(join(tmpdir(), "atry-real-eval-")));
  try {
    const results: RealResult[] = [];
    for (const scenario of selected) {
      const check: Check = { failures: [], steps: 0 };
      const repo = join(root, scenario.name);
      const home = join(root, `${scenario.name}-home`);
      try {
        await mkdir(repo, { recursive: true });
        await mkdir(home, { recursive: true });
        const ctx: Context = {
          repo,
          home,
          env: evalEnv(home),
          drift: options.drift === true,
          root,
        };
        await git(ctx, ["init"]);
        await git(ctx, ["config", "core.autocrlf", "false"]);
        await git(ctx, ["commit", "--allow-empty", "-m", "init"]);
        await scenario.run(check, ctx);
      } catch (error) {
        if (!(error instanceof ScenarioStop)) {
          check.failures.push(
            `unexpected error: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      }
      results.push({ scenario: scenario.name, steps: check.steps, failures: check.failures });
    }
    return results;
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

export function realText(result: RealResult): string {
  return `${result.scenario.padEnd(24)}${"real".padEnd(8)}${String(result.steps).padEnd(8)}${
    result.failures.length === 0 ? "ok" : "FAIL"
  }`;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  let only: string | undefined;
  let drift = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--drift") {
      drift = true;
      continue;
    }
    if (arg !== "--scenario") {
      process.stderr.write(`evals: unknown argument: ${arg}\n`);
      process.exitCode = 2;
      return;
    }
    const value = args[index + 1];
    if (value === undefined || value.startsWith("--")) {
      process.stderr.write("evals: --scenario requires a value\n");
      process.exitCode = 2;
      return;
    }
    only = value;
    index += 1;
  }
  const results = await runRealEvals({ only, drift });
  if (results.length === 0) {
    process.stderr.write(`evals: no real scenario named ${only ?? ""}\n`);
    process.exitCode = 2;
    return;
  }
  process.stdout.write("scenario\t\t\t\tlayer\tsteps\tresult\n");
  for (const result of results) process.stdout.write(`${realText(result)}\n`);
  for (const result of results) {
    for (const message of result.failures) {
      process.stderr.write(`fail: ${result.scenario}: ${message}\n`);
    }
  }
  const failed = results.filter((result) => result.failures.length > 0);
  process.stdout.write(`evals: ${results.length - failed.length}/${results.length} passed\n`);
  if (failed.length > 0) process.exitCode = 1;
}

const entry = process.argv[1] === undefined ? "" : pathToFileURL(process.argv[1]).href;
if (entry === import.meta.url) {
  await main();
}
