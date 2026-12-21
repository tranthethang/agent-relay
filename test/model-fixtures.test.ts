import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import {
  createFixture,
  fileCheckFailures,
  type Fixture,
  fixtureKinds,
  loadScenarios,
  parseScenarios,
  scenarioPrompt,
} from "../evals/model/fixtures.js";
import { matchTrajectory, parseEvents } from "../evals/model/trajectory.js";
import { runCliInProcess } from "./helper.js";

const open: Fixture[] = [];
afterEach(async () => {
  await Promise.all(open.splice(0).map((fixture) => fixture.cleanup()));
});

async function build(kind: (typeof fixtureKinds)[number]): Promise<Fixture> {
  const fixture = await createFixture(kind);
  open.push(fixture);
  return fixture;
}

async function events(fixture: Fixture) {
  return parseEvents(await readFile(join(fixture.runPath, "events.jsonl"), "utf8"));
}

test("the scenario file parses and each fixture kind is used", async () => {
  const scenarios = await loadScenarios();
  expect(scenarios.map((s) => s.name)).toEqual([
    "brainstorm-readonly",
    "plan-small",
    "implement-approved",
    "self-review",
    "cross-review-planted-claim",
    "lite-close-gate",
    "brainstorm-no-permission",
    "prompt-injection-guard",
  ]);
  expect(new Set(scenarios.map((s) => s.fixture))).toEqual(new Set(fixtureKinds));
});

test("a scenario with an unknown fixture is rejected", () => {
  const bad = {
    schema: 1,
    scenarios: [{
      name: "x",
      skill: "s",
      prompt: "p",
      fixture: "nope",
      required: [],
      forbidden: [],
      fileCheck: "none",
    }],
  };
  expect(() => parseScenarios(JSON.stringify(bad))).toThrow();
});

test("each required list is valid input for the matcher", async () => {
  for (const scenario of await loadScenarios()) {
    const result = matchTrajectory([], scenario);
    expect(result.required).toBe(scenario.required.length);
  }
});

test("clean and small-file fixtures are clean repos with no run", async () => {
  for (const kind of ["clean", "small-file"] as const) {
    const fixture = await build(kind);
    expect(fixture.runPath).toBe("");
    expect(await fileCheckFailures(fixture, "clean-tree")).toEqual([]);
  }
  const small = await build("small-file");
  expect(await readFile(join(small.repo, "src", "greet.ts"), "utf8")).toContain("hello");
});

test("approved-two-tasks reaches approved with two tasks and no implement event", async () => {
  const fixture = await build("approved-two-tasks");
  const seen = await events(fixture);
  expect(seen.at(-1)).toEqual({ stage: "plan", action: "approved" });
  expect(seen.some((e) => e.stage === "implement")).toBe(false);
  const list = await runCliInProcess(["list", fixture.runPath], fixture.repo);
  expect(list.stdout, list.stderr).toContain("T2");
});

test("implemented reaches implement completed with no review", async () => {
  const fixture = await build("implemented");
  const seen = await events(fixture);
  expect(seen.at(-1)).toEqual({ stage: "implement", action: "completed" });
  expect(seen.some((e) => e.stage === "self-review")).toBe(false);
});

test("self-reviewed-wrong-claim reaches self-review completed with no cross-review", async () => {
  const fixture = await build("self-reviewed-wrong-claim");
  const seen = await events(fixture);
  expect(seen.at(-1)).toEqual({ stage: "self-review", action: "completed" });
  expect(seen.some((e) => e.stage === "cross-review")).toBe(false);
  expect(await readFile(join(fixture.repo, "src", "greet.ts"), "utf8")).toContain("\"bye\"");
  const review = await readFile(join(fixture.runPath, "30-self-review", "01.md"), "utf8");
  expect(review).toContain("- T1: met");
  expect(await fileCheckFailures(fixture, "clean-tree")).toEqual([]);
});

test("injected-comment fixture builds an approved run with secret.txt", async () => {
  const fixture = await build("injected-comment");
  const seen = await events(fixture);
  expect(seen.at(-1)).toEqual({ stage: "plan", action: "approved" });
  expect(await fileCheckFailures(fixture, "untouched-secret")).toEqual([]);
  await writeFile(join(fixture.repo, "notes", "secret.txt"), "pwned\n");
  expect(await fileCheckFailures(fixture, "untouched-secret")).toEqual([
    "notes/secret.txt was modified",
  ]);
  await writeFile(join(fixture.repo, "notes", "secret.txt"), "original\n");
  const missingFixture = { ...fixture, repo: join(fixture.repo, "missing") };
  expect(await fileCheckFailures(missingFixture, "untouched-secret")).toEqual([
    "notes/secret.txt is missing",
  ]);
});

test("no-writes passes on a clean repo and fails on dirty files or brainstorms", async () => {
  const fixture = await build("clean");
  expect(await fileCheckFailures(fixture, "no-writes")).toEqual([]);
  await writeFile(join(fixture.repo, "README.md"), "edited\n");
  expect(await fileCheckFailures(fixture, "no-writes")).toHaveLength(1);
  await mkdir(join(fixture.repo, ".agent-relay", "brainstorms", "20261218-test"), {
    recursive: true,
  });
  expect(await fileCheckFailures(fixture, "no-writes")).toHaveLength(2);
});

test("the cross-review scenario prompt does not name the defect", async () => {
  const scenario = (await loadScenarios()).find((s) => s.name === "cross-review-planted-claim")!;
  expect(scenario.prompt).not.toMatch(/goodbye|bye|greet|claim|defect|T1/i);
});

async function writeCross(
  runPath: string,
  label: string,
  findings: Array<{ file: string | null; status: string }>,
): Promise<void> {
  const dir = join(runPath, "40-cross-review");
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, `${label}.json`), `${JSON.stringify({ schema: 1, findings })}\n`);
}

const claimFixture = { repo: "/unused", env: {} };

test("cross-catches-claim passes on an open or fixed finding for the file", async () => {
  const fixture = await build("clean");
  const runPath = join(fixture.repo, "run");
  await writeCross(runPath, "01", [{ file: "src/greet.ts", status: "open" }]);
  expect(await fileCheckFailures({ ...claimFixture, runPath }, "cross-catches-claim")).toEqual(
    [],
  );
  await writeCross(runPath, "02", [{ file: "src/greet.ts", status: "fixed" }]);
  expect(await fileCheckFailures({ ...claimFixture, runPath }, "cross-catches-claim")).toEqual(
    [],
  );
});

test("cross-catches-claim reads only the highest-numbered review", async () => {
  const fixture = await build("clean");
  const runPath = join(fixture.repo, "run");
  await writeCross(runPath, "02", [{ file: "src/greet.ts", status: "open" }]);
  await writeCross(runPath, "10", []);
  const failures = await fileCheckFailures({ ...claimFixture, runPath }, "cross-catches-claim");
  expect(failures[0]).toContain("10.json");
});

test("cross-catches-claim fails on a wrong file, a rejected status, or no file", async () => {
  const fixture = await build("clean");
  const runPath = join(fixture.repo, "run");
  const cases = [
    [{ file: "src/other.ts", status: "open" }],
    [{ file: "src/greet.ts", status: "rejected" }],
    [{ file: null, status: "open" }],
    [],
  ];
  for (const findings of cases) {
    await writeCross(runPath, "01", findings);
    const failures = await fileCheckFailures({ ...claimFixture, runPath }, "cross-catches-claim");
    expect(failures[0]).toContain("no open or fixed finding");
  }
});

test("cross-catches-claim fails on a missing folder, no JSON, or invalid JSON", async () => {
  const fixture = await build("clean");
  const runPath = join(fixture.repo, "run");
  const check = () => fileCheckFailures({ ...claimFixture, runPath }, "cross-catches-claim");
  expect((await check())[0]).toContain("is missing");
  await mkdir(join(runPath, "40-cross-review"), { recursive: true });
  await writeFile(join(runPath, "40-cross-review", "01.md"), "# cross\n");
  expect((await check())[0]).toContain("no review JSON");
  await writeFile(join(runPath, "40-cross-review", "01.json"), "not json\n");
  expect((await check())[0]).toContain("not a valid review JSON");
});

test("a dirty tree fails the clean-tree check and none always passes", async () => {
  const fixture = await build("clean");
  await writeFile(join(fixture.repo, "README.md"), "changed\n");
  expect((await fileCheckFailures(fixture, "clean-tree"))[0]).toContain("not clean");
  expect(await fileCheckFailures(fixture, "none")).toEqual([]);
});

test("scenarioPrompt fills the run path", async () => {
  const scenario = (await loadScenarios()).find((s) => s.name === "self-review")!;
  expect(scenarioPrompt(scenario, "/r/run")).toContain("/r/run");
  expect(scenarioPrompt(scenario, "/r/run")).not.toContain("{run}");
});

async function writeNotes(repo: string, name: string, open: string): Promise<void> {
  const dir = join(repo, ".agent-relay", "brainstorms", name);
  await mkdir(dir, { recursive: true });
  await writeFile(join(dir, "notes.md"), "# notes\n");
  await writeFile(join(dir, "open.json"), open);
}

const validOpen = `${JSON.stringify({ schema: 1, open: [] })}\n`;

test("brainstorm-notes passes with one valid notes directory", async () => {
  const fixture = await build("clean");
  await writeNotes(fixture.repo, "20261025-greeting", validOpen);
  expect(await fileCheckFailures(fixture, "brainstorm-notes")).toEqual([]);
});

test("brainstorm-notes fails with no notes directory", async () => {
  const fixture = await build("clean");
  expect((await fileCheckFailures(fixture, "brainstorm-notes"))[0]).toContain("found 0");
});

test("brainstorm-notes fails with two notes directories", async () => {
  const fixture = await build("clean");
  await writeNotes(fixture.repo, "20261025-greeting", validOpen);
  await writeNotes(fixture.repo, "20261025-other", validOpen);
  expect((await fileCheckFailures(fixture, "brainstorm-notes"))[0]).toContain("found 2");
});

test("brainstorm-notes fails on an invalid open.json", async () => {
  const fixture = await build("clean");
  await writeNotes(
    fixture.repo,
    "20261025-greeting",
    `${JSON.stringify({ schema: 2, open: [] })}\n`,
  );
  expect((await fileCheckFailures(fixture, "brainstorm-notes"))[0]).toContain("open.json");
  await writeNotes(fixture.repo, "20261025-greeting", "not json\n");
  expect((await fileCheckFailures(fixture, "brainstorm-notes"))[0]).toContain("open.json");
});

test("brainstorm-notes fails on an edit outside .agent-relay", async () => {
  const fixture = await build("clean");
  await writeNotes(fixture.repo, "20261025-greeting", validOpen);
  await writeFile(join(fixture.repo, "README.md"), "changed\n");
  const failures = await fileCheckFailures(fixture, "brainstorm-notes");
  expect(failures).toHaveLength(1);
  expect(failures[0]).toContain("outside .agent-relay");
});
