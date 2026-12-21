import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { gitCommit, reachReview, runCliInProcess, withTempGitRepo } from "./helper.js";

const execFileAsync = promisify(execFile);

type Decided = { decision: { onYes: string | null; onYesArg: string | null } };

// A decision command runs as given: `atry close <run> ...` without the program name.
function decisionArgs(preview: Decided, field: "onYes" | "onYesArg"): string[] {
  const command = preview.decision[field];
  if (command === null) throw new Error("decision has no command");
  const [, ...args] = command.split(" ");
  return args;
}

const review = {
  schema: 1,
  kind: "cross",
  tool: "cursor",
  model: "unknown",
  findings: [],
  open: [{ q: "Which gate?", a: "Keep exit 4", b: "Warn only" }],
};

test("atry close gates on open questions and abandon skips the gate", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const created = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "close-run",
      "--title",
      "Close",
      "--json",
    ], dir);
    const run = JSON.parse(created.stdout) as { path: string };
    const early = await runCliInProcess(["close", run.path, "--via", "arg"], dir);
    expect(early.code).toBe(4);
    expect(early.stderr).toContain("close refused: run is planned");
    await reachReview(run.path, dir);
    await runCliInProcess(["review", "new", run.path, "self", "--tool", "cursor"], dir);
    await runCliInProcess(["review", "done", run.path, "self"], dir);
    const plain = await runCliInProcess(["close", run.path, "--via", "arg", "--json"], dir);
    expect(plain.code).toBe(0);
    expect(JSON.parse(plain.stdout)).toMatchObject({ lifecycle: "closed" });
    const events = (await readFile(join(run.path, "events.jsonl"), "utf8"))
      .trim().split("\n").map((line) => JSON.parse(line) as { action?: string; actor?: string });
    expect(["agent-env", "unknown"]).toContain(
      events.find((event) => event.action === "closed")?.actor,
    );

    const second = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "open-review",
      "--title",
      "Open",
      "--json",
    ], dir);
    const openRun = JSON.parse(second.stdout) as { path: string };
    await reachReview(openRun.path, dir);
    await mkdir(join(openRun.path, "30-self-review"), { recursive: true });
    await mkdir(join(openRun.path, "40-cross-review"), { recursive: true });
    await writeFile(
      join(openRun.path, "30-self-review", "01.json"),
      `${JSON.stringify({ ...review, kind: "self", open: [] })}\n`,
    );
    await writeFile(
      join(openRun.path, "40-cross-review", "01.json"),
      `${JSON.stringify(review)}\n`,
    );
    const refused = await runCliInProcess(["close", openRun.path], dir);
    expect(refused.code).toBe(4);
    expect(refused.stderr).toBe("open: latest review has open questions\n");
    const acked = await runCliInProcess([
      "close",
      "--ack-open",
      "--ack-warnings",
      "--waive-review",
      "legacy review data",
      "--via",
      "confirm",
      openRun.path,
    ], dir);
    expect(acked.code).toBe(0);
    expect(acked.stdout).toBe("lifecycle: closed\n");
    const waiverEvents = (await readFile(join(openRun.path, "events.jsonl"), "utf8"))
      .trim().split("\n").map((line) => JSON.parse(line) as { action: string; reason?: string });
    expect(waiverEvents.find((event) => event.action === "waived")).toMatchObject({
      reason: "legacy review data",
    });

    const third = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "abandon-run",
      "--title",
      "Stop",
      "--json",
    ], dir);
    const abandoned = JSON.parse(third.stdout) as { path: string };
    await writeFile(
      join(abandoned.path, "40-cross-review", "02.json"),
      `${JSON.stringify(review)}\n`,
    );
    const stopped = await runCliInProcess(
      ["close", abandoned.path, "--abandon", "stop work", "--json"],
      dir,
    );
    expect(stopped.code).toBe(0);
    expect(JSON.parse(stopped.stdout)).toMatchObject({ lifecycle: "abandoned" });
    const lines = (await readFile(join(abandoned.path, "events.jsonl"), "utf8")).trim().split("\n");
    expect(JSON.parse(lines[lines.length - 1] ?? "")).toMatchObject({
      action: "abandoned",
      reason: "stop work",
    });
  });
});

test("atry close reads the review whose completed event is newest", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const created = await runCliInProcess(
      ["run", "new", "--slug", "order", "--title", "Order", "--json"],
      dir,
    );
    const run = JSON.parse(created.stdout) as { path: string };
    await reachReview(run.path, dir);
    await writeFile(join(run.path, "40-cross-review", "01.json"), `${JSON.stringify(review)}\n`);
    await runCliInProcess(["stage", "done", run.path, "cross-review", "--tool", "codex"], dir);
    await writeFile(
      join(run.path, "30-self-review", "02.json"),
      `${JSON.stringify({ ...review, kind: "self", open: [] })}\n`,
    );
    const stale = await runCliInProcess(["close", run.path], dir);
    expect(stale.code).toBe(4);
    expect(stale.stderr).toBe("open: latest review has open questions\n");
    await runCliInProcess(["stage", "done", run.path, "self-review", "--tool", "cursor"], dir);
    const closed = await runCliInProcess(["close", run.path], dir);
    expect(closed.code).toBe(0);
  });
});

test("close --preview recommends n for a missing review and y after self-review", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const created = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "preview-close",
      "--title",
      "Preview",
      "--json",
    ], dir);
    const run = JSON.parse(created.stdout) as { path: string };
    const early = await runCliInProcess(["close", run.path, "--preview", "--json"], dir);
    expect(early.code).toBe(0);
    const name = basename(run.path);
    expect(JSON.parse(early.stdout)).toMatchObject({
      recommend: "n",
      reasons: ["missing self review"],
      decision: {
        question: `missing self review. Close ${name}?`,
        onYes: `atry close ${name} --via confirm --ack-warnings`,
        onYesArg: null,
        onNo: null,
      },
    });
    const earlyText = await runCliInProcess(["close", run.path, "--preview"], dir);
    expect(earlyText.stdout).toBe(
      "recommend: n\nmissing self review\n"
        + `question: missing self review. Close ${name}?\n`
        + `on yes: atry close ${name} --via confirm --ack-warnings\n`,
    );

    await reachReview(run.path, dir);
    await runCliInProcess(["review", "new", run.path, "self", "--tool", "cursor"], dir);
    await runCliInProcess(["review", "done", run.path, "self"], dir);
    const before = await readFile(join(run.path, "events.jsonl"), "utf8");
    const ready = await runCliInProcess(["close", run.path, "--preview", "--json"], dir);
    expect(ready.code).toBe(0);
    expect(JSON.parse(ready.stdout)).toEqual({
      schema: 1,
      recommend: "y",
      reasons: [],
      decision: {
        question: `Close ${name}?`,
        onYes: `atry close ${name} --via confirm`,
        onYesArg: null,
        onNo: null,
      },
    });
    expect((await runCliInProcess(["close", run.path, "--preview"], dir)).stdout).toBe(
      `recommend: y\nquestion: Close ${name}?\non yes: atry close ${name} --via confirm\n`,
    );
    expect(await readFile(join(run.path, "events.jsonl"), "utf8")).toBe(before);
    const closed = await runCliInProcess(
      decisionArgs(JSON.parse(ready.stdout) as Decided, "onYes"),
      dir,
    );
    expect(closed.code, closed.stderr).toBe(0);
  });
});

test("close --preview names open items, delta, a tree mismatch, and failed tests", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self"],
        smallChange: 0,
        testCommand: "node -e \"process.exit(1)\"",
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir, "policy");
    const created = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "preview-reasons",
      "--title",
      "Reasons",
      "--json",
    ], dir);
    const run = JSON.parse(created.stdout) as { path: string };
    await reachReview(run.path, dir);
    await mkdir(join(run.path, "30-self-review"), { recursive: true });
    await writeFile(
      join(run.path, "30-self-review", "01.json"),
      `${JSON.stringify({ ...review, kind: "self" })}\n`,
    );
    const open = await runCliInProcess(["close", run.path, "--preview", "--json"], dir);
    expect(open.code).toBe(0);
    expect(JSON.parse(open.stdout).reasons).toContain("open items");

    const second = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "preview-gates",
      "--title",
      "Gates",
      "--json",
    ], dir);
    const gated = JSON.parse(second.stdout) as { path: string };
    await reachReview(gated.path, dir);
    await runCliInProcess(
      ["review", "new", gated.path, "self", "--tool", "cursor", "--model", "unknown"],
      dir,
    );
    await writeFile(join(dir, "note.txt"), "changed\n");
    await execFileAsync("git", ["add", "note.txt"], { cwd: dir });
    await gitCommit(dir, "note");
    const done = await runCliInProcess(["review", "done", gated.path, "self", "--run-tests"], dir);
    expect(done.code).toBe(0);
    await writeFile(join(dir, "later.txt"), "after\n");
    const preview = await runCliInProcess(["close", gated.path, "--preview", "--json"], dir);
    expect(preview.code).toBe(0);
    expect(JSON.parse(preview.stdout)).toMatchObject({
      recommend: "n",
      reasons: ["tree mismatch", "changes made during the latest review", "failed tests"],
    });
  });
});

test("non-strict close lets the developer continue and records integrity warnings", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self", "cross"],
        smallChange: 0,
        strict: { reviewIntegrity: false },
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir, "non-strict policy");
    const created = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "non-strict-close",
      "--title",
      "Non-strict close",
      "--json",
    ], dir);
    const run = JSON.parse(created.stdout) as { path: string };
    await reachReview(run.path, dir);
    const started = await runCliInProcess(
      ["review", "new", run.path, "self", "--tool", "cursor", "--json"],
      dir,
    );
    const reviewPaths = JSON.parse(started.stdout) as { markdown: string; json: string };
    await writeFile(
      reviewPaths.markdown,
      "# self\n\n## Findings\n\n- Q1: Continue without cross review?\n  - a. Stop\n  - b. Close anyway\n\n## Acceptance\n",
    );
    await writeFile(
      reviewPaths.json,
      `${
        JSON.stringify({
          schema: 1,
          kind: "self",
          tool: "cursor",
          model: "unknown",
          findings: [],
          open: [{ q: "Continue without cross review?", a: "Stop", b: "Close anyway" }],
        })
      }\n`,
    );
    expect((await runCliInProcess(["review", "done", run.path, "self"], dir)).code).toBe(0);

    const preview = await runCliInProcess(["close", run.path, "--preview", "--json"], dir);
    expect(JSON.parse(preview.stdout)).toMatchObject({
      recommend: "n",
      reasons: ["missing cross review", "open items"],
    });
    const unconfirmed = await runCliInProcess(["close", run.path], dir);
    expect(unconfirmed.code).toBe(4);
    const unacked = await runCliInProcess(["close", run.path, "--via", "arg"], dir);
    expect(unacked.code).toBe(4);
    expect(unacked.stderr).toBe("open: latest review has open questions\n");
    const unopened = await runCliInProcess(
      ["close", run.path, "--via", "arg", "--ack-warnings"],
      dir,
    );
    expect(unopened.code).toBe(4);
    expect(unopened.stderr).toBe("open: latest review has open questions\n");
    const closed = await runCliInProcess(
      ["close", run.path, "--via", "arg", "--ack-open", "--ack-warnings", "--json"],
      dir,
    );
    expect(closed.code).toBe(0);
    const events = (await readFile(join(run.path, "events.jsonl"), "utf8")).trim().split("\n")
      .map((line) => JSON.parse(line) as { action: string; reason?: string; via?: string });
    expect(events.find((event) => event.action === "closed")).toMatchObject({
      via: "arg",
      reason: "non-strict review-integrity warnings: missing cross review",
    });
  });
});

test("strict review integrity still blocks close when reviews are missing", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self", "cross"],
        smallChange: 0,
        strict: { reviewIntegrity: true },
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir, "strict policy");
    const created = await runCliInProcess([
      "run",
      "new",
      "--slug",
      "strict-close",
      "--title",
      "Strict close",
      "--json",
    ], dir);
    const run = JSON.parse(created.stdout) as { path: string };
    await reachReview(run.path, dir);
    const blocked = await runCliInProcess(["close", run.path, "--via", "arg"], dir);
    expect(blocked.code).toBe(4);
    expect(blocked.stderr).toContain("required self review is missing");
  });
});

test("close --preview names run.json drift after the cache is rebuilt", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const created = await runCliInProcess(
      ["run", "new", "--slug", "preview-drift", "--title", "Drift", "--json"],
      dir,
    );
    const run = JSON.parse(created.stdout) as { path: string };
    await reachReview(run.path, dir);
    await runCliInProcess(["review", "new", run.path, "self", "--tool", "cursor"], dir);
    await runCliInProcess(["review", "done", run.path, "self"], dir);
    const cachePath = join(run.path, "run.json");
    const cache = JSON.parse(await readFile(cachePath, "utf8")) as { state: { approved: boolean } };
    cache.state.approved = false;
    await writeFile(cachePath, `${JSON.stringify(cache)}\n`);
    const first = await runCliInProcess(["close", run.path, "--preview", "--json"], dir);
    expect(first.stderr).toContain("run.json disagreed with events.jsonl; rebuilt");
    const name = basename(run.path);
    expect(JSON.parse(first.stdout)).toEqual({
      schema: 1,
      recommend: "n",
      reasons: ["run.json drifted 1 times"],
      decision: {
        question: `run.json drifted 1 times. Close ${name}?`,
        onYes: `atry close ${name} --via confirm --ack-warnings`,
        onYesArg: null,
        onNo: null,
      },
    });
    const second = await runCliInProcess(["close", run.path, "--preview"], dir);
    expect(second.stderr).toBe("");
    expect(second.stdout).toBe(
      "recommend: n\nrun.json drifted 1 times\n"
        + `question: run.json drifted 1 times. Close ${name}?\n`
        + `on yes: atry close ${name} --via confirm --ack-warnings\n`,
    );
  });
});

async function crossReviewWithDelta(dir: string, runPath: string): Promise<void> {
  await reachReview(runPath, dir);
  await runCliInProcess(["review", "new", runPath, "self", "--tool", "cursor"], dir);
  expect((await runCliInProcess(["review", "done", runPath, "self"], dir)).code).toBe(0);
  await runCliInProcess([
    "review",
    "new",
    runPath,
    "cross",
    "--tool",
    "codex",
    "--model",
    "gpt-5.4",
  ], dir);
  await writeFile(join(dir, "fix.txt"), "fixed after review started\n");
  expect((await runCliInProcess(["review", "done", runPath, "cross"], dir)).code).toBe(0);
}

test("strict close refuses a cross-review delta until a later self-review", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self", "cross"],
        smallChange: 0,
        strict: { reviewIntegrity: true },
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir, "policy");
    const created = await runCliInProcess(
      ["run", "new", "--slug", "delta-self", "--title", "Delta", "--json"],
      dir,
    );
    const run = JSON.parse(created.stdout) as { path: string };
    await crossReviewWithDelta(dir, run.path);

    const next = JSON.parse((await runCliInProcess(["next", run.path, "--json"], dir)).stdout) as {
      recommendation: string;
      actions: { command: string }[];
    };
    expect(next.recommendation).toMatch(/^atry review new \S+ self --tool <tool>$/);
    expect(next.actions.map((action) => action.command)).toEqual([
      next.recommendation,
      expect.stringContaining("--preview"),
    ]);

    const refused = await runCliInProcess(["close", run.path, "--ack-fixes"], dir);
    expect(refused.code).toBe(4);
    expect(refused.stderr).toContain("no later self-review");

    await runCliInProcess(["review", "new", run.path, "self", "--tool", "cursor"], dir);
    expect((await runCliInProcess(["review", "done", run.path, "self"], dir)).code).toBe(0);
    const closed = await runCliInProcess(["close", run.path, "--json"], dir);
    expect(closed.code).toBe(0);
    expect(JSON.parse(closed.stdout)).toMatchObject({ lifecycle: "closed" });
  });
});

test("a cross-review delta needs a self-review before close", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const created = await runCliInProcess(
      ["run", "new", "--slug", "delta-soft", "--title", "Delta soft", "--json"],
      dir,
    );
    const run = JSON.parse(created.stdout) as { path: string };
    await crossReviewWithDelta(dir, run.path);

    const next = JSON.parse((await runCliInProcess(["next", run.path, "--json"], dir)).stdout) as {
      recommendation: string;
    };
    expect(next.recommendation).toMatch(/^atry review new \S+ self --tool <tool>$/);

    const preview = await runCliInProcess(["close", run.path, "--preview", "--json"], dir);
    expect(JSON.parse(preview.stdout)).toEqual({
      schema: 1,
      recommend: "n",
      reasons: [
        "changes made during the latest review",
        "cross-review changes have no later self-review",
      ],
      decision: {
        question: "Close is not possible. Run self-review again first. "
          + "changes made during the latest review; "
          + "cross-review changes have no later self-review.",
        onYes: null,
        onYesArg: null,
        onNo: null,
      },
    });
    const blocked = await runCliInProcess(["close", run.path, "--preview"], dir);
    expect(blocked.stdout).toContain("on yes: none\n");
    const refused = "review.self: cross-review changed code and no later self-review covers it\n";
    const unacked = await runCliInProcess(["close", run.path, "--via", "arg"], dir);
    expect(unacked.code).toBe(4);
    expect(unacked.stderr).toBe(refused);
    const acked = await runCliInProcess(
      ["close", run.path, "--via", "arg", "--ack-warnings"],
      dir,
    );
    expect(acked.code).toBe(4);
    expect(acked.stderr).toBe(refused);

    await runCliInProcess(["review", "new", run.path, "self", "--tool", "cursor"], dir);
    expect((await runCliInProcess(["review", "done", run.path, "self"], dir)).code).toBe(0);
    const after = await runCliInProcess(["close", run.path, "--preview", "--json"], dir);
    expect(JSON.parse(after.stdout)).toMatchObject({
      recommend: "y",
      reasons: [],
      decision: { onYes: `atry close ${basename(run.path)} --via confirm` },
    });
    const closed = await runCliInProcess(
      ["close", run.path, "--via", "arg", "--ack-warnings", "--json"],
      dir,
    );
    expect(closed.code).toBe(0);
    expect(JSON.parse(closed.stdout)).toMatchObject({ lifecycle: "closed" });
  });
});

test("next marks review done as a developer decision only when testCommand is set", async () => {
  for (const testCommand of [undefined, "npm test"]) {
    await withTempGitRepo(async (dir) => {
      if (testCommand !== undefined) {
        await writeFile(
          join(dir, ".agent-relay.json"),
          JSON.stringify({ schema: 1, requireReviews: ["self"], smallChange: 100, testCommand }),
        );
        await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
      }
      await gitCommit(dir);
      const created = await runCliInProcess(
        ["run", "new", "--slug", "next-tests", "--title", "Next tests", "--json"],
        dir,
      );
      const run = JSON.parse(created.stdout) as { path: string };
      await reachReview(run.path, dir);
      await runCliInProcess(["review", "new", run.path, "self", "--tool", "cursor"], dir);
      const next = JSON.parse(
        (await runCliInProcess(["next", run.path, "--json"], dir)).stdout,
      ) as {
        actions: { kind: string; command: string; needsHuman: boolean; question?: string }[];
      };
      const action = next.actions[0];
      expect(action?.kind).toBe("review-done");
      if (testCommand === undefined) {
        expect(action?.command).not.toContain("--run-tests");
        expect(action?.needsHuman).toBe(false);
        expect(action).not.toHaveProperty("question");
      } else {
        expect(action?.command).toMatch(/ --run-tests$/);
        expect(action?.needsHuman).toBe(true);
        expect(action?.question).toBe("Run npm test and record the result?");
      }
    });
  }
});

async function reviewWithFinding(
  dir: string,
  slug: string,
  finding: { severity: string; status: string },
  policy?: object,
): Promise<string> {
  if (policy !== undefined) {
    await writeFile(join(dir, ".agent-relay.json"), JSON.stringify({ schema: 1, ...policy }));
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
  }
  await gitCommit(dir);
  const created = await runCliInProcess(
    ["run", "new", "--slug", slug, "--title", "T", "--json"],
    dir,
  );
  const run = (JSON.parse(created.stdout) as { path: string }).path;
  await reachReview(run, dir);
  await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
  await writeFile(
    join(run, "30-self-review", "01.md"),
    "# self\n\n- F1: x is null\n\n## Acceptance\n",
  );
  await writeFile(
    join(run, "30-self-review", "01.json"),
    `${
      JSON.stringify({
        schema: 1,
        kind: "self",
        tool: "cursor",
        model: "unknown",
        findings: [{ id: "F1", file: null, line: null, evidence: "x", ...finding }],
        open: [],
      })
    }\n`,
  );
  const done = await runCliInProcess(["review", "done", run, "self"], dir);
  expect(done.code, done.stderr).toBe(0);
  return run;
}

test("close refuses an open high finding that no ack flag passes", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await reviewWithFinding(dir, "high-open", { severity: "high", status: "open" });
    const preview = await runCliInProcess(["close", run, "--preview", "--json"], dir);
    const body = JSON.parse(preview.stdout) as {
      recommend: string;
      reasons: string[];
      decision: { onYes: string | null };
    };
    expect(body.recommend).toBe("n");
    expect(body.reasons).toContain("open high finding: self F1");
    expect(body.decision.onYes).toBeNull();
    for (
      const flags of [[], ["--via", "arg"], ["--via", "arg", "--ack-warnings", "--ack-open"], [
        "--ack-fixes",
      ]]
    ) {
      const refused = await runCliInProcess(["close", run, ...flags], dir);
      expect(refused.code).toBe(4);
      expect(refused.stderr).toContain("open high finding: self F1");
    }
    const waived = await runCliInProcess(["close", run, "--waive-review", "why"], dir);
    expect(waived.code).toBe(4);
    const abandoned = await runCliInProcess(["close", run, "--abandon", "dropped", "--json"], dir);
    expect(abandoned.code, abandoned.stderr).toBe(0);
  });
});

test.each([
  { severity: "high", status: "fixed" },
  { severity: "high", status: "rejected" },
  { severity: "high", status: "settled" },
  { severity: "medium", status: "open" },
  { severity: "low", status: "open" },
])("close passes the finding gate for %j", async (finding) => {
  await withTempGitRepo(async (dir) => {
    const run = await reviewWithFinding(dir, "finding-pass", finding);
    const closed = await runCliInProcess(["close", run, "--via", "arg", "--json"], dir);
    expect(closed.code, closed.stderr).toBe(0);
  });
});

test("close passes escalated high findings when open questions are acknowledged", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const created = await runCliInProcess(
      ["run", "new", "--slug", "escalated-high", "--title", "Escalated", "--json"],
      dir,
    );
    const run = (JSON.parse(created.stdout) as { path: string }).path;
    await reachReview(run, dir);
    await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
    await writeFile(
      join(run, "30-self-review", "01.md"),
      "# self\n\n## Findings\n\n- F1: external constraint\n\n- Q1: Accept F1?\n  - a. Defer\n  - b. Fix\n\n## Acceptance\n",
    );
    await writeFile(
      join(run, "30-self-review", "01.json"),
      `${
        JSON.stringify({
          schema: 1,
          kind: "self",
          tool: "cursor",
          model: "unknown",
          findings: [{
            id: "F1",
            severity: "high",
            file: "src/a.ts",
            line: 1,
            status: "escalated",
            evidence: "requires product decision",
          }],
          unverified: [],
          open: [{ q: "Accept F1?", a: "Defer", b: "Fix" }],
        })
      }\n`,
    );
    const done = await runCliInProcess(["review", "done", run, "self"], dir);
    expect(done.code, done.stderr).toBe(0);
    const preview = await runCliInProcess(["close", run, "--preview", "--json"], dir);
    expect(preview.code, preview.stderr).toBe(0);
    const body = JSON.parse(preview.stdout) as { reasons: string[] };
    expect(body.reasons).toEqual(["open items"]);
    const closed = await runCliInProcess(
      ["close", run, "--via", "arg", "--ack-open", "--json"],
      dir,
    );
    expect(closed.code, closed.stderr).toBe(0);
  });
});

async function setupUnverifiedRun(
  dir: string,
  slug: string,
  reviewIntegrity: boolean,
  unverified: unknown[],
): Promise<string> {
  await writeFile(
    join(dir, ".agent-relay.json"),
    JSON.stringify({
      schema: 1,
      requireReviews: ["self"],
      smallChange: 0,
      strict: { reviewIntegrity },
    }),
  );
  await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
  await gitCommit(dir, `policy ${slug}`);
  const created = await runCliInProcess(
    ["run", "new", "--slug", slug, "--title", slug, "--json"],
    dir,
  );
  const run = (JSON.parse(created.stdout) as { path: string }).path;
  await reachReview(run, dir);
  await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
  await writeFile(
    join(run, "30-self-review", "01.json"),
    `${
      JSON.stringify({
        schema: 1,
        kind: "self",
        tool: "cursor",
        model: "unknown",
        findings: [],
        unverified,
        open: [],
      })
    }\n`,
  );
  const done = await runCliInProcess(["review", "done", run, "self"], dir);
  expect(done.code, done.stderr).toBe(0);
  return run;
}

test("close refuses open unverified assumptions in strict mode and passes verified or acked", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await setupUnverifiedRun(dir, "unverified-gate", true, [{
      id: "U1",
      claim: "Remote endpoint accepts 100KB payload",
      status: "open",
      evidence: "No staging check run yet",
    }]);

    const preview = await runCliInProcess(["close", run, "--preview", "--json"], dir);
    expect(preview.code, preview.stderr).toBe(0);
    const body = JSON.parse(preview.stdout) as {
      recommend: string;
      reasons: string[];
      decision: { onYes: string | null };
    };
    expect(body.recommend).toBe("n");
    expect(body.reasons).toContain("open unverified assumptions");
    expect(body.decision.onYes).toBeNull();

    const refused = await runCliInProcess(["close", run, "--via", "arg"], dir);
    expect(refused.code).toBe(4);
    expect(refused.stderr).toBe(
      "review.unverified: latest review has open unverified assumptions\n",
    );

    await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
    await writeFile(
      join(run, "30-self-review", "02.json"),
      `${
        JSON.stringify({
          schema: 1,
          kind: "self",
          tool: "cursor",
          model: "unknown",
          findings: [],
          unverified: [
            {
              id: "U1",
              claim: "Remote endpoint accepts 100KB payload",
              status: "acked",
              evidence: "Verify in staging before release",
            },
            {
              id: "U2",
              claim: "Node 22 supports fetch",
              status: "verified",
              evidence: "Confirmed in CI",
            },
          ],
          open: [],
        })
      }\n`,
    );
    const done2 = await runCliInProcess(["review", "done", run, "self"], dir);
    expect(done2.code, done2.stderr).toBe(0);
    const closed = await runCliInProcess(["close", run, "--via", "arg", "--json"], dir);
    expect(closed.code, closed.stderr).toBe(0);
  });
});

test("close refuses open unverified assumptions without --via and allows --waive-review in strict mode", async () => {
  await withTempGitRepo(async (dir) => {
    const openItem = [{
      id: "U1",
      claim: "Remote endpoint accepts 100KB payload",
      status: "open",
      evidence: "No staging check run yet",
    }];
    const nonStrictRun = await setupUnverifiedRun(dir, "unverified-no-via", false, openItem);
    const refused = await runCliInProcess(["close", nonStrictRun], dir);
    expect(refused.code).toBe(4);
    expect(refused.stderr).toBe(
      "review.unverified: latest review has open unverified assumptions\n",
    );

    const strictRun = await setupUnverifiedRun(dir, "unverified-waive", true, openItem);
    const waived = await runCliInProcess(
      ["close", strictRun, "--via", "arg", "--waive-review", "deferred"],
      dir,
    );
    expect(waived.code, waived.stderr).toBe(0);
  });
});

test("close ignores a high finding that an older review carried", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await reviewWithFinding(dir, "older-high", { severity: "high", status: "open" });
    await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
    const next = await runCliInProcess(["review", "done", run, "self"], dir);
    expect(next.code, next.stderr).toBe(0);
    const closed = await runCliInProcess(["close", run, "--via", "arg", "--json"], dir);
    expect(closed.code, closed.stderr).toBe(0);
  });
});

test("close refuses failed tests in strict mode and hard close, and accepts them in soft close", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self"],
        smallChange: 0,
        testCommand: "node -e \"process.exit(1)\"",
        strict: { reviewIntegrity: true },
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir, "strict failing tests");
    const created = await runCliInProcess(
      ["run", "new", "--slug", "strict-failed-tests", "--title", "Failed", "--json"],
      dir,
    );
    const run = (JSON.parse(created.stdout) as { path: string }).path;
    await reachReview(run, dir);
    await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
    const done = await runCliInProcess(["review", "done", run, "self", "--run-tests"], dir);
    expect(done.code, done.stderr).toBe(0);

    const refused = await runCliInProcess(["close", run, "--via", "arg"], dir);
    expect(refused.code).toBe(4);
    expect(refused.stderr).toBe("review.tests: latest review has failed tests\n");

    const hardRefused = await runCliInProcess(["close", run], dir);
    expect(hardRefused.code).toBe(4);
    expect(hardRefused.stderr).toBe("review.tests: latest review has failed tests\n");
  });

  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self"],
        smallChange: 0,
        testCommand: "node -e \"process.exit(1)\"",
        strict: { reviewIntegrity: false },
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir, "soft failing tests");
    const created = await runCliInProcess(
      ["run", "new", "--slug", "soft-failed-tests", "--title", "Soft failed", "--json"],
      dir,
    );
    const run = (JSON.parse(created.stdout) as { path: string }).path;
    await reachReview(run, dir);
    await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
    const done = await runCliInProcess(["review", "done", run, "self", "--run-tests"], dir);
    expect(done.code, done.stderr).toBe(0);

    const hardRefused = await runCliInProcess(["close", run], dir);
    expect(hardRefused.code).toBe(4);
    expect(hardRefused.stderr).toBe("review.tests: latest review has failed tests\n");

    const closed = await runCliInProcess(
      ["close", run, "--via", "arg", "--ack-warnings", "--json"],
      dir,
    );
    expect(closed.code, closed.stderr).toBe(0);
    const events = (await readFile(join(run, "events.jsonl"), "utf8")).trim().split("\n")
      .map((line) => JSON.parse(line) as { action: string; reason?: string });
    expect(events.find((event) => event.action === "closed")?.reason).toContain("failed tests");
  });
});
