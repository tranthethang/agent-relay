import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { assertNoShellSnippet, preflightBody, requiredVersion, skillText } from "./skill-text.js";

const text = skillText("atry-lite");

test("lite includes synced preflight and required version", () => {
  expect(text).toContain(`metadata:\n  requires-atry: ">=${requiredVersion()}"`);
  expect(text).toContain(preflightBody());
  expect(assertNoShellSnippet(text)).toBeUndefined();
});

test("lite enforces single-task scope, approve gate, acceptance format, and adaptive review", () => {
  expect(text).toContain("atry-plan");
  expect(text).toContain("T1");
  expect(text).toContain("more than one goal");
  expect(text).toContain("`title`, `deps: []`, and `files`");
  expect(text).toContain("atry approve <run> --preview --json");
  expect(text).toContain("When the field is `null`, stop.");
  expect(text).toContain("Do not edit product files before `atry approve`.");
  expect(text).toContain("- T1: met");
  expect(text).toContain("Fix confirmed bugs before `review done`.");
  expect(text).toContain("atry next <run> --json");
  expect(text).toContain("atry-cross-review");
});

test("lite reads context and commits before task done", () => {
  expect(text).toContain("2. Run `atry context <run> --json`.");
  expect(text).not.toContain("run.worktree");
  expect(text).not.toContain("more than three");
  expect(text).toContain(
    "Run `git status` in the tree you edited. Commit there before `atry task done`.",
  );
  const runNew = text.indexOf("Run `atry run new");
  const context = text.indexOf("Run `atry context <run> --json`");
  const planDone = text.indexOf("Run `atry plan done <run>`.");
  const commit = text.indexOf("Commit there before `atry task done`.");
  const taskDone = text.indexOf("Run `atry task done <run> T1`.");
  expect(runNew).toBeLessThan(context);
  expect(context).toBeLessThan(planDone);
  expect(commit).toBeLessThan(taskDone);
});

test("lite stays within maxTokens budget", () => {
  const scenarios = JSON.parse(
    readFileSync(new URL("../evals/scenarios.json", import.meta.url), "utf8"),
  ) as { maxTokens: number };
  const writing = readFileSync(
    new URL("../skills/atry-lite/references/writing.md", import.meta.url),
    "utf8",
  );
  const conventions = readFileSync(
    new URL("../skills/atry-lite/references/file-conventions.md", import.meta.url),
    "utf8",
  );
  const approxTokens = Math.round((text.length + writing.length + conventions.length) / 4);
  expect(approxTokens).toBeLessThan(scenarios.maxTokens);
});

test("lite restricts yes token to approve and includes Step 4 review criteria", () => {
  const step4 = /^## Step 4: Review and close[\s\S]*?(?=^## Rules)/m.exec(text)?.[0] ?? "";
  expect(step4).toContain("references/review-checklist.md");
  expect(step4).toContain("references/reviewer-conduct.md");
  expect(step4).toContain("atry review decide <run> Q<n> <answer>");
  expect(step4).toContain("`close` refuses while a `high` finding is `open`.");
  expect(text).not.toContain("atry claim <run> T1 --session <tag>");
  expect(text).not.toContain("atry integrate <run> T1");
  expect(text).toContain("--allow-extra <reason>");
  expect(step4).toContain("A `yes` token in the skill call does not satisfy `close`.");
  expect(step4).not.toContain("decision.onYesArg");
  expect(step4).toContain("re-derive `20-implement/T1.md` claims from the diff");
  expect(step4).toContain("`high`, `medium`, or `low` severity");
  expect(step4).toContain("Run `git status` and commit any fix before `atry review done`.");
});

test("lite resumes a given run and asks open questions before close", () => {
  expect(text).toContain("### Resume a given run");
  expect(text).toContain("Stop when a command fails, unless a step says how to continue.");
  expect(text).not.toContain("When `next` recommends `decide`");
  const ask = text.indexOf(
    "7. Show the user each card in the latest completed review JSON `open` array",
  );
  expect(ask).toBeGreaterThan(-1);
  expect(ask).toBeLessThan(text.indexOf("run `atry close <run> --preview --json`"));
});

test("lite asks before review done runs the policy test command", () => {
  const step4 = /^## Step 4: Review and close[\s\S]*?(?=^## Rules)/m.exec(text)?.[0] ?? "";
  expect(step4).not.toContain("Run `atry review done <run> self --run-tests`.");
  const read = step4.indexOf("6. Run `atry next <run> --json` and read the `review done` action.");
  const ask = step4.indexOf(
    "When its `command` contains `--run-tests`, show its `question` and ask the user for `y` or `n`.",
  );
  const stop = step4.indexOf("On `y`, run that `command`. On `n`, stop and record no event.");
  const plain = step4.indexOf(
    "When the `command` has no `--run-tests`, run `atry review done <run> self` with no question.",
  );
  expect(read).toBeGreaterThan(-1);
  expect(read).toBeLessThan(ask);
  expect(ask).toBeLessThan(stop);
  expect(stop).toBeLessThan(plain);
});
