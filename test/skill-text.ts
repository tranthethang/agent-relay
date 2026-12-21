import { readFileSync } from "node:fs";
import {
  requiresFits as schemeFits,
  skillMinimumRange,
  skillMinimumVersion,
} from "../scripts/maint/next-version.ts";

const forbidden = /\b(mktemp|trap|heredoc|grep|sed)\b/;
const scheme = /^>=(0|[1-9][0-9]*)\.([1-9]|1[0-2])\.([0-9]|[1-9][0-9])$/;

export function skillText(name: string): string {
  return readFileSync(new URL(`../skills/${name}/SKILL.md`, import.meta.url), "utf8");
}

export function assertNoShellSnippet(text: string): string | undefined {
  if (text.includes("```bash") || text.includes("```sh")) return "shell fence";
  const hit = forbidden.exec(text);
  return hit?.[0];
}

function bridgeFile(name: string): string {
  return readFileSync(
    new URL(`../specs/80-skills-integration/00-skill-bridge/${name}`, import.meta.url),
    "utf8",
  );
}

// The synced PREFLIGHT body. A read-only skill such as atry-start drops the run-file lines.
export function preflightBody(skill?: string): string {
  const runFiles = skill === "atry-start" ? "" : bridgeFile("preflight-run-files.md").trim();
  const lines = bridgeFile("preflight.md").trim().split("\n");
  const at = lines.indexOf("<run-files>");
  lines.splice(at, 1, ...(runFiles === "" ? [] : runFiles.split("\n")));
  return lines.join("\n").replaceAll("<requires-atry>", skillMinimumRange);
}

const skillNames = [
  "atry-brainstorm",
  "atry-cross-review",
  "atry-distill",
  "atry-drift",
  "atry-implement",
  "atry-lite",
  "atry-plan",
  "atry-self-review",
  "atry-start",
] as const;

export function requiresAtryValue(text: string): string {
  const frontMatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text)?.[1];
  if (frontMatter === undefined) throw new Error("requires-atry missing");
  let inMetadata = false;
  for (const line of frontMatter.split(/\r?\n/)) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (/^[^\s]/.test(line)) {
      inMetadata = /^metadata:\s*(?:#.*)?$/.test(line);
      continue;
    }
    if (inMetadata) {
      const match = /^\s+requires-atry:\s*"([^"]+)"/.exec(line);
      if (match?.[1] !== undefined) return match[1];
    }
  }
  throw new Error("requires-atry missing");
}

export function sharedRequires(texts: readonly string[]): string {
  const values = texts.map((text) => requiresAtryValue(text));
  const first = values[0];
  if (first === undefined || values.some((value) => value !== first)) {
    throw new Error("requires-atry values differ");
  }
  return first;
}

export function requiresFits(required: string, version: string): boolean {
  return schemeFits(required, version);
}

export function requiredVersion(): string {
  const required = sharedRequires(skillNames.map((name) => skillText(name)));
  if (!scheme.test(required)) throw new Error("requires-atry is not >=X.M.Z");
  if (required !== skillMinimumRange) {
    throw new Error(`requires-atry must be ${skillMinimumRange}`);
  }
  return skillMinimumVersion;
}

export { skillMinimumRange, skillMinimumVersion, skillNames };
