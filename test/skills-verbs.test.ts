import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";
import { versionMeets } from "../src/core/preflight.js";
import { runCliInProcess } from "./helper.js";
import { skillMinimumVersion, skillNames, skillText } from "./skill-text.js";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

// A word is part of the command path while it looks like a verb. `<run>` and
// `--flag` end the path, so `atry task done <run>` yields ["task", "done"].
function commandPath(snippet: string): string[] {
  const words: string[] = [];
  for (const token of snippet.trim().split(/\s+/)) {
    if (!/^[a-z][a-z-]*$/.test(token)) break;
    words.push(token);
  }
  return words.slice(0, 3);
}

// Every `atry ...` command that a SKILL.md names, in backticks or in plain text.
export function atryCommands(text: string): string[][] {
  const found = new Map<string, string[]>();
  for (const match of text.matchAll(/`atry ([^`]+)`/g)) {
    const path = commandPath(match[1] ?? "");
    if (path.length > 0) found.set(path.join(" "), path);
  }
  return [...found.values()];
}

export async function unknownCommands(text: string): Promise<string[]> {
  const unknown: string[] = [];
  for (const path of atryCommands(text)) {
    const help = await runCliInProcess([...path, "--help"], repoRoot);
    const output = `${help.stdout}${help.stderr}`;
    if (help.code !== 0 || !output.includes(`Usage: atry ${path.join(" ")}`)) {
      unknown.push(path.join(" "));
    }
  }
  return unknown;
}

test("every atry command named by a skill exists", async () => {
  const commands = skillNames.flatMap((name) => atryCommands(skillText(name)));
  expect(commands.length).toBeGreaterThan(20);
  expect(await unknownCommands(skillNames.map((name) => skillText(name)).join("\n"))).toEqual([]);
});

test("every skill names the file conventions and the dev-build rule", async () => {
  for (const name of skillNames) {
    const text = skillText(name);
    const conventions = "Read `references/file-conventions.md` before you edit a run file.";
    if (name === "atry-start") expect(text, name).not.toContain(conventions);
    else expect(text, name).toContain(conventions);
    expect(text, name).toContain("A dev build needs `--allow-dev` or `ATRY_DEV=1`");
  }
  expect(await unknownCommands(skillNames.map((name) => skillText(name)).join("\n"))).toEqual([]);
});

test("the verb check fails on a skill that names atry bogus", async () => {
  expect(atryCommands("Run `atry bogus <run> --json`.")).toEqual([["bogus"]]);
  expect(await unknownCommands("Run `atry bogus <run> --json`.")).toEqual(["bogus"]);
});

test("a skill command with a bad verb under a real group is unknown", async () => {
  expect(await unknownCommands("Run `atry stage bogus <run>`.")).toEqual(["stage bogus"]);
  expect(await unknownCommands("Run `atry distill knowledge bogus <run>`.")).toEqual([
    "distill knowledge bogus",
  ]);
});

test("distill push is a known command", async () => {
  const snippet = "Run `atry distill push <run> --item <id>`.";
  expect(atryCommands(snippet)).toEqual([["distill", "push"]]);
  expect(await unknownCommands(snippet)).toEqual([]);
});

test("three-word distill knowledge commands are extracted and verified", async () => {
  const snippet = "Run `atry distill knowledge new <run>` and `atry distill knowledge done <run>`.";
  expect(atryCommands(snippet)).toEqual([
    ["distill", "knowledge", "new"],
    ["distill", "knowledge", "done"],
  ]);
  expect(await unknownCommands(snippet)).toEqual([]);
});

test("the skills require a CLI at the floor and not below it", () => {
  expect(versionMeets("0.1.0", `>=${skillMinimumVersion}`)).toBe(false);
  expect(versionMeets(skillMinimumVersion, `>=${skillMinimumVersion}`)).toBe(true);
});
