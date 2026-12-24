import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { gitCommit, reachReview, runCliInProcess, withTempGitRepo } from "./helper.js";
import { createRun } from "./plan-helper.js";

async function createCompletedReview(dir: string, slug: string): Promise<string> {
  await gitCommit(dir);
  const run = await createRun(dir, slug);
  await reachReview(run, dir);
  await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
  await writeFile(
    join(run, "30-self-review", "01.md"),
    "# self\n\n- Q1: Choose?\n  - a. Small\n  - b. Durable\n- Q2: Need data?\n  - Need: sample\n\n## Acceptance\n",
  );
  await writeFile(
    join(run, "30-self-review", "01.json"),
    `${
      JSON.stringify({
        schema: 1,
        kind: "self",
        tool: "cursor",
        model: "unknown",
        fixed: 0,
        open: [
          { q: "Choose?", a: "Small", b: "Durable" },
          { q: "Need data?", need: "sample" },
        ],
      })
    }\n`,
  );
  const done = await runCliInProcess(["review", "done", run, "self"], dir);
  if (done.code !== 0) throw new Error(done.stderr);
  return run;
}

test("atry review decide records choice and need answers against the completed review", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-answers");
    const choice = await runCliInProcess(["review", "decide", run, "Q1", "a", "--json"], dir);
    expect(choice.code).toBe(0);
    const need = await runCliInProcess(["review", "decide", run, "Q2", "a", "--json"], dir);
    expect(need.code).toBe(0);
    const bad = await runCliInProcess(["review", "decide", run, "Q3", "a"], dir);
    expect(bad.code).toBe(2);
    expect(bad.stderr).toContain("question id is outside the open list");
    const events = (await readFile(join(run, "events.jsonl"), "utf8"))
      .trim().split("\n").map((line) =>
        JSON.parse(line) as {
          action?: string;
          answer?: string;
          question?: string;
          ref?: string;
        }
      ).filter((event) => event.action === "decided");
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      answer: "a",
      question: "Choose?",
      ref: "30-self-review/01.json",
    });
    expect(events[1]?.answer).toBe("a");
  });
});

test("review done refuses a dropped question without a decision", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-dropped");
    await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
    await writeFile(join(run, "30-self-review", "02.md"), "# self\n\n## Acceptance\n");
    await writeFile(
      join(run, "30-self-review", "02.json"),
      `${
        JSON.stringify({
          schema: 1,
          kind: "self",
          tool: "cursor",
          model: "unknown",
          fixed: 0,
          open: [],
        })
      }\n`,
    );
    const done = await runCliInProcess(["review", "done", run, "self"], dir);
    expect(done.code).toBe(2);
    expect(done.stderr).toContain("open question was dropped without a decision: Choose?");
  });
});

test("close accepts open items with recorded decisions", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-close");
    await runCliInProcess(["review", "decide", run, "Q1", "b"], dir);
    await runCliInProcess(["review", "decide", run, "Q2", "Use the sample"], dir);
    const closed = await runCliInProcess(["close", run], dir);
    expect(closed.code).toBe(0);
    expect(closed.stdout).toContain("closed");
  });
});

test("atry review decide handles validation and text formatting", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-errors");
    // decideText output formatting
    const textResult = await runCliInProcess(["review", "decide", run, "Q1", "a"], dir);
    expect(textResult.code).toBe(0);
    expect(textResult.stdout).toContain("question: Choose?\nanswer: a\naction: decided\n");

    // question already decided
    const duplicate = await runCliInProcess(["review", "decide", run, "Q1", "b"], dir);
    expect(duplicate.code).toBe(2);
    expect(duplicate.stderr).toContain("question already decided");

    // invalid question id
    const badId = await runCliInProcess(["review", "decide", run, "invalid", "a"], dir);
    expect(badId.code).toBe(2);
    expect(badId.stderr).toContain("invalid question id");

    // empty answer
    const emptyAnswer = await runCliInProcess(["review", "decide", run, "Q2", "   "], dir);
    expect(emptyAnswer.code).toBe(2);
    expect(emptyAnswer.stderr).toContain("answer is empty");

    // invalid choice answer
    const badChoice = await runCliInProcess(["review", "decide", run, "Q2", "a"], dir);
    expect(badChoice.code).toBe(0);
  });
});

test("atry review decide rejects choice answers other than a or b", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-choice-err");
    const badChoice = await runCliInProcess(["review", "decide", run, "Q1", "c"], dir);
    expect(badChoice.code).toBe(2);
    expect(badChoice.stderr).toContain("choice answer must be a or b");
  });
});

type NextJson = {
  recommendation: string;
  actions: {
    kind: string;
    command: string;
    args: { review?: string; question?: string };
    needsHuman: boolean;
    question?: string;
  }[];
};

async function nextJson(run: string, dir: string): Promise<NextJson> {
  const result = await runCliInProcess(["next", run, "--json"], dir);
  expect(result.code, result.stderr).toBe(0);
  return JSON.parse(result.stdout) as NextJson;
}

test("atry next asks each undecided question before close", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-next");
    const first = await nextJson(run, dir);
    expect(first.recommendation).toMatch(/^atry review decide \d+ Q1 <answer>$/);
    expect(first.actions[0]).toMatchObject({
      kind: "decide",
      args: { review: "self", question: "Q1" },
      needsHuman: true,
      question: "Q1: Choose?\na. Small\nb. Durable",
    });
    // Closing with --ack-open stays a developer choice.
    expect(first.actions.at(-1)?.command).toMatch(/^atry close \d+ --preview$/);
    const detail = await runCliInProcess(["status", run, "--json"], dir);
    expect((JSON.parse(detail.stdout) as { next: string }).next, detail.stderr).toBe(
      first.recommendation,
    );
    const list = await runCliInProcess(["status", "--json"], dir);
    const rows = (JSON.parse(list.stdout) as { runs: { next: string }[] }).runs;
    expect(rows[0]?.next, list.stderr).toBe(first.recommendation);

    await runCliInProcess(["review", "decide", run, "Q1", "b"], dir);
    const second = await nextJson(run, dir);
    expect(second.actions[0]).toMatchObject({
      args: { question: "Q2" },
      question: "Q2: Need data?\nNeed: sample",
    });

    await runCliInProcess(["review", "decide", run, "Q2", "Use the sample"], dir);
    const done = await nextJson(run, dir);
    expect(done.actions.map((action) => action.kind)).not.toContain("decide");
  });
});

test("atry next finishes a started review before it asks an older question", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-started");
    await runCliInProcess(["review", "new", run, "self", "--tool", "cursor"], dir);
    const next = await nextJson(run, dir);
    expect(next.actions.map((action) => action.kind)).toEqual(["review-done"]);
  });
});

test("atry next still renders when the completed review is unreadable", async () => {
  await withTempGitRepo(async (dir) => {
    const run = await createCompletedReview(dir, "decide-unreadable");
    await writeFile(join(run, "30-self-review", "01.json"), "{");
    const next = await nextJson(run, dir);
    expect(next.actions.map((action) => action.kind)).not.toContain("decide");
    const close = await runCliInProcess(["close", run], dir);
    expect(close.code).not.toBe(0);
    expect(close.stderr).toContain("could not read completed review");
  });
});
