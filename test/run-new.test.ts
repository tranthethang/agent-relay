import { mkdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { createRun } from "../src/core/scaffold.js";
import { gitCommit, runCliInProcess, withTempGitRepo } from "./helper.js";

test("atry run new writes the run cache, event, and stage folders", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const created = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "next-run-lifecycle",
      "--title",
      "v2 P4",
      "--json",
    ], dir);
    expect(created.code).toBe(0);
    const body = JSON.parse(created.stdout) as { path: string; id: string; base: string };
    expect(body.id).toMatch(/^[0-9]{10,11}$/);
    const run = JSON.parse(await readFile(join(body.path, "run.json"), "utf8")) as {
      title: string;
      base: string;
      state: { lifecycle: string; stage: string; approved: boolean };
    };
    expect(run.title).toBe("v2 P4");
    expect(run.base).toBe(body.base);
    expect(run.state).toEqual({
      lifecycle: "planned",
      stage: "plan",
      approved: false,
      tasks: [],
    });
    const event = JSON.parse(
      (await readFile(join(body.path, "events.jsonl"), "utf8")).trim(),
    ) as { stage: string; action: string };
    expect(event).toMatchObject({ stage: "run", action: "created" });
    for (const folder of ["10-plan", "20-implement", "30-self-review", "40-cross-review"]) {
      expect((await stat(join(body.path, folder))).isDirectory()).toBe(true);
    }
    const status = await runCliInProcess(["status", "--json", body.path], dir);
    expect(status.code).toBe(0);
    expect(JSON.parse(status.stdout)).toMatchObject({ lifecycle: "planned", approved: false });
  });
});

test("atry run new links --from and skips a taken id", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const nowMs = Date.UTC(2026, 9, 17, 0, 0, 0);
    const first = await createRun({
      cwd: dir,
      slug: "alpha-run",
      title: "First",
      nowMs,
    });
    await mkdir(join(dir, ".agent-relay", "brainstorms", "20261017-agent-relay-v2"), {
      recursive: true,
    });
    const second = await createRun({
      cwd: dir,
      slug: "beta-run",
      title: "Second",
      from: "brainstorms/20261017-agent-relay-v2",
      nowMs,
    });
    expect(second.id).toBe(String(Number(first.id) + 1));
    expect(second.from).toBe("brainstorms/20261017-agent-relay-v2");
    const event = JSON.parse(
      (await readFile(join(second.path, "events.jsonl"), "utf8")).trim(),
    ) as { ref?: string };
    expect(event.ref).toBe(second.from);
    const missing = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "gamma-run",
      "--title",
      "Third",
      "--from",
      "brainstorms/20261017-missing-topic",
    ], dir);
    expect(missing.code).toBe(3);
    expect(missing.stderr).toContain("from:");

    const fromRun = await createRun({
      cwd: dir,
      slug: "docs-sync",
      title: "Docs sync",
      from: `20261017-${first.id}-alpha-run`,
      nowMs,
    });
    expect(fromRun.from).toBe(`20261017-${first.id}-alpha-run`);
    const fromRunJson = JSON.parse(await readFile(join(fromRun.path, "run.json"), "utf8")) as {
      from?: string;
    };
    expect(fromRunJson.from).toBe(`20261017-${first.id}-alpha-run`);
    const fromRunEvent = JSON.parse(
      (await readFile(join(fromRun.path, "events.jsonl"), "utf8")).trim(),
    ) as { ref?: string };
    expect(fromRunEvent.ref).toBe(`20261017-${first.id}-alpha-run`);

    const ctx = await runCliInProcess(["context", fromRun.id, "--json"], dir);
    expect(ctx.code, ctx.stderr).toBe(0);
    expect((JSON.parse(ctx.stdout) as { run: { from?: string } }).run.from).toBe(
      `20261017-${first.id}-alpha-run`,
    );

    const missingRun = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "missing-run",
      "--title",
      "Missing run",
      "--from",
      "20261017-9999999999-missing-run",
    ], dir);
    expect(missingRun.code).toBe(3);
    expect(missingRun.stderr).toContain("from:");
    expect(missingRun.stderr).toContain("brainstorm or run not found");

    const fromById = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "from-by-id",
      "--title",
      "From by ID",
      "--from",
      first.id,
      "--json",
    ], dir);
    expect(fromById.code, fromById.stderr).toBe(0);
    expect((JSON.parse(fromById.stdout) as { from?: string }).from).toBe(
      `20261017-${first.id}-alpha-run`,
    );

    const fromBySlug = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "from-by-slug",
      "--title",
      "From by slug",
      "--from",
      "alpha-run",
      "--json",
    ], dir);
    expect(fromBySlug.code, fromBySlug.stderr).toBe(0);
    expect((JSON.parse(fromBySlug.stdout) as { from?: string }).from).toBe(
      `20261017-${first.id}-alpha-run`,
    );

    const invalidToken = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "invalid-from",
      "--title",
      "Invalid from",
      "--from",
      "not_a_valid_token",
    ], dir);
    expect(invalidToken.code).toBe(3);
    expect(invalidToken.stderr).toContain("brainstorm or run not found");
    expect(invalidToken.stderr).not.toContain("invalid brainstorm name");

    await mkdir(join(dir, ".agent-relay", "20261017-1000000000-empty-run"), {
      recursive: true,
    });
    const noRunJson = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "no-run-json",
      "--title",
      "No run json",
      "--from",
      "empty-run",
    ], dir);
    expect(noRunJson.code).toBe(3);
    expect(noRunJson.stderr).toContain("brainstorm or run not found");

    const dupSlug = await createRun({
      cwd: dir,
      slug: "alpha-run",
      title: "Duplicate slug",
      nowMs,
    });
    expect(dupSlug.slug).toBe("alpha-run");
    const ambiguous = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "ambiguous-from",
      "--title",
      "Ambiguous from",
      "--from",
      "alpha-run",
    ], dir);
    expect(ambiguous.code).toBe(3);
    expect(ambiguous.stderr).toContain("ambiguous");

    await withTempGitRepo(async (otherDir) => {
      await gitCommit(otherDir);
      const external = await createRun({
        cwd: otherDir,
        slug: "external-run",
        title: "External run",
        nowMs,
      });
      const outside = await runCliInProcess([
        "run",
        "new",
        "--slug",
        "from-outside",
        "--title",
        "From outside",
        "--from",
        external.path,
      ], dir);
      expect(outside.code).toBe(3);
      expect(outside.stderr).toContain("brainstorm or run not found");
    });
  });
});

test("atry run new rejects an empty title", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const result = await runCliInProcess(
      ["run", "new", "--slug", "next-run-lifecycle", "--title", " "],
      dir,
    );
    expect(result.code).toBe(2);
    expect(result.stderr).toContain("title:");
  });
});
