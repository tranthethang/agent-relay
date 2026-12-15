import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { assertNoShellSnippet, preflightBody, requiredVersion, skillText } from "./skill-text.js";

const text = skillText("atry-lite");

test("lite includes synced preflight and required version", () => {
  expect(text).toContain(`requires-atry: ">=${requiredVersion()}"`);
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
