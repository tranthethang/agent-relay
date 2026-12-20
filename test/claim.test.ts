import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { claimTask, listTasks, releaseTask, stealTask } from "../src/core/claim.js";
import { readOwner } from "../src/core/lock.js";
import { ageLock, gitCommit, runCliInProcess, withTempGitRepo } from "./helper.js";
import { createRun, startImplement, writeTasks } from "./plan-helper.js";

test("claim release and steal record events and honor the lock", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "claim-verbs");
    await writeTasks(run, [
      { title: "First", files: ["src/core/claim.ts"] },
      { title: "Second", deps: ["T1"], files: ["src/cli/claim.ts"] },
    ]);
    expect((await runCliInProcess(["plan", "done", run], dir)).code).toBe(0);
    const early = await runCliInProcess(["claim", run, "T1", "--session", "alice"], dir);
    expect(early.code).toBe(4);
    expect(early.stderr).toContain("claim refused: run is planned");
    await startImplement(dir, run);
    const blocked = await runCliInProcess(["claim", run, "T2", "--session", "alice"], dir);
    expect(blocked.code).toBe(4);
    expect(blocked.stderr).toContain("T2.deps: claim refused: T1 is pending");
    const claimed = await runCliInProcess(
      ["claim", run, "T1", "--session", "alice", "--json"],
      dir,
    );
    expect(claimed.code).toBe(0);
    expect(JSON.parse(claimed.stdout)).toMatchObject({
      task: "T1",
      status: "in-progress",
      session: "alice",
      action: "claimed",
    });
    expect((await readOwner(run, "T1")).session).toBe("alice");
    const other = await runCliInProcess(["release", run, "T1", "--session", "bob"], dir);
    expect(other.code).toBe(5);
    expect(other.stderr).toContain("locks/T1.lock: lock held by alice");
    const released = await runCliInProcess(
      ["release", run, "T1", "--session", "alice", "--json"],
      dir,
    );
    expect(released.code).toBe(0);
    expect(JSON.parse(released.stdout)).toMatchObject({
      task: "T1",
      session: "alice",
      action: "released",
    });
    await expect(readOwner(run, "T1")).rejects.toMatchObject({ code: "not_found" });
    expect((await runCliInProcess(["claim", run, "T1", "--session", "alice"], dir)).code).toBe(0);
    const reason = ["--reason", "alice stopped"];
    const zero = await runCliInProcess(
      ["steal", run, "T1", "--session", "bob", "--ttl", "0", ...reason],
      dir,
    );
    expect(zero.code).not.toBe(0);
    expect(zero.stderr).toContain("ttl must be at least 15 minutes");
    expect((await readOwner(run, "T1")).session).toBe("alice");
    const fresh = await runCliInProcess(
      ["steal", run, "T1", "--session", "bob", "--ttl", "15", ...reason],
      dir,
    );
    expect(fresh.code).toBe(5);
    expect(fresh.stderr).toContain("lock held by alice");
    const bare = await runCliInProcess(
      ["steal", run, "T1", "--session", "bob", "--ttl", "15"],
      dir,
    );
    expect(bare.code).not.toBe(0);
    expect(bare.stderr).toContain("--reason");
    await ageLock(run, "T1", 16);
    const stolen = await runCliInProcess(
      ["steal", run, "T1", "--session", "bob", "--ttl", "15", ...reason, "--json"],
      dir,
    );
    expect(stolen.code, stolen.stderr).toBe(0);
    expect(JSON.parse(stolen.stdout)).toMatchObject({
      task: "T1",
      session: "bob",
      action: "stolen",
      reason: "alice stopped",
    });
    expect((await readOwner(run, "T1")).session).toBe("bob");
    const log = (await readFile(join(run, "events.jsonl"), "utf8")).trim().split("\n");
    expect(JSON.parse(log.at(-1) ?? "{}")).toMatchObject({
      action: "stolen",
      reason: "alice stopped",
    });
    const forced = await runCliInProcess([
      "release",
      run,
      "T1",
      "--session",
      "alice",
      "--force",
      "--reason",
      "stale owner",
      "--json",
    ], dir);
    expect(forced.code).toBe(0);
    expect(JSON.parse(forced.stdout)).toMatchObject({
      action: "released",
      session: "alice",
      reason: "stale owner",
    });
    const noReason = await runCliInProcess(
      ["release", run, "T1", "--session", "alice", "--force"],
      dir,
    );
    expect(noReason.code).toBe(2);
    const events = await readFile(join(run, "events.jsonl"), "utf8");
    const lines = events.trim().split("\n").map((line) =>
      JSON.parse(line) as {
        action: string;
        tree?: string;
      }
    );
    const started = lines.filter((event) => event.action === "task-started");
    const stolenEvents = lines.filter((event) => event.action === "stolen");
    expect(started.length).toBeGreaterThan(0);
    expect(stolenEvents.length).toBeGreaterThan(0);
    for (const event of [...started, ...stolenEvents]) {
      expect(event.tree).toMatch(/^[0-9a-f]{40}$/);
    }
    expect(events).toContain("\"action\":\"claimed\"");
    expect(events).toContain("\"action\":\"task-started\"");
    expect(events).toContain("\"action\":\"stolen\"");
    expect(events).toContain("\"action\":\"released\"");
    expect(events).toContain("\"reason\":\"stale owner\"");
  });
});

test("direct claim lifecycle reports ownership, release, and stale lock theft", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "direct-claim");
    await writeTasks(run, [
      { title: "First", files: ["src/first.ts"] },
      { title: "Second", deps: ["T1"], files: ["src/second.ts"] },
    ]);
    expect((await runCliInProcess(["plan", "done", run], dir)).code).toBe(0);
    await startImplement(dir, run);

    await expect(claimTask(run, "T2", "alice")).rejects.toThrow("T1 is pending");
    const claimed = await claimTask(run, "T1", "alice");
    expect(claimed).toMatchObject({ action: "claimed", session: "alice" });
    expect((await listTasks(run)).tasks[0]).toMatchObject({
      owner: "alice",
      status: "in-progress",
    });
    await expect(releaseTask(run, "T1", "alice", false, "unforced"))
      .rejects.toThrow("reason requires --force");
    const released = await releaseTask(run, "T1", "alice", false);
    expect(released).toMatchObject({ action: "released", forced: false });
    expect((await listTasks(run)).tasks[0].owner).toBeUndefined();

    await claimTask(run, "T1", "alice");
    await expect(stealTask(run, "T1", "bob", -1, "gone")).rejects.toThrow("ttl must be");
    await expect(stealTask(run, "T1", "bob", 0, "gone")).rejects.toThrow("at least 15 minutes");
    await expect(stealTask(run, "T1", "bob", 15, "  ")).rejects.toThrow("reason is empty");
    await expect(stealTask(run, "T1", "bob", 60, "gone")).rejects.toThrow();
    await ageLock(run, "T1", 61);
    const stolen = await stealTask(run, "T1", "bob", 60, "gone");
    expect(stolen).toMatchObject({ action: "stolen", session: "bob" });
    await expect(releaseTask(run, "T1", "bob", true)).rejects.toThrow("reason is empty");
    const forced = await releaseTask(run, "T1", "bob", true, "stale claim");
    expect(forced).toMatchObject({ forced: true, reason: "stale claim" });
  });
});
