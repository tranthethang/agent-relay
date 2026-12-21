import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { appendChained } from "../src/core/cache.js";
import { distillVerifyText, verifyDistill } from "../src/core/distill.js";
import { gitCommit, runCliInProcess, withTempGitRepo } from "./helper.js";
import { createRun } from "./plan-helper.js";

const hash = "a".repeat(64);

test("atry distill verify checks a fresh manifest and names each difference", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify");
    await expect(verifyDistill(run)).rejects.toMatchObject({ message: "manifest not found" });
    const missingManifest = await runCliInProcess(["distill", "verify", run], dir);
    expect(missingManifest.code).toBe(3);

    await writeFile(join(run, "extra.txt"), "one\n");
    expect((await runCliInProcess(["distill", run], dir)).code).toBe(0);
    const manifestPath = join(run, "90-distill", "manifest.json");
    const fresh = await readFile(manifestPath, "utf8");

    const verified = await verifyDistill(run);
    expect(verified.ok).toBe(true);
    expect(distillVerifyText(verified)).toContain("ok: yes");
    const good = await runCliInProcess(["distill", "verify", run, "--json"], dir);
    expect(good.code).toBe(0);
    expect(JSON.parse(good.stdout)).toMatchObject({
      schema: 1,
      ok: true,
      missing: [],
      mismatched: [],
    });
    expect(await readFile(manifestPath, "utf8")).toBe(fresh);

    await writeFile(join(run, "extra.txt"), "two\n");
    expect((await verifyDistill(run)).mismatched).toEqual(["extra.txt"]);
    const changed = await runCliInProcess(["distill", "verify", run], dir);
    expect(changed.code).toBe(1);
    expect(changed.stdout).toContain("mismatched: extra.txt");
    expect(await readFile(manifestPath, "utf8")).toBe(fresh);

    await rm(join(run, "extra.txt"));
    const gone = await runCliInProcess(["distill", "verify", run], dir);
    expect(gone.code).toBe(1);
    expect(gone.stdout).toContain("missing: extra.txt");
    expect(await readFile(manifestPath, "utf8")).toBe(fresh);
  });
});

test("verify reports a size mismatch and a bad manifest", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify-size");
    await writeFile(join(run, "extra.txt"), "one\n");
    expect((await runCliInProcess(["distill", run, "--json"], dir)).code).toBe(0);
    const manifestPath = join(run, "90-distill", "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      files: { path: string; size: number; sha256: string }[];
    };
    const extra = manifest.files.find((file) => file.path === "extra.txt");
    expect(extra).toBeDefined();
    if (extra === undefined) return;
    extra.size = 0;
    const edited = `${JSON.stringify(manifest)}\n`;
    await writeFile(manifestPath, edited);
    const sized = await verifyDistill(run);
    expect(sized.ok).toBe(false);
    expect(sized.mismatched).toEqual(["extra.txt"]);
    expect(distillVerifyText(sized)).toContain("ok: no");
    expect(await readFile(manifestPath, "utf8")).toBe(edited);

    await writeFile(manifestPath, "[]\n");
    await expect(verifyDistill(run)).rejects.toMatchObject({
      fieldPath: "90-distill/manifest.json",
    });
    const invalid = await runCliInProcess(["distill", "verify", run], dir);
    expect(invalid.code).toBe(2);
    await writeFile(manifestPath, "{\"schema\":1}\n");
    await expect(verifyDistill(run)).rejects.toMatchObject({
      fieldPath: "90-distill/manifest.json:files",
    });

    await mkdir(join(run, "subdir"));
    await writeFile(
      manifestPath,
      `${JSON.stringify({ schema: 1, files: [{ path: "subdir", size: 0, sha256: hash }] })}\n`,
    );
    await expect(verifyDistill(run)).rejects.toThrow();
  });
});

test("verify reports files that the manifest does not name", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify-extra");
    expect((await runCliInProcess(["distill", run], dir)).code).toBe(0);

    const clean = await verifyDistill(run);
    expect(clean.ok).toBe(true);
    expect(clean.extra).toEqual([]);

    await mkdir(join(run, "90-distill"), { recursive: true });
    await writeFile(join(run, "notes.md"), "later\n");
    await writeFile(join(run, "90-distill", "manifest.old.json"), "{}\n");
    const extra = await verifyDistill(run);
    expect(extra.ok).toBe(false);
    expect(extra.extra).toEqual(["90-distill/manifest.old.json", "notes.md"]);
    expect(distillVerifyText(extra)).toContain("ok: no");
    expect(distillVerifyText(extra)).toContain("extra: notes.md");
    expect(distillVerifyText(extra)).not.toContain("extra: 90-distill/manifest.json");

    const cli = await runCliInProcess(["distill", "verify", run], dir);
    expect(cli.code).toBe(1);
    expect(cli.stdout).toContain("extra: notes.md");
    const json = await runCliInProcess(["distill", "verify", run, "--json"], dir);
    expect(json.code).toBe(1);
    expect(JSON.parse(json.stdout)).toMatchObject({
      schema: 1,
      ok: false,
      extra: ["90-distill/manifest.old.json", "notes.md"],
    });
  });
});

test("verify skips an unnamed test log and checks a named one", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify-logs");
    await mkdir(join(run, "30-self-review"), { recursive: true });
    await writeFile(join(run, "30-self-review", "01.test.log"), "one\n");
    expect((await runCliInProcess(["distill", run], dir)).code).toBe(0);

    const skipped = await verifyDistill(run);
    expect(skipped.ok).toBe(true);
    expect(skipped.extra).toEqual([]);

    expect((await runCliInProcess(["distill", run, "--include-test-logs"], dir)).code).toBe(0);
    await writeFile(join(run, "30-self-review", "01.test.log"), "two\n");
    await writeFile(join(run, "30-self-review", "02.test.log"), "new\n");
    const changed = await verifyDistill(run);
    expect(changed.ok).toBe(false);
    expect(changed.mismatched).toEqual(["30-self-review/01.test.log"]);
    expect(changed.extra).toEqual([]);
  });
});

type Anchor = { atEvent: { count: number } };

test("verify reports a stale manifest apart from a changed event line", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify-stale");
    expect((await runCliInProcess(["distill", run], dir)).code).toBe(0);
    const manifestPath = join(run, "90-distill", "manifest.json");
    const manifestText = await readFile(manifestPath, "utf8");
    const fresh = await verifyDistill(run);
    expect(fresh.ok).toBe(true);
    expect(fresh.stale).toEqual([]);
    expect(fresh.newEvents).toBe(0);

    expect((await runCliInProcess(["close", run, "--abandon", "stop"], dir)).code).toBe(0);
    const stale = await verifyDistill(run);
    expect(stale.ok).toBe(false);
    expect(stale.newEvents).toBe(1);
    expect(stale.stale).toEqual(["events.jsonl", "run.json"]);
    expect(stale.mismatched).toEqual([]);
    const cli = await runCliInProcess(["distill", "verify", run], dir);
    expect(cli.code).toBe(1);
    expect(cli.stdout).toContain("stale: yes\nnew events: 1\nstale: events.jsonl\nstale: run.json");
    const json = JSON.parse(
      (await runCliInProcess(["distill", "verify", run, "--json"], dir)).stdout,
    );
    expect(json).toMatchObject({ schema: 1, ok: false, newEvents: 1, mismatched: [] });
    expect(await readFile(manifestPath, "utf8")).toBe(manifestText);

    const { atEvent } = JSON.parse(manifestText) as Anchor;
    const lines = (await readFile(join(run, "events.jsonl"), "utf8")).split("\n");
    lines[atEvent.count - 1] = `${lines[atEvent.count - 1]} `;
    await writeFile(join(run, "events.jsonl"), lines.join("\n"));
    const tampered = await verifyDistill(run);
    expect(tampered.stale).toEqual([]);
    expect(tampered.newEvents).toBe(0);
    expect(tampered.mismatched).toContain("events.jsonl");

    await writeFile(join(run, "events.jsonl"), "");
    const shorter = await verifyDistill(run);
    expect(shorter.stale).toEqual([]);
    expect(shorter.mismatched).toContain("events.jsonl");

    await rm(join(run, "events.jsonl"));
    const gone = await verifyDistill(run);
    expect(gone.missing).toContain("events.jsonl");
    expect(gone.stale).toEqual([]);
  });
});

test("verify accepts a manifest without atEvent as before", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify-old");
    expect((await runCliInProcess(["distill", run], dir)).code).toBe(0);
    const manifestPath = join(run, "90-distill", "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as Record<string, unknown>;
    delete manifest.atEvent;
    await writeFile(manifestPath, `${JSON.stringify(manifest)}\n`);
    expect((await verifyDistill(run)).ok).toBe(true);
    expect((await runCliInProcess(["close", run, "--abandon", "stop"], dir)).code).toBe(0);
    const after = await verifyDistill(run);
    expect(after.stale).toEqual([]);
    expect(after.mismatched).toContain("events.jsonl");
  });
});

test("verify reports an edited old event line plus a new event as mismatched", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify-edit");
    await appendChained(run, {
      schema: 1,
      ts: "2026-10-24T01:00:00Z",
      stage: "plan",
      action: "started",
      tool: "claude-code",
    });
    expect((await runCliInProcess(["distill", run], dir)).code).toBe(0);
    const manifestPath = join(run, "90-distill", "manifest.json");
    const manifestText = await readFile(manifestPath, "utf8");
    expect((JSON.parse(manifestText) as Anchor).atEvent.count).toBeGreaterThan(1);
    expect((await runCliInProcess(["close", run, "--abandon", "stop"], dir)).code).toBe(0);
    const logPath = join(run, "events.jsonl");
    const lines = (await readFile(logPath, "utf8")).split("\n");
    lines[0] = lines[0].replace("\"schema\":1", "\"schema\":1 ");
    await writeFile(logPath, lines.join("\n"));
    const edited = await verifyDistill(run);
    expect(edited.stale).toEqual([]);
    expect(edited.newEvents).toBe(0);
    expect(edited.mismatched).toEqual(["events.jsonl", "run.json"]);

    // A manifest without an events.jsonl entry falls back to the anchor line alone.
    const manifest = JSON.parse(manifestText) as { files: { path: string }[] };
    manifest.files = manifest.files.filter((file) => file.path !== "events.jsonl");
    await writeFile(manifestPath, `${JSON.stringify(manifest)}\n`);
    const unlisted = await verifyDistill(run);
    expect(unlisted.newEvents).toBe(1);
    expect(unlisted.stale).toEqual(["run.json"]);
    expect(unlisted.extra).toEqual(["events.jsonl"]);
  });
});

test("verify skips 90-distill/knowledge/ as extra but still checks legacy listed entries", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "distill-verify-knowledge");
    expect((await runCliInProcess(["distill", run], dir)).code).toBe(0);

    await mkdir(join(run, "90-distill", "knowledge"), { recursive: true });
    await writeFile(join(run, "90-distill", "knowledge", "index.json"), "{\"schema\":1}\n");
    await writeFile(join(run, "90-distill", "knowledge", "lesson_01_test.md"), "# Lesson\n");
    const verified = await verifyDistill(run);
    expect(verified.ok).toBe(true);
    expect(verified.extra).toEqual([]);

    const cli = await runCliInProcess(["distill", "verify", run], dir);
    expect(cli.code).toBe(0);

    const manifestPath = join(run, "90-distill", "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8")) as {
      files: { path: string; size: number; sha256: string }[];
    };
    manifest.files.push({
      path: "90-distill/knowledge/lesson_01_test.md",
      size: 9,
      sha256: hash,
    });
    await writeFile(manifestPath, `${JSON.stringify(manifest)}\n`);
    const legacy = await verifyDistill(run);
    expect(legacy.ok).toBe(false);
    expect(legacy.mismatched).toEqual(["90-distill/knowledge/lesson_01_test.md"]);
  });
});
