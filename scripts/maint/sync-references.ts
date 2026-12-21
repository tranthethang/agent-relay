// Keep shared files inside skills/*/ bundles identical to their sources.
// Usage:
//   node --experimental-strip-types scripts/maint/sync-references.ts
//   node --experimental-strip-types scripts/maint/sync-references.ts --check
//   node --experimental-strip-types scripts/maint/sync-references.ts --root DIR
// Env: AGENT_RELAY_SYNC_ROOT — default root when --root is not passed.

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { skillMinimumVersion } from "./next-version.ts";

const ALL_PARTS = ["core", "review-headings", "parallel", "manifest", "notes"];
const REVIEW_TEMPLATES = ["reviewer-conduct.md", "review-checklist.md"];
const WRITING_SKILLS = [
  "atry-brainstorm",
  "atry-plan",
  "atry-implement",
  "atry-self-review",
  "atry-cross-review",
  "atry-distill",
  "atry-lite",
  "atry-drift",
];

const SKILL_PARTS: Record<string, string[]> = {
  "atry-brainstorm": ["core", "notes"],
  "atry-plan": ["core", "notes"],
  "atry-implement": ["core", "parallel", "notes"],
  "atry-self-review": ["core", "review-headings", "parallel", "notes"],
  "atry-cross-review": ["core", "review-headings", "parallel", "notes"],
  "atry-distill": ["core", "manifest", "notes"],
  "atry-lite": ["core", "review-headings", "notes"],
  "atry-drift": ["core", "notes"],
};

// A read-only skill edits no run file, so it gets no file-conventions bundle and no run-file preflight lines.
const READ_ONLY_SKILLS = new Set(["atry-start"]);
const RUN_FILES_PLACEHOLDER = "<run-files>";

const scriptDir = dirname(fileURLToPath(import.meta.url));

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

function parseArgs(argv: string[]): { checkOnly: boolean; root: string } {
  let root = process.env.AGENT_RELAY_SYNC_ROOT
    ? resolve(process.env.AGENT_RELAY_SYNC_ROOT)
    : resolve(scriptDir, "../..");
  let checkOnly = false;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--check") {
      checkOnly = true;
      continue;
    }
    if (arg === "--root") {
      const dir = argv[i + 1];
      if (dir === undefined || dir === "" || dir.startsWith("--")) {
        fail("Error: --root requires a directory argument");
      }
      root = resolve(dir);
      i++;
      continue;
    }
    process.stderr.write(`Error: unknown argument: ${arg}\n`);
    process.stderr.write(
      "Usage: node --experimental-strip-types scripts/maint/sync-references.ts [--check] [--root DIR]\n",
    );
    process.exit(1);
  }
  return { checkOnly, root };
}

function trimBlankLines(text: string): string {
  let raw = text;
  if (raw.endsWith("\n")) raw = raw.slice(0, -1);
  const lines = raw.split("\n");
  let start = 0;
  while (start < lines.length && lines[start] === "") start++;
  let end = lines.length;
  while (end > start && lines[end - 1] === "") end--;
  if (end <= start) return "";
  return `${lines.slice(start, end).join("\n")}\n`;
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function concatParts(convDir: string, parts: string[]): string {
  let out = "";
  for (let i = 0; i < parts.length; i++) {
    const file = join(convDir, `${parts[i]}.md`);
    if (!existsSync(file)) fail(`Error: missing convention part ${file}`);
    if (i > 0) out += "\n";
    out += readFileSync(file, "utf8");
  }
  return out;
}

function writeOrCheck(checkOnly: boolean, dest: string, body: string): boolean {
  if (checkOnly) {
    if (!existsSync(dest)) {
      process.stderr.write(`Missing: ${dest}\n`);
      return false;
    }
    if (readFileSync(dest, "utf8") !== body) {
      process.stderr.write(`Drift: ${dest} differs from generated conventions\n`);
      return false;
    }
    return true;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, body);
  process.stdout.write(`synced ${dest}\n`);
  return true;
}

function skillDirs(root: string): string[] {
  const skills = join(root, "skills");
  if (!existsSync(skills)) return [];
  return readdirSync(skills, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => join(skills, entry.name))
    .sort((left, right) => left.localeCompare(right));
}

function replaceBlock(source: string, name: string, body: string): string {
  const ended = source.endsWith("\n");
  const lines = (ended ? source.slice(0, -1) : source).split("\n");
  const bodyLines = body.endsWith("\n") ? body.slice(0, -1).split("\n") : body.split("\n");
  const out: string[] = [];
  let inBlock = false;
  for (const line of lines) {
    if (line.includes(`<!-- BEGIN ${name} -->`)) {
      out.push(line, "", ...bodyLines, "");
      inBlock = true;
    } else if (line.includes(`<!-- END ${name} -->`)) {
      inBlock = false;
      out.push(line);
    } else if (!inBlock) {
      out.push(line);
    }
  }
  return ended ? `${out.join("\n")}\n` : out.join("\n");
}

function requireConventionParts(convDir: string): void {
  if (!existsSync(convDir)) fail(`Error: ${convDir} not found`);
  for (const part of ALL_PARTS) {
    const file = join(convDir, `${part}.md`);
    if (!existsSync(file)) fail(`Error: missing convention part ${file}`);
  }
}

function syncSkillBundles(
  convDir: string,
  dirs: readonly string[],
  checkOnly: boolean,
): boolean {
  let drift = false;
  for (const dir of dirs) {
    const name = basename(dir);
    if (READ_ONLY_SKILLS.has(name)) {
      if (removeReadOnlyBundle(join(dir, "references/file-conventions.md"), checkOnly)) {
        drift = true;
      }
      if (removeSkillScripts(join(dir, "scripts"), checkOnly)) drift = true;
      continue;
    }
    const parts = SKILL_PARTS[name];
    if (parts === undefined) {
      process.stderr.write(`Error: no conventions manifest entry for skill '${name}'\n`);
      drift = true;
      continue;
    }
    const body = concatParts(convDir, parts);
    if (!writeOrCheck(checkOnly, join(dir, "references/file-conventions.md"), body)) drift = true;
    if (removeSkillScripts(join(dir, "scripts"), checkOnly)) drift = true;
  }
  return drift;
}

function removeReadOnlyBundle(file: string, checkOnly: boolean): boolean {
  if (!existsSync(file)) return false;
  if (checkOnly) {
    process.stderr.write(`Orphan: ${file} must not exist in a read-only skill\n`);
    return true;
  }
  rmSync(file);
  process.stdout.write(`removed ${file}\n`);
  return false;
}

function removeSkillScripts(scriptsDir: string, checkOnly: boolean): boolean {
  if (!existsSync(scriptsDir)) return false;
  if (checkOnly) {
    process.stderr.write(`Orphan: ${scriptsDir}/ must not exist (use atry CLI)\n`);
    return true;
  }
  rmSync(scriptsDir, { recursive: true, force: true });
  process.stdout.write(`removed ${scriptsDir}/\n`);
  return false;
}

function syncWriting(root: string, checkOnly: boolean): boolean {
  const writing = join(root, "specs/80-skills-integration/00-skill-bridge/writing.md");
  if (!existsSync(writing)) fail(`Error: ${writing} not found`);
  const writingBody = readFileSync(writing, "utf8");
  let drift = false;
  for (const skill of WRITING_SKILLS) {
    const dest = join(root, "skills", skill, "references/writing.md");
    if (!syncOneFile(dest, writingBody, writing, checkOnly)) drift = true;
  }
  return drift;
}

function syncOneFile(dest: string, body: string, source: string, checkOnly: boolean): boolean {
  if (checkOnly) {
    if (!existsSync(dest)) {
      process.stderr.write(`Missing: ${dest}\n`);
      return false;
    }
    if (readFileSync(dest, "utf8") !== body) {
      process.stderr.write(`Drift: ${dest} differs from ${source}\n`);
      return false;
    }
    return true;
  }
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, body);
  process.stdout.write(`synced ${dest}\n`);
  return true;
}

function syncReviewTemplates(root: string, checkOnly: boolean): boolean {
  const selfReview = join(root, "skills/atry-self-review/references");
  const targets = [
    join(root, "skills/atry-cross-review/references"),
    join(root, "skills/atry-lite/references"),
  ];
  let drift = false;
  for (const target of targets) {
    for (const name of REVIEW_TEMPLATES) {
      if (!syncReviewTemplate(join(selfReview, name), join(target, name), checkOnly)) {
        drift = true;
      }
    }
  }
  return drift;
}

function syncReviewTemplate(src: string, dest: string, checkOnly: boolean): boolean {
  if (checkOnly) return reviewTemplateMatches(src, dest);
  if (!existsSync(src)) fail(`Error: canonical review template missing: ${src}`);
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, readFileSync(src));
  process.stdout.write(`synced ${dest}\n`);
  return true;
}

function reviewTemplateMatches(src: string, dest: string): boolean {
  if (!existsSync(src)) {
    process.stderr.write(`Missing: ${src}\n`);
    return false;
  }
  if (!existsSync(dest)) {
    process.stderr.write(`Missing: ${dest}\n`);
    return false;
  }
  if (!readFileSync(src).equals(readFileSync(dest))) {
    process.stderr.write(`Drift: ${dest} differs from ${src}\n`);
    return false;
  }
  return true;
}

function syncPreflight(root: string, dirs: readonly string[], checkOnly: boolean): boolean {
  const bridge = join(root, "specs/80-skills-integration/00-skill-bridge");
  const preflight = join(bridge, "preflight.md");
  const runFiles = join(bridge, "preflight-run-files.md");
  if (!existsSync(preflight)) fail(`Error: ${preflight} not found`);
  if (!existsSync(runFiles)) fail(`Error: ${runFiles} not found`);
  const range = `>=${readFloor(root)}`;
  const shared = trimBlankLines(readFileSync(preflight, "utf8")).replaceAll(
    "<requires-atry>",
    range,
  );
  const lines = shared.split("\n");
  const at = lines.indexOf(RUN_FILES_PLACEHOLDER);
  if (at === -1) fail(`Error: ${preflight} has no ${RUN_FILES_PLACEHOLDER} line`);
  const runFileLines = trimBlankLines(readFileSync(runFiles, "utf8")).replace(/\n$/, "").split(
    "\n",
  );
  const readOnly = [...lines.slice(0, at), ...lines.slice(at + 1)].join("\n");
  const full = [...lines.slice(0, at), ...runFileLines, ...lines.slice(at + 1)].join("\n");
  let drift = false;
  for (const dir of dirs) {
    const body = READ_ONLY_SKILLS.has(basename(dir)) ? readOnly : full;
    if (!syncSkillBlock(join(dir, "SKILL.md"), "PREFLIGHT", body, checkOnly)) drift = true;
  }
  return drift;
}

// A skill without LOOP markers is skipped. The source file is read only when a skill has them.
function syncLoop(root: string, dirs: readonly string[], checkOnly: boolean): boolean {
  const loop = join(root, "specs/80-skills-integration/00-skill-bridge/loop.md");
  let body: string | undefined;
  let drift = false;
  for (const dir of dirs) {
    const skillMd = join(dir, "SKILL.md");
    if (!existsSync(skillMd)) continue;
    const source = readFileSync(skillMd, "utf8");
    const hasBegin = source.includes("<!-- BEGIN LOOP -->");
    if (hasBegin !== source.includes("<!-- END LOOP -->")) {
      process.stderr.write(
        `Error: Missing <!-- BEGIN LOOP --> / <!-- END LOOP --> markers in ${skillMd}\n`,
      );
      drift = true;
      continue;
    }
    if (!hasBegin) continue;
    if (body === undefined) {
      if (!existsSync(loop)) fail(`Error: ${loop} not found`);
      body = trimBlankLines(readFileSync(loop, "utf8"));
    }
    if (!syncSkillBlock(skillMd, "LOOP", body, checkOnly)) drift = true;
  }
  return drift;
}

function syncSkillBlock(
  skillMd: string,
  name: string,
  body: string,
  checkOnly: boolean,
): boolean {
  if (!existsSync(skillMd)) {
    process.stderr.write(`Missing: ${skillMd}\n`);
    return false;
  }
  const source = readFileSync(skillMd, "utf8");
  const begin = `<!-- BEGIN ${name} -->`;
  const end = `<!-- END ${name} -->`;
  if (!source.includes(begin) || !source.includes(end)) {
    process.stderr.write(`Error: Missing ${begin} / ${end} markers in ${skillMd}\n`);
    return false;
  }
  const existing = source.split(begin)[1]?.split(end)[0] ?? "";
  if (sha256(trimBlankLines(existing)) === sha256(body)) return true;
  if (checkOnly) {
    process.stderr.write(
      `Out of sync: ${skillMd} ${name.toLowerCase()} block differs from sync source\n`,
    );
    return false;
  }
  writeFileSync(skillMd, replaceBlock(source, name, body));
  process.stdout.write(`synced ${name.toLowerCase()} into ${skillMd}\n`);
  return true;
}

const FLOOR_SOURCE = "scripts/maint/next-version.ts";
const FLOOR_PATTERN = /export const skillMinimumVersion = "(\d+\.\d+\.\d+)";/;

// The root's own next-version.ts wins, so a test root can change the floor.
function readFloor(root: string): string {
  const source = join(root, FLOOR_SOURCE);
  if (!existsSync(source)) return skillMinimumVersion;
  const match = FLOOR_PATTERN.exec(readFileSync(source, "utf8"));
  if (match?.[1] === undefined) fail(`Error: no skillMinimumVersion in ${source}`);
  return match[1];
}

function floorTargets(root: string, dirs: readonly string[], floor: string) {
  const range = `>=${floor}`;
  const targets: { file: string; rewrite: (text: string) => string }[] = dirs.map((dir) => ({
    file: join(dir, "SKILL.md"),
    rewrite: (text) => text.replace(/^([ \t]+requires-atry:\s*)"[^"]*"/m, `$1"${range}"`),
  }));
  targets.push(
    {
      file: join(root, ".github/actions/smoke/action.yml"),
      rewrite: (text) => text.replace(/(atry preflight --requires ")[^"]*(")/g, `$1${range}$2`),
    },
    {
      file: join(root, "evals/scenarios.json"),
      rewrite: (text) =>
        text
          .replace(/">=\d+\.\d+\.\d+"/g, `"${range}"`)
          .replace(/("installed": ")\d+\.\d+\.\d+(")/g, `$1${floor}$2`),
    },
  );
  return targets;
}

// A target file that does not exist is skipped; a test root holds only some of them.
function syncFloor(root: string, dirs: readonly string[], checkOnly: boolean): boolean {
  let drift = false;
  for (const { file, rewrite } of floorTargets(root, dirs, readFloor(root))) {
    if (!existsSync(file)) continue;
    const current = readFileSync(file, "utf8");
    const next = rewrite(current);
    if (next === current) continue;
    if (checkOnly) {
      process.stderr.write(`Drift: ${file} differs from skillMinimumVersion\n`);
      drift = true;
      continue;
    }
    writeFileSync(file, next);
    process.stdout.write(`synced floor into ${file}\n`);
  }
  return drift;
}

function main(): void {
  const { checkOnly, root } = parseArgs(process.argv.slice(2));
  const convDir = join(root, "specs/70-storage-and-git/00-directory-conventions");
  requireConventionParts(convDir);

  let drift = false;
  const dirs = skillDirs(root);
  if (dirs.length === 0) fail("Error: no skills/*/ directories");
  if (syncSkillBundles(convDir, dirs, checkOnly)) drift = true;
  if (syncWriting(root, checkOnly)) drift = true;
  if (syncReviewTemplates(root, checkOnly)) drift = true;
  if (syncPreflight(root, dirs, checkOnly)) drift = true;
  if (syncLoop(root, dirs, checkOnly)) drift = true;
  if (syncFloor(root, dirs, checkOnly)) drift = true;

  if (!checkOnly) return;
  if (drift) {
    process.stderr.write("sync-references --check failed\n");
    process.exit(1);
  }
  process.stdout.write(
    "sync-references: all bundle references match their sources (no skill scripts/)\n",
  );
}

main();
