import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import {
  distillKnowledgeDone,
  distillKnowledgeDoneText,
  distillKnowledgeNew,
  distillKnowledgeNewText,
  distillSource,
  distillSourceText,
  type KnowledgeIndex,
} from "../src/core/distill-knowledge.js";
import { gitCommit, runCliInProcess, withTempDir, withTempGitRepo } from "./helper.js";
import { createRun } from "./plan-helper.js";
import { createdEvent, plannedState, runCache, runName, seedRelay, seedRun } from "./seed.js";

test("atry distill source collects plan, implement, reviews, decisions, and candidate scope across lifecycles", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(
      relay,
      runName,
      {
        ...(runCache({
          ...plannedState,
          lifecycle: "abandoned",
          stage: "cross-review",
          tasks: [{ id: "T1", status: "done" }],
        }) as Record<string, unknown>),
        from: "brainstorms/20261017-demo",
      },
      [
        createdEvent,
        {
          schema: 1,
          ts: "2026-10-17T00:01:00.000Z",
          stage: "plan",
          action: "approved",
          via: "confirm",
        },
        {
          schema: 1,
          ts: "2026-10-17T00:02:00.000Z",
          stage: "self-review",
          action: "decided",
          question: "Keep relative path?",
          answer: "a",
          ref: "30-self-review/01.json",
        },
        {
          schema: 1,
          ts: "2026-10-17T00:03:00.000Z",
          stage: "run",
          action: "abandoned",
          reason: "superseded",
        },
      ],
    );
    await mkdir(join(runDir, "10-plan"), { recursive: true });
    await writeFile(join(runDir, "10-plan", "overview.md"), "# Overview\nUse Option A.\n");
    await writeFile(
      join(runDir, "10-plan", "index.json"),
      `${
        JSON.stringify({
          schema: 1,
          tasks: [{
            id: "T1",
            title: "Task 1",
            deps: [],
            files: ["src/a.ts"],
            path: "10-plan/T1.md",
          }],
        })
      }\n`,
    );
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\nImplemented.\n");
    await mkdir(join(runDir, "30-self-review"), { recursive: true });
    await writeFile(
      join(runDir, "30-self-review", "01.json"),
      `${
        JSON.stringify({
          schema: 1,
          kind: "self",
          tool: "cursor",
          model: "unknown",
          findings: [{
            id: "F1",
            severity: "medium",
            file: "src/b.ts",
            line: 10,
            status: "fixed",
            evidence: "fixed in src/b.ts",
          }],
          open: [],
        })
      }\n`,
    );

    const beforeEvents = await readFile(join(runDir, "events.jsonl"), "utf8");
    const res = await runCliInProcess(["distill", "source", runDir, "--json"], root);
    expect(res.code, res.stderr).toBe(0);
    const body = JSON.parse(res.stdout) as Awaited<ReturnType<typeof distillSource>>;
    expect(body.schema).toBe(1);
    expect(body.run.lifecycle).toBe("abandoned");
    expect(body.run.brainstorm).toBe("brainstorms/20261017-demo");
    expect(body.plan.overview).toContain("Option A");
    expect(body.plan.tasks).toEqual([
      {
        id: "T1",
        title: "Task 1",
        files: ["src/a.ts"],
        implement: "# T1\nImplemented.\n",
      },
    ]);
    expect(body.reviews).toHaveLength(1);
    expect(body.decisions).toHaveLength(3);
    expect(body.candidateScope).toEqual(["src/a.ts", "src/b.ts"]);
    expect(body.origins.humanDecided).toContain("10-plan/overview.md");
    expect(body.origins.humanDecided).toContain("30-self-review/01.json");
    expect(body.origins.reviewConfirmed).toEqual(["30-self-review/01.json"]);
    expect(await readFile(join(runDir, "events.jsonl"), "utf8")).toBe(beforeEvents);

    const textRes = await runCliInProcess(["distill", "source", runDir], root);
    expect(textRes.code, textRes.stderr).toBe(0);
    expect(textRes.stdout).toContain(`run: ${runName}`);
    expect(textRes.stdout).toContain("candidate scope: 2");

    const directSource = await distillSource(runDir);
    expect(distillSourceText(directSource)).toContain(`run: ${runName}`);
  });
});

test("atry distill source works on planned runs and supports --run for colliding slug", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    await createRun(dir, "source");
    const res = await runCliInProcess(["distill", "source", "--run", "source", "--json"], dir);
    expect(res.code, res.stderr).toBe(0);
    const body = JSON.parse(res.stdout) as Awaited<ReturnType<typeof distillSource>>;
    expect(body.run.lifecycle).toBe("planned");
    expect(body.plan.tasks).toEqual([]);
  });
});

test("distill knowledge new derives origins, scope, allocates max+1 IDs, and rejects duplicates", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(
      relay,
      runName,
      runCache({ ...plannedState, lifecycle: "reviewing", stage: "self-review" }),
      [
        createdEvent,
        {
          schema: 1,
          ts: "2026-10-17T00:01:00.000Z",
          stage: "plan",
          action: "approved",
          via: "confirm",
        },
      ],
    );
    await mkdir(join(runDir, "10-plan"), { recursive: true });
    await writeFile(join(runDir, "10-plan", "overview.md"), "# Overview\nUse v2 API.\n");
    await writeFile(
      join(runDir, "10-plan", "index.json"),
      `${
        JSON.stringify({
          schema: 1,
          tasks: [{ id: "T1", title: "T1", deps: [], files: ["src/x.ts"], path: "10-plan/T1.md" }],
        })
      }\n`,
    );
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\nImplemented.\n");
    await mkdir(join(runDir, "30-self-review"), { recursive: true });
    await writeFile(
      join(runDir, "30-self-review", "01.json"),
      `${
        JSON.stringify({
          schema: 1,
          kind: "self",
          tool: "cursor",
          model: "unknown",
          findings: [{
            id: "F1",
            severity: "high",
            file: "src/y.ts",
            line: 5,
            status: "fixed",
            evidence: "fixed",
          }],
          open: [],
        })
      }\n`,
    );

    const beforeEvents = await readFile(join(runDir, "events.jsonl"), "utf8");

    // 1. human-decided via approved 10-plan/overview.md, explicit --scope
    const first = await runCliInProcess(
      [
        "distill",
        "knowledge",
        "new",
        runDir,
        "--type",
        "decision",
        "--slug",
        "use-v2-api",
        "--title",
        "Use v2 API",
        "--evidence",
        "10-plan/overview.md",
        "--scope",
        "src/x.ts",
        "--json",
      ],
      root,
    );
    expect(first.code, first.stderr).toBe(0);
    const firstBody = JSON.parse(first.stdout) as {
      item: { id: string; origin: string; file: string };
    };
    expect(firstBody.item.id).toBe("01");
    expect(firstBody.item.origin).toBe("human-decided");
    expect(firstBody.item.file).toBe("decision_01_use-v2-api.md");

    // 2. review-confirmed with derived scope from 30-self-review/01.json#F1
    const second = await distillKnowledgeNew(runDir, {
      type: "gotcha",
      slug: "edge-case-1",
      title: "Edge case 1",
      evidence: ["30-self-review/01.json#F1"],
    });
    expect(second.item.id).toBe("02");
    expect(second.item.origin).toBe("review-confirmed");
    expect(second.item.scope).toEqual(["src/y.ts"]);

    // 3. agent-claimed with derived scope from 20-implement/T1.md, same slug but different type
    const third = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "edge-case-1",
      title: "Lesson from T1",
      evidence: ["20-implement/T1.md"],
    });
    expect(third.item.id).toBe("03");
    expect(third.item.origin).toBe("agent-claimed");
    expect(third.item.scope).toEqual(["src/x.ts"]);

    // 4. Duplicate (type, slug) rejected
    await expect(
      distillKnowledgeNew(runDir, {
        type: "decision",
        slug: "use-v2-api",
        title: "Dup",
        evidence: ["10-plan/overview.md"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "slug" });

    // 5. Deleting item 01 and adding another allocates max(existing)+1 = 04
    const indexPath = join(runDir, "90-distill", "knowledge", "index.json");
    const idx = JSON.parse(await readFile(indexPath, "utf8")) as KnowledgeIndex;
    idx.items = idx.items.filter((item) => item.id !== "01");
    await writeFile(indexPath, `${JSON.stringify(idx, null, 2)}\n`);
    await rm(join(runDir, "90-distill", "knowledge", "decision_01_use-v2-api.md"));

    const fourth = await runCliInProcess(
      [
        "distill",
        "knowledge",
        "new",
        runDir,
        "--type",
        "decision",
        "--slug",
        "after-delete",
        "--title",
        "After delete",
        "--evidence",
        "events.jsonl",
      ],
      root,
    );
    expect(fourth.code, fourth.stderr).toBe(0);
    expect(fourth.stdout).toContain("id: 04");
    expect(fourth.stdout).toContain("origin: human-decided");
    expect(await readFile(join(runDir, "events.jsonl"), "utf8")).toBe(beforeEvents);
  });
});

test("distill knowledge new validates flags and scope paths", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(relay, runName, runCache(plannedState), [createdEvent]);
    await mkdir(join(runDir, "10-plan"), { recursive: true });
    await writeFile(join(runDir, "10-plan", "overview.md"), "# Overview\n");

    await expect(
      distillKnowledgeNew(runDir, {
        type: "note",
        slug: "bad-type",
        title: "Bad",
        evidence: ["10-plan/overview.md"],
      }),
    ).rejects.toMatchObject({ fieldPath: "type" });

    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "Bad_Slug",
        title: "Bad",
        evidence: ["10-plan/overview.md"],
      }),
    ).rejects.toMatchObject({ fieldPath: "slug" });

    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "empty-title",
        title: "   ",
        evidence: ["10-plan/overview.md"],
      }),
    ).rejects.toMatchObject({ fieldPath: "title" });

    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "no-evidence",
        title: "No evidence",
        evidence: [],
      }),
    ).rejects.toMatchObject({ fieldPath: "evidence" });

    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "bad-scope",
        title: "Bad scope",
        evidence: ["10-plan/overview.md"],
        scope: ["../outside.ts"],
      }),
    ).rejects.toMatchObject({ fieldPath: "scope[0]" });
  });
});

test("distill knowledge done validates files, rejects placeholders/orphans, and writes sha256", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(relay, runName, runCache(plannedState), [createdEvent]);
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\n");

    // Missing index.json -> exit 3
    const missing = await runCliInProcess(["distill", "knowledge", "done", runDir], root);
    expect(missing.code).toBe(3);
    expect(missing.stderr).toContain("90-distill/knowledge/index.json");

    const created = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "keep-tests-fast",
      title: "Keep tests fast",
      evidence: ["20-implement/T1.md"],
    });

    // Scaffold placeholder rejected
    const placeholder = await runCliInProcess(["distill", "knowledge", "done", runDir], root);
    expect(placeholder.code).toBe(2);
    expect(placeholder.stderr).toContain("items[0].file");

    // Heading-only rejected
    await writeFile(created.filePath, "# Keep tests fast\n");
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "items[0].file",
    });

    // Real content succeeds and writes sha256
    const content = "# Keep tests fast\n\nMock external processes where possible.\n";
    await writeFile(created.filePath, content);
    const expectedHash = createHash("sha256").update(Buffer.from(content, "utf8")).digest("hex");

    const beforeEvents = await readFile(join(runDir, "events.jsonl"), "utf8");
    const done = await runCliInProcess(["distill", "knowledge", "done", runDir, "--json"], root);
    expect(done.code, done.stderr).toBe(0);
    expect(JSON.parse(done.stdout)).toMatchObject({ schema: 1, items: 1 });
    const index = JSON.parse(await readFile(created.indexPath, "utf8")) as KnowledgeIndex;
    expect(index.items[0]?.sha256).toBe(expectedHash);
    expect(await readFile(join(runDir, "events.jsonl"), "utf8")).toBe(beforeEvents);

    // Orphan .md file rejected
    await writeFile(join(runDir, "90-distill", "knowledge", "orphan.md"), "# Orphan\nBody.\n");
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "90-distill/knowledge/orphan.md",
    });
    await rm(join(runDir, "90-distill", "knowledge", "orphan.md"));

    // Missing referenced .md file rejected
    await rm(created.filePath);
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "items[0].file",
    });

    // Invalid JSON rejected with field path
    await writeFile(created.indexPath, "{bad json");
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "90-distill/knowledge/index.json",
    });

    // Schema error rejected with field path
    await writeFile(created.indexPath, "{\"schema\":1}\n");
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "90-distill/knowledge/index.json:runId",
    });

    // Root schema error ([] instead of object)
    await writeFile(created.indexPath, "[]\n");
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "90-distill/knowledge/index.json",
    });

    // Duplicate id, duplicate (type, slug), and wrong filename in index.json
    const baseItem = {
      id: "01",
      type: "lesson",
      slug: "a",
      title: "A",
      file: "lesson_01_a.md",
      scope: [],
      origin: "agent-claimed",
      evidence: ["20-implement/T1.md"],
      sha256: null,
    };
    await writeFile(
      created.indexPath,
      `${JSON.stringify({ schema: 1, runId: "1", items: [baseItem, baseItem] })}\n`,
    );
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "90-distill/knowledge/index.json:items[1].id",
    });

    await writeFile(
      created.indexPath,
      `${
        JSON.stringify({
          schema: 1,
          runId: "1",
          items: [baseItem, { ...baseItem, id: "02", file: "lesson_02_a.md" }],
        })
      }\n`,
    );
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "90-distill/knowledge/index.json:items[1].slug",
    });

    await writeFile(
      created.indexPath,
      `${
        JSON.stringify({
          schema: 1,
          runId: "1",
          items: [{ ...baseItem, file: "wrong.md" }],
        })
      }\n`,
    );
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "90-distill/knowledge/index.json:items[0].file",
    });
  });
});

test("distill source and knowledge handle legacy reviews, empty files, and non-md files", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(relay, runName, runCache(plannedState), [createdEvent]);
    await mkdir(join(runDir, "30-self-review"), { recursive: true });
    await writeFile(
      join(runDir, "30-self-review", "01.json"),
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
    const src = await distillSource(runDir);
    expect(src.reviews[0]?.findings).toEqual([]);
    expect(src.candidateScope).toEqual([]);

    const created = await distillKnowledgeNew(runDir, {
      type: "gotcha",
      slug: "empty-check",
      title: "Empty check",
      evidence: ["30-self-review/01.json"],
      scope: ["src/a.ts", "src/a.ts"],
    });
    expect(created.item.scope).toEqual(["src/a.ts"]);

    const humanItem = await distillKnowledgeNew(runDir, {
      type: "decision",
      slug: "direct-human",
      title: "Direct human",
      evidence: ["events.jsonl", "30-self-review/01.json"],
    });
    expect(humanItem.item.origin).toBe("review-confirmed");
    expect(humanItem.item.scope).toEqual([]);

    // Placeholder marker rejected in-process
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "items[0].file",
    });

    await writeFile(created.filePath, "   \n");
    await expect(distillKnowledgeDone(runDir)).rejects.toMatchObject({
      fieldPath: "items[0].file",
    });

    await writeFile(created.filePath, "# Empty check\n\nFilled in.\n");
    await writeFile(humanItem.filePath, "# Direct human\n\nFilled in.\n");
    await writeFile(join(runDir, "90-distill", "knowledge", "notes.txt"), "ignored\n");
    await mkdir(join(runDir, "90-distill", "knowledge", "subdir"), { recursive: true });
    const done = await distillKnowledgeDone(runDir);
    expect(done.items).toBe(2);
    expect(distillKnowledgeNewText(created)).toContain("created: gotcha_01_empty-check.md");
    expect(distillKnowledgeDoneText(done)).toContain("knowledge: ok");

    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T99.md"), "# T99\n");
    const noScope = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "no-scope",
      title: "No scope",
      evidence: ["20-implement/T99.md"],
    });
    expect(noScope.item.scope).toEqual([]);

    // Non-ENOENT errors propagate from helpers
    await mkdir(join(runDir, "10-plan", "overview.md"), { recursive: true });
    await expect(distillSource(runDir)).rejects.toThrow();
    await rm(join(runDir, "10-plan", "overview.md"), { recursive: true });

    await writeFile(join(runDir, "10-plan", "index.json"), "{}\n");
    await expect(distillSource(runDir)).rejects.toMatchObject({ code: "validation" });
    await rm(join(runDir, "10-plan", "index.json"));

    await rm(created.indexPath);
    await mkdir(created.indexPath, { recursive: true });
    await expect(distillKnowledgeDone(runDir)).rejects.toThrow();
  });
});

test("distill source detects sorted repo ruleFiles without contents", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(relay, runName, runCache(plannedState), [createdEvent]);

    const emptyRes = await runCliInProcess(["distill", "source", runDir, "--json"], root);
    expect(emptyRes.code, emptyRes.stderr).toBe(0);
    const emptyBody = JSON.parse(emptyRes.stdout) as Awaited<ReturnType<typeof distillSource>>;
    expect(emptyBody.ruleFiles).toEqual([]);
    expect(distillSourceText(emptyBody)).toContain("rule files: 0");

    await writeFile(join(root, "GEMINI.md"), "secret-gemini-rule\n");
    await writeFile(join(root, "AGENTS.md"), "secret-agents-rule\n");
    await writeFile(join(root, "CONTRIBUTING.md"), "secret-contrib-rule\n");
    await writeFile(join(root, "README.md"), "ignored\n");
    await mkdir(join(root, "CLAUDE.md"), { recursive: true });

    const foundRes = await runCliInProcess(["distill", "source", runDir, "--json"], root);
    expect(foundRes.code, foundRes.stderr).toBe(0);
    const foundBody = JSON.parse(foundRes.stdout) as Awaited<ReturnType<typeof distillSource>>;
    expect(foundBody.ruleFiles).toEqual(["AGENTS.md", "CONTRIBUTING.md", "GEMINI.md"]);
    expect(foundRes.stdout).not.toContain("secret-agents-rule");
    expect(foundRes.stdout).not.toContain("secret-gemini-rule");
    expect(distillSourceText(foundBody)).toContain("rule files: 3");
  });
});

test("distill knowledge new validates, deduplicates, omits, and preserves tags and supersedes", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(relay, runName, runCache(plannedState), [createdEvent]);
    await mkdir(join(runDir, "10-plan"), { recursive: true });
    await writeFile(join(runDir, "10-plan", "overview.md"), "# Overview\n");
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\n");

    const withoutMeta = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "no-meta",
      title: "No meta",
      evidence: ["20-implement/T1.md"],
      tags: [],
      supersedes: [],
    });
    expect("tags" in withoutMeta.item).toBe(false);
    expect("supersedes" in withoutMeta.item).toBe(false);

    const cliRes = await runCliInProcess(
      [
        "distill",
        "knowledge",
        "new",
        runDir,
        "--type",
        "decision",
        "--slug",
        "with-meta",
        "--title",
        "With meta",
        "--evidence",
        "10-plan/overview.md",
        "--tag",
        "cli",
        "--tag",
        "cli",
        "--tag",
        "mcp-index",
        "--supersedes",
        "1797414953/decision_01_old-choice",
        "--supersedes",
        "1797414953/decision_01_old-choice",
        "--json",
      ],
      root,
    );
    expect(cliRes.code, cliRes.stderr).toBe(0);
    const cliBody = JSON.parse(cliRes.stdout) as {
      filePath: string;
      indexPath: string;
      item: { tags?: string[]; supersedes?: string[] };
    };
    expect(cliBody.item.tags).toEqual(["cli", "mcp-index"]);
    expect(cliBody.item.supersedes).toEqual(["1797414953/decision_01_old-choice"]);

    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "bad-tag",
        title: "Bad tag",
        evidence: ["20-implement/T1.md"],
        tags: ["Bad_Tag"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "tags[0]" });

    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "bad-supersedes",
        title: "Bad supersedes",
        evidence: ["20-implement/T1.md"],
        supersedes: ["1797414953/decision_01_old-choice", "not-a-ref"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "supersedes[1]" });

    await writeFile(withoutMeta.filePath, "# No meta\n\nBody.\n");
    await writeFile(cliBody.filePath, "# With meta\n\nBody.\n");
    const done = await distillKnowledgeDone(runDir);
    expect(done.items).toBe(2);

    const saved = JSON.parse(await readFile(cliBody.indexPath, "utf8")) as KnowledgeIndex;
    expect("tags" in saved.items[0]!).toBe(false);
    expect("supersedes" in saved.items[0]!).toBe(false);
    expect(saved.items[1]?.tags).toEqual(["cli", "mcp-index"]);
    expect(saved.items[1]?.supersedes).toEqual(["1797414953/decision_01_old-choice"]);
  });
});

test("distill knowledge new validates evidence refs and restricts events.jsonl human-decided origin", async () => {
  await withTempDir(async (root) => {
    const relay = await seedRelay(root);
    const runDir = await seedRun(relay, runName, runCache(plannedState), [createdEvent]);
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\n");
    await mkdir(join(runDir, "30-self-review"), { recursive: true });
    await writeFile(
      join(runDir, "30-self-review", "01.json"),
      `${
        JSON.stringify({
          schema: 1,
          kind: "self",
          tool: "cursor",
          model: "unknown",
          findings: [{
            id: "F1",
            severity: "low",
            file: "src/a.ts",
            line: 1,
            status: "fixed",
            evidence: "fixed",
          }],
          open: [],
        })
      }\n`,
    );

    // Nonexistent evidence file rejected via CLI with exit code 2 and field path evidence[0]
    const missingFile = await runCliInProcess(
      [
        "distill",
        "knowledge",
        "new",
        runDir,
        "--type",
        "lesson",
        "--slug",
        "missing-file",
        "--title",
        "Missing file",
        "--evidence",
        "10-plan/missing.md",
      ],
      root,
    );
    expect(missingFile.code).toBe(2);
    expect(missingFile.stderr).toContain("evidence[0]");

    // Path traversal rejected
    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "escape",
        title: "Escape",
        evidence: ["../outside.md"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "evidence[0]" });

    // Empty fragment / leading # rejected
    await expect(
      distillKnowledgeNew(runDir, {
        type: "lesson",
        slug: "empty-frag",
        title: "Empty frag",
        evidence: ["events.jsonl#"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "evidence[0]" });

    // Unknown review finding fragment rejected via CLI with exit code 2 and field path evidence[0]
    const missingFinding = await runCliInProcess(
      [
        "distill",
        "knowledge",
        "new",
        runDir,
        "--type",
        "gotcha",
        "--slug",
        "missing-finding",
        "--title",
        "Missing finding",
        "--evidence",
        "30-self-review/01.json#F99",
      ],
      root,
    );
    expect(missingFinding.code).toBe(2);
    expect(missingFinding.stderr).toContain("evidence[0]");

    // Unknown events.jsonl fragment rejected (including non-canonical ./ prefix)
    await expect(
      distillKnowledgeNew(runDir, {
        type: "decision",
        slug: "missing-event",
        title: "Missing event",
        evidence: ["events.jsonl#decided"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "evidence[0]" });

    await expect(
      distillKnowledgeNew(runDir, {
        type: "decision",
        slug: "missing-event-dot",
        title: "Missing event dot",
        evidence: ["./events.jsonl#bogus"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "evidence[0]" });

    await expect(
      distillKnowledgeNew(runDir, {
        type: "gotcha",
        slug: "missing-finding-dot",
        title: "Missing finding dot",
        evidence: ["./30-self-review/01.json#F99"],
      }),
    ).rejects.toMatchObject({ code: "validation", fieldPath: "evidence[0]" });

    // events.jsonl with no human decision event does NOT become human-decided
    const noDecision = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "no-decision-events",
      title: "No decision events",
      evidence: ["events.jsonl"],
    });
    expect(noDecision.item.origin).toBe("agent-claimed");

    // Add a decided event pointing to 30-self-review/01.json
    const runDir2 = await seedRun(
      relay,
      "20261017-1792660552-decided",
      runCache({ ...plannedState, lifecycle: "reviewing", stage: "self-review" }),
      [
        createdEvent,
        {
          schema: 1,
          ts: "2026-10-17T00:02:00.000Z",
          stage: "self-review",
          action: "decided",
          question: "Use strict check?",
          answer: "a",
          ref: "30-self-review/01.json",
        },
      ],
    );
    await mkdir(join(runDir2, "20-implement"), { recursive: true });
    await writeFile(join(runDir2, "20-implement", "T1.md"), "# T1\n");
    await mkdir(join(runDir2, "30-self-review"), { recursive: true });
    await writeFile(
      join(runDir2, "30-self-review", "01.json"),
      await readFile(join(runDir, "30-self-review", "01.json"), "utf8"),
    );

    // events.jsonl#created is valid but not a human decision
    const nonDecisionFragment = await distillKnowledgeNew(runDir2, {
      type: "lesson",
      slug: "created-event",
      title: "Created event",
      evidence: ["events.jsonl#created"],
    });
    expect(nonDecisionFragment.item.origin).toBe("agent-claimed");

    // events.jsonl#decided and events.jsonl#<ref> -> human-decided
    const decidedFragment = await distillKnowledgeNew(runDir2, {
      type: "decision",
      slug: "decided-event",
      title: "Decided event",
      evidence: ["events.jsonl#decided"],
    });
    expect(decidedFragment.item.origin).toBe("human-decided");

    const decidedByRef = await distillKnowledgeNew(runDir2, {
      type: "decision",
      slug: "decided-by-ref",
      title: "Decided by ref",
      evidence: ["events.jsonl#30-self-review/01.json"],
    });
    expect(decidedByRef.item.origin).toBe("human-decided");

    // review ref without decision -> review-confirmed
    await writeFile(
      join(runDir2, "30-self-review", "02.json"),
      await readFile(join(runDir, "30-self-review", "01.json"), "utf8"),
    );
    const reviewItem = await distillKnowledgeNew(runDir2, {
      type: "gotcha",
      slug: "review-item",
      title: "Review item",
      evidence: ["./30-self-review/02.json#F1"],
    });
    expect(reviewItem.item.origin).toBe("review-confirmed");
    expect(reviewItem.item.evidence).toEqual(["30-self-review/02.json#F1"]);

    // implement ref -> agent-claimed
    const implementItem = await distillKnowledgeNew(runDir2, {
      type: "lesson",
      slug: "implement-item",
      title: "Implement item",
      evidence: ["20-implement/T1.md"],
    });
    expect(implementItem.item.origin).toBe("agent-claimed");
  });
});

const execFileAsync = promisify(execFile);

test("distill knowledge index records repo, baseCommit, createdAt and accepts legacy index files", async () => {
  // 1. HTTPS origin remote normalized to owner/name and createdAt preserved across items
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    await execFileAsync("git", ["remote", "add", "origin", "https://github.com/acme/widget.git"], {
      cwd: dir,
    });
    const runDir = await createRun(dir, "meta-https");
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\n");

    const first = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "first-item",
      title: "First item",
      evidence: ["20-implement/T1.md"],
    });
    const index1 = JSON.parse(await readFile(first.indexPath, "utf8")) as KnowledgeIndex;
    expect(index1.repo).toBe("acme/widget");
    expect(index1.baseCommit).toMatch(/^[0-9a-f]{40,}$/);
    expect(index1.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);

    const originalCreatedAt = "2026-01-01T00:00:00.000Z";
    await writeFile(
      first.indexPath,
      `${JSON.stringify({ ...index1, createdAt: originalCreatedAt }, null, 2)}\n`,
    );

    await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "second-item",
      title: "Second item",
      evidence: ["20-implement/T1.md"],
    });
    const index2 = JSON.parse(await readFile(first.indexPath, "utf8")) as KnowledgeIndex;
    expect(index2.createdAt).toBe(originalCreatedAt);
    expect(index2.repo).toBe("acme/widget");
    expect(index2.baseCommit).toBe(index1.baseCommit);
  });

  // 2. SSH (scp-like) and ssh:// remote normalization
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    await execFileAsync("git", ["remote", "add", "origin", "git@github.com:acme/ssh-repo.git"], {
      cwd: dir,
    });
    const runDir = await createRun(dir, "meta-ssh");
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\n");

    const created = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "ssh-item",
      title: "SSH item",
      evidence: ["20-implement/T1.md"],
    });
    const idx = JSON.parse(await readFile(created.indexPath, "utf8")) as KnowledgeIndex;
    expect(idx.repo).toBe("acme/ssh-repo");

    await execFileAsync(
      "git",
      ["remote", "set-url", "origin", "ssh://git@github.com:2222/acme/ssh-url.git"],
      { cwd: dir },
    );
    await writeFile(
      created.indexPath,
      `${JSON.stringify({ schema: 1, runId: idx.runId, items: idx.items }, null, 2)}\n`,
    );
    await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "ssh-url-item",
      title: "SSH URL item",
      evidence: ["20-implement/T1.md"],
    });
    const idx2 = JSON.parse(await readFile(created.indexPath, "utf8")) as KnowledgeIndex;
    expect(idx2.repo).toBe("acme/ssh-url");
  });

  // 3. No origin remote and file:// remote fall back to basename(repoRoot); legacy index accepted by done
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const runDir = await createRun(dir, "meta-local");
    await mkdir(join(runDir, "20-implement"), { recursive: true });
    await writeFile(join(runDir, "20-implement", "T1.md"), "# T1\n");

    const created = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "local-item",
      title: "Local item",
      evidence: ["20-implement/T1.md"],
    });
    const idx = JSON.parse(await readFile(created.indexPath, "utf8")) as KnowledgeIndex;
    expect(idx.repo).toBe(basename(dir));

    await execFileAsync("git", ["remote", "add", "origin", "file:///tmp/local-bare.git"], {
      cwd: dir,
    });
    await writeFile(
      created.indexPath,
      `${JSON.stringify({ schema: 1, runId: idx.runId, items: idx.items }, null, 2)}\n`,
    );
    await writeFile(created.filePath, "# Local item\n\nFilled in.\n");
    const done = await distillKnowledgeDone(runDir);
    expect(done.items).toBe(1);

    const legacySaved = JSON.parse(await readFile(created.indexPath, "utf8")) as KnowledgeIndex;
    expect("repo" in legacySaved).toBe(false);
    expect("baseCommit" in legacySaved).toBe(false);
    expect("createdAt" in legacySaved).toBe(false);

    const nextCreated = await distillKnowledgeNew(runDir, {
      type: "lesson",
      slug: "file-remote-item",
      title: "File remote item",
      evidence: ["20-implement/T1.md"],
    });
    const afterFileRemote = JSON.parse(
      await readFile(nextCreated.indexPath, "utf8"),
    ) as KnowledgeIndex;
    expect(afterFileRemote.repo).toBe(basename(dir));

    // Malformed URL and single-segment path also fall back to basename(dir)
    for (const remoteUrl of ["https://[", "https://github.com/onlyone.git", "not-a-url"]) {
      await execFileAsync("git", ["remote", "set-url", "origin", remoteUrl], { cwd: dir });
      await writeFile(
        created.indexPath,
        `${JSON.stringify({ schema: 1, runId: idx.runId, items: idx.items }, null, 2)}\n`,
      );
      const slug = `fallback-${remoteUrl.replace(/[^a-z0-9]/gi, "").toLowerCase()}`;
      const res = await distillKnowledgeNew(runDir, {
        type: "lesson",
        slug,
        title: `Fallback ${slug}`,
        evidence: ["20-implement/T1.md"],
      });
      const updated = JSON.parse(await readFile(res.indexPath, "utf8")) as KnowledgeIndex;
      expect(updated.repo).toBe(basename(dir));
    }
  });
});
