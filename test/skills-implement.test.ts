import { expect, test } from "vitest";
import { assertNoShellSnippet, preflightBody, requiredVersion, skillText } from "./skill-text.js";

const text = skillText("atry-implement");

test("implement asks before approve and uses task verbs", () => {
  expect(text).toContain(`metadata:\n  requires-atry: ">=${requiredVersion()}"`);
  expect(text).toContain(preflightBody());
  expect(text).toContain("atry next <run> --json");
  expect(text).toContain("`decision.onYes`");
  expect(text).toContain("`decision.onYesArg` for a `yes` token");
  expect(text).not.toContain("atry approve <run> --via");
  expect(text).toContain("atry task start <run> <task>");
  expect(text).toContain("atry task done <run> <task>");
  expect(text).toContain("When `task done` refuses, read the paths in the message.");
  expect(text).toContain(
    "When `strict.scope` is true, ask the user before you pass `--allow-extra <reason>`.",
  );
  expect(text).toContain("continue after the warning");
  expect(text).toContain("Put that reason in the task report.");
  expect(text).toContain("atry task skip <run> <task> --reason <text>");
  expect(text).toContain("atry claim <run> <task> --session <tag>");
  expect(text).toContain("Add `--model <model>` to a `stage` command when you know the model.");
  expect(text).not.toContain("history append");
  expect(text).not.toContain("implement-plan.md");
  expect(assertNoShellSnippet(text)).toBeUndefined();
});

test("implement works in the active tree without managed worktrees", () => {
  expect(text).toContain("Read `references/file-conventions.md` before you edit a run file.");
  expect(text).toContain("Commit there before `atry task done`.");
  expect(text).not.toContain("run.worktree");
  expect(text).not.toContain("worktree.path");
  expect(text).not.toContain("atry integrate");
});

test("implement lists its kinds and runs the synced loop", () => {
  expect(text).toContain(
    "This skill handles `approve`, `stage-start`, `task-start`, and `stage-done`.",
  );
  expect(text).toContain("For `task-start`, follow One task.");
  expect(text).toContain("<!-- BEGIN LOOP -->");
  expect(text).toContain("Replace `<tool>` and `<model>` in its `command`.");
  expect(text).not.toContain("Do not match the `command` text.");
  expect(text).not.toContain("--ack-warnings");
  expect(text).not.toContain("--ack-open");
  expect(loopSection(text)).toBeLessThanOrEqual(3);
});

function loopSection(skill: string): number {
  const start = skill.indexOf("## Loop\n") + "## Loop\n".length;
  const block = skill.indexOf("<!-- BEGIN LOOP -->");
  return skill.slice(start, block).split("\n").filter((line) => line.trim() !== "").length;
}

test("implement rules that are not obvious carry a Why line", () => {
  expect(text).toMatch(/listed for that task\.\n {3}Why: An edit outside `files`/);
  expect(text).toMatch(/Skip that task and record the reason\.\nWhy: /);
  expect(text).toMatch(/Do not hand-edit `events\.jsonl` or `run\.json`\.\nWhy: /);
});

test("implement runs tests and verifies acceptance before commit and task done", () => {
  const oneTask = /^## One task[\s\S]*?(?=^## Rules)/m.exec(text)?.[0] ?? "";
  expect(oneTask).toContain(
    "Run `policy.testCommand` when configured, else the project's test command, and verify each item in `10-plan/<task>.md` `## Acceptance`.",
  );
  expect(oneTask.indexOf("Run `policy.testCommand`")).toBeLessThan(
    oneTask.indexOf("Run `git status`"),
  );
  expect(oneTask.indexOf("Run `git status`")).toBeLessThan(
    oneTask.indexOf("Run `atry task done <run> <task>`"),
  );
});
