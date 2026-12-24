import { expect, test } from "vitest";
import { assertNoShellSnippet, preflightBody, requiredVersion, skillText } from "./skill-text.js";

const text = skillText("atry-plan");

test("plan uses run new, plan new, and plan done", () => {
  expect(text).toContain(`metadata:\n  requires-atry: ">=${requiredVersion()}"`);
  expect(text).toContain(preflightBody());
  expect(text).toContain("atry run new --slug <slug> --title <title>");
  expect(text).toContain("atry plan new <run>");
  expect(text).toContain("atry plan done <run>");
  expect(text).toContain("atry plan amend <run>");
  expect(text).toContain("atry approve <run> --preview");
  expect(text).toContain("atry close <run> --preview");
  expect(text).toContain("tasks.input.json");
  expect(text).not.toContain("the policy at the run base");
  expect(text).toContain("Read `strict.plan` from `.agent-relay.json` at `HEAD` before `run new`");
  expect(text).toContain("When `.agent-relay.json` is missing at `HEAD`, use the default `false`.");
  expect(text).toContain(
    "When the user names a run with empty `tasks` in `atry context` and `10-plan/tasks.input.json` exists, skip steps 1 to 4.",
  );
  expect(text.indexOf("skip steps 1 to 4")).toBeLessThan(text.indexOf("1. Run `atry run new"));
  expect(text).toContain("git show HEAD:.agent-relay.json");
  expect(text).toContain(
    "When it is `false`, `plan done` and `plan amend` allow more than eight tasks and print a warning.",
  );
  expect(text).toContain("ask the user whether to keep the larger plan");
  expect(text).not.toContain("run-init");
  expect(text).not.toContain("plan.md");
  expect(assertNoShellSnippet(text)).toBeUndefined();
});

test("plan rules that are not obvious carry a Why line", () => {
  expect(text).toMatch(/Stop when the draft has more than one goal\.\nWhy: /);
  expect(text).toMatch(
    /Use at most eight tasks unless `strict\.plan` is `false` and the developer confirms keeping the larger plan\.\nWhy: /,
  );
  expect(text).toMatch(/`files` lists the repo paths that the task will edit\.\nWhy: /);
  expect(text).toMatch(/Do not invent a ref\.\nWhy: /);
  expect(text).toMatch(
    /Do not run `atry plan done` when an open card lacks a matching overview decision\.\nWhy: /,
  );
});

test("plan reads brainstorm notes and lifts decisions", () => {
  expect(text).toContain("read `notes.md` in that brainstorm directory");
  expect(text).toContain("read `open.json` in that brainstorm directory");
  expect(text).toContain("copy settled brainstorm choices into `## Decisions`");
  expect(text).toContain("resolve every `open.json` entry in overview prose before `plan done`");
  expect(text).toContain(
    "Do not run `atry plan done` when an open card lacks a matching overview decision",
  );
  expect(text).toContain(
    "compare `notes.md` against `10-plan/overview.md` before running `atry plan done`",
  );
  expect(text).toContain("list each contradiction with quotes from both files");
  expect(text).toContain(
    "Wait for the user to resolve every contradiction before finalizing `plan done`",
  );
  expect(text).toContain("This skill does not add a CLI gate for those rules.");
});

test("plan includes affected-docs confirmation inside Create before plan done", () => {
  const create = /^## Create[\s\S]*?(?=^## )/m.exec(text)?.[0] ?? "";
  expect(create).toMatch(/\d+\. Infer affected docs.*confirm.*`files`/);
  expect(create.indexOf("Infer affected docs")).toBeLessThan(
    create.indexOf("Run `atry plan done <run>`"),
  );
});

test("plan resumes a named run without creating a second run", () => {
  const create = /^## Create[\s\S]*?(?=^## )/m.exec(text)?.[0] ?? "";
  expect(create).toContain("When the user names any other run, do not create a run.");
  expect(create).toContain("- `plan new`: continue at step 3.");
  expect(create).toContain("- `plan done`: continue at step 5.");
  expect(create).toContain("Fill each item in `missing`");
});
