import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import {
  distillKnowledgeDone,
  type KnowledgeIndex,
  type KnowledgeType,
} from "../src/core/distill-knowledge.js";
import { distillPush, distillPushText } from "../src/core/distill-push.js";
import { distillRun, verifyDistill } from "../src/core/distill.js";
import { RelayError } from "../src/core/error.js";
import { mainRepoName } from "../src/core/git.js";
import { gitCommit, withTempDir, withTempGitRepo } from "./helper.js";
import { createdEvent, plannedState, runCache, runName, seedRelay, seedRun } from "./seed.js";

const execFileAsync = promisify(execFile);
const secret = "test-secret-0123456789";

type Request = { path: string; body: Record<string, unknown> };
type Reply = { status: number; body: unknown };
type Fixture = {
  home: string;
  runDir: string;
  dir: string;
  requests: Request[];
  env: Record<string, string>;
  origin: string;
  // Replace this to script the next replies. The default stores every request.
  server: { reply: (request: Request, count: number) => Reply | Promise<Reply> };
  push: (ids: string[], env?: Record<string, string>) => ReturnType<typeof distillPush>;
};

const seeds: Array<[KnowledgeType, string]> = [
  ["decision", "keep-it"],
  ["gotcha", "watch-out"],
  ["lesson", "learn-it"],
];

function stored(_request: Request, count: number): Reply {
  return { status: 201, body: { success: true, memory: { id: `mem_${count}` } } };
}

async function withFixture(fn: (fixture: Fixture) => Promise<void>): Promise<void> {
  await withTempDir(async (home) => {
    const runDir = await seedRun(
      await seedRelay(join(home, "repo")),
      runName,
      runCache(plannedState),
      [createdEvent],
    );
    const dir = join(runDir, "90-distill", "knowledge");
    await mkdir(dir, { recursive: true });
    const index: KnowledgeIndex = {
      schema: 1,
      runId: "1792208725",
      repo: "owner/other-name",
      baseCommit: "abc",
      items: seeds.map(([type, slug], i) => ({
        id: `0${i + 1}`,
        type,
        slug,
        title: `Title ${i + 1}`,
        file: `${type}_0${i + 1}_${slug}.md`,
        scope: [`src/${slug}.ts`],
        origin: "human-decided",
        evidence: ["events.jsonl"],
        ...(type === "gotcha" ? { tags: ["cli", "http"] } : {}),
        sha256: null,
      })),
    };
    for (const item of index.items) {
      await writeFile(join(dir, item.file), `# ${item.title}\n\nBody ${item.id}.\n`);
    }
    await writeFile(join(dir, "index.json"), JSON.stringify(index));
    await distillKnowledgeDone(runDir);

    const requests: Request[] = [];
    const server: Fixture["server"] = { reply: stored };
    const http = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", async () => {
        const body = JSON.parse(Buffer.concat(chunks).toString()) as Request["body"];
        requests.push({ path: request.url ?? "", body });
        const reply = await server.reply(requests.at(-1)!, requests.length);
        response.writeHead(reply.status).end(JSON.stringify(reply.body));
      });
    });
    await new Promise<void>((resolve) => http.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
    const env = { AGENTMEMORY_URL: origin, AGENTMEMORY_SECRET: secret };
    try {
      await fn({
        home,
        runDir,
        dir,
        requests,
        env,
        origin,
        server,
        push: (ids, extra = {}) => distillPush(runDir, ids, { ...env, ...extra }, home),
      });
    } finally {
      http.closeAllConnections();
      await new Promise((resolve) => http.close(resolve));
    }
  });
}

async function failure(promise: Promise<unknown>): Promise<RelayError> {
  const error = await promise.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(RelayError);
  expect((error as RelayError).message).not.toContain(secret);
  return error as RelayError;
}

async function pushedEntries(dir: string): Promise<Array<Record<string, string>>> {
  const text = await readFile(join(dir, "pushed.json"), "utf8");
  expect(text).not.toContain(secret);
  const value = JSON.parse(text) as { schema: number; entries: Array<Record<string, string>> };
  expect(value.schema).toBe(1);
  return value.entries;
}

async function changeItem(fixture: Fixture, file: string, text: string): Promise<string> {
  await writeFile(join(fixture.dir, file), text);
  await distillKnowledgeDone(fixture.runDir);
  return createHash("sha256").update(text).digest("hex");
}

test("a push maps every type, sends exact content, and records each memory", async () => {
  await withFixture(async (fixture) => {
    const { dir, origin, push, requests, runDir } = fixture;
    const before = await Promise.all(
      [join(runDir, "events.jsonl"), join(dir, "index.json")].map((path) => readFile(path)),
    );
    const result = await push(["02", "01", "03", "02"]);
    expect(result).toEqual({
      schema: 1,
      server: origin,
      project: "repo",
      items: [
        { id: "02", file: "gotcha_02_watch-out.md", status: "created", memoryId: "mem_1" },
        { id: "01", file: "decision_01_keep-it.md", status: "created", memoryId: "mem_2" },
        { id: "03", file: "lesson_03_learn-it.md", status: "created", memoryId: "mem_3" },
      ],
    });
    expect(distillPushText(result)).toBe(
      `server: ${origin}\nproject: repo\ncreated: gotcha_02_watch-out.md mem_1\n`
        + "created: decision_01_keep-it.md mem_2\ncreated: lesson_03_learn-it.md mem_3\n",
    );
    expect(requests.map((request) => request.path)).toEqual(
      Array(3).fill("/agentmemory/remember"),
    );
    expect(requests.map((request) => request.body.type)).toEqual([
      "bug",
      "architecture",
      "workflow",
    ]);
    expect(requests[0]!.body).toEqual({
      content: "Title 2\n\nBody 02.\n\nSource: agent-relay run 1792208725, "
        + "item gotcha_02_watch-out, origin human-decided, base abc\n",
      type: "bug",
      files: ["src/watch-out.ts"],
      concepts: ["cli", "http"],
      project: "repo",
    });
    expect(requests[1]!.body.concepts).toEqual([]);

    const entries = await pushedEntries(dir);
    expect(entries.map((entry) => [entry.server, entry.item, entry.memoryId])).toEqual([
      [origin, "02", "mem_1"],
      [origin, "01", "mem_2"],
      [origin, "03", "mem_3"],
    ]);
    const after = await Promise.all(
      [join(runDir, "events.jsonl"), join(dir, "index.json")].map((path) => readFile(path)),
    );
    expect(after).toEqual(before);
  });
});

test("content has LF line endings and no base when the index has none", async () => {
  await withFixture(async (fixture) => {
    const path = join(fixture.dir, "index.json");
    const index = JSON.parse(await readFile(path, "utf8")) as KnowledgeIndex;
    delete index.baseCommit;
    await writeFile(path, JSON.stringify(index));
    await changeItem(fixture, "decision_01_keep-it.md", "# Title 1\r\n\r\nOne.\r\n## Two\r\n");
    await fixture.push(["01"]);
    expect(fixture.requests[0]!.body.content).toBe(
      "Title 1\n\nOne.\n## Two\n\nSource: agent-relay run 1792208725, "
        + "item decision_01_keep-it, origin human-decided\n",
    );
  });
});

test("a second push of the same item sends no request", async () => {
  await withFixture(async ({ push, requests }) => {
    await push(["01"]);
    const again = await push(["01"]);
    expect(again.items[0]).toMatchObject({ status: "unchanged", memoryId: "mem_1" });
    expect(requests).toHaveLength(1);
  });
});

test("a changed item evolves the stored memory and records the new id", async () => {
  await withFixture(async (fixture) => {
    const { dir, push, requests } = fixture;
    await push(["01", "02"]);
    const sha256 = await changeItem(fixture, "decision_01_keep-it.md", "# Title 1\n\nNew.\n");
    const result = await push(["01"]);
    expect(result.items[0]).toMatchObject({ status: "updated", memoryId: "mem_3" });
    expect(requests).toHaveLength(3);
    expect(requests[2]!.path).toBe("/agentmemory/evolve");
    expect(requests[2]!.body).toEqual({
      memoryId: "mem_1",
      newContent: expect.stringMatching(/^Title 1\n\nNew\.\n\nSource: /) as string,
    });
    const entries = await pushedEntries(dir);
    expect(entries).toHaveLength(2);
    expect(entries[0]).toMatchObject({ item: "01", memoryId: "mem_3", sha256 });
    expect(entries[1]).toMatchObject({ item: "02", memoryId: "mem_2" });
  });
});

test("the server code unchanged keeps the id and records the new sha256", async () => {
  await withFixture(async (fixture) => {
    await fixture.push(["01"]);
    const [first] = await pushedEntries(fixture.dir);
    const sha256 = await changeItem(fixture, "decision_01_keep-it.md", "# Title 1\n\nNew.\n");
    fixture.server.reply = () => ({ status: 400, body: { success: false, code: "unchanged" } });
    const result = await fixture.push(["01"]);
    expect(result.items[0]).toMatchObject({ status: "unchanged", memoryId: "mem_1" });
    expect(await pushedEntries(fixture.dir)).toEqual([{ ...first, sha256 }]);
  });
});

test("404 and 409 stop the push without a new memory", async () => {
  for (const [status, code] of [[404, "not_found"], [409, "not_latest"]] as const) {
    await withFixture(async (fixture) => {
      await fixture.push(["01"]);
      const before = await pushedEntries(fixture.dir);
      await changeItem(fixture, "decision_01_keep-it.md", "# Title 1\n\nNew.\n");
      fixture.server.reply = () => ({ status, body: { success: false, code } });
      const error = await failure(fixture.push(["01", "02"]));
      expect(error.code).toBe("gate");
      expect(error.message).toContain("item 01: memory mem_1");
      expect(error.fieldPath).toBe("90-distill/knowledge/pushed.json");
      expect(fixture.requests.map((request) => request.path)).toEqual([
        "/agentmemory/remember",
        "/agentmemory/evolve",
      ]);
      expect(await pushedEntries(fixture.dir)).toEqual(before);
    });
  }
});

test("a failed item keeps earlier results and stops the later items", async () => {
  await withFixture(async (fixture) => {
    fixture.server.reply = (request, count) =>
      count === 2 ? { status: 500, body: { error: "down" } } : stored(request, count);
    const error = await failure(fixture.push(["01", "02", "03"]));
    expect(error.code).toBe("gate");
    expect(error.message).toContain("item 02: ");
    expect(fixture.requests).toHaveLength(2);
    expect((await pushedEntries(fixture.dir)).map((entry) => entry.item)).toEqual(["01"]);
  });
});

test("one bad item means no request", async () => {
  type Break = (fixture: Fixture) => Promise<unknown>;
  const file = "gotcha_02_watch-out.md";
  const cases: Array<[Break, string]> = [
    [({ dir }) => writeFile(join(dir, file), "# Title 2\n\nEdited.\n"), "recorded sha256"],
    [({ dir }) => rm(join(dir, file)), "has no file"],
    [({ dir }) => writeFile(join(dir, file), "# Title 2\n"), "placeholder content"],
    [async ({ dir }) => {
      const path = join(dir, "index.json");
      const index = JSON.parse(await readFile(path, "utf8")) as KnowledgeIndex;
      index.items[1]!.sha256 = null;
      await writeFile(path, JSON.stringify(index));
    }, "no recorded sha256"],
  ];
  for (const [breakItem, message] of cases) {
    await withFixture(async (fixture) => {
      await breakItem(fixture);
      const error = await failure(fixture.push(["01", "02"]));
      expect(error.code).toBe("validation");
      expect(error.message).toContain(message);
      expect(error.message).toContain("atry distill knowledge done");
      expect(fixture.requests).toHaveLength(0);
    });
  }
});

test("an unknown item, a missing index, a bad URL, and a missing secret send no request", async () => {
  await withFixture(async ({ dir, push, requests }) => {
    expect((await failure(push(["01", "09"]))).code).toBe("not_found");
    const badUrl = await failure(push(["01"], { AGENTMEMORY_URL: "http://memory.example" }));
    expect(badUrl.code).toBe("validation");
    expect((await failure(push(["01"], { AGENTMEMORY_SECRET: "" }))).code).toBe("validation");
    await rm(join(dir, "index.json"));
    expect((await failure(push(["01"]))).code).toBe("not_found");
    expect(requests).toHaveLength(0);
  });
});

test("an entry for another server does not count as pushed", async () => {
  await withFixture(async ({ dir, origin, push, requests }) => {
    await push(["01"]);
    const [entry] = await pushedEntries(dir);
    const other = { ...entry, server: "https://memory.example", memoryId: "mem_other" };
    await writeFile(join(dir, "pushed.json"), JSON.stringify({ schema: 1, entries: [other] }));
    expect((await push(["01"])).items[0]).toMatchObject({ status: "created", memoryId: "mem_2" });
    expect(requests).toHaveLength(2);
    expect((await pushedEntries(dir)).map((row) => row.server)).toEqual([
      "https://memory.example",
      origin,
    ]);
  });
});

test("an invalid pushed.json is refused and stays unchanged", async () => {
  await withFixture(async ({ dir, origin, push, requests }) => {
    const path = join(dir, "pushed.json");
    const entry = {
      server: origin,
      item: "01",
      memoryId: "mem_1",
      sha256: "0".repeat(64),
      pushedAt: "2026-12-24T00:00:00.000Z",
    };
    const cases = [
      "{",
      "[]",
      JSON.stringify({ schema: 1, entries: [entry, entry] }),
      JSON.stringify({ schema: 1, entries: [{ ...entry, note: "x" }] }),
    ];
    for (const text of cases) {
      await writeFile(path, text);
      const error = await failure(push(["01"]));
      expect(error.code).toBe("validation");
      expect(error.fieldPath).toContain("90-distill/knowledge/pushed.json");
      expect(await readFile(path, "utf8")).toBe(text);
    }
    expect(requests).toHaveLength(0);
  });
});

test("a failed state write reports the memory id", async () => {
  await withFixture(async (fixture) => {
    fixture.server.reply = async (request, count) => {
      // A directory at the target path makes the rename fail.
      await mkdir(join(fixture.dir, "pushed.json"));
      return stored(request, count);
    };
    const error = await failure(fixture.push(["01", "02"]));
    expect(error.code).toBe("gate");
    expect(error.message).toContain("item 01: the server stored memory mem_1");
    expect(error.fieldPath).toBe("90-distill/knowledge/pushed.json");
    expect(fixture.requests).toHaveLength(1);
  });
});

test("two pushes at the same time keep both entries", async () => {
  await withFixture(async (fixture) => {
    let release = () => {};
    const both = new Promise<void>((resolve) => {
      release = resolve;
    });
    // Hold each reply until both requests arrive, so both pushes read the state before a write.
    fixture.server.reply = async (request, count) => {
      if (count === 2) release();
      await both;
      return stored(request, count);
    };
    const results = await Promise.all([fixture.push(["01"]), fixture.push(["02"])]);
    const entries = await pushedEntries(fixture.dir);
    expect(entries.map((entry) => entry.item).sort()).toEqual(["01", "02"]);
    for (const { items: [item] } of results) {
      expect(entries).toContainEqual(
        expect.objectContaining({ item: item!.id, memoryId: item!.memoryId }),
      );
    }
  });
});

test("distill verify and distill knowledge done accept pushed.json", async () => {
  await withFixture(async ({ push, runDir }) => {
    await distillRun(runDir);
    await push(["01"]);
    expect(await verifyDistill(runDir)).toMatchObject({ ok: true, extra: [] });
    expect((await distillKnowledgeDone(runDir)).items).toBe(3);
  });
});

test("AGENTMEMORY_PROJECT_NAME overrides the project", async () => {
  await withFixture(async ({ push, requests }) => {
    expect((await push(["01"], { AGENTMEMORY_PROJECT_NAME: " custom " })).project).toBe("custom");
    expect(requests[0]!.body.project).toBe("custom");
    expect((await push(["02"], { AGENTMEMORY_PROJECT_NAME: " " })).project).toBe("repo");
  });
});

test("mainRepoName covers a checkout, a linked worktree, and a separate git directory", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    expect(await mainRepoName(dir)).toBe(basename(dir));

    const linked = join(dir, "linked-name");
    await execFileAsync("git", ["worktree", "add", linked], { cwd: dir });
    expect(await mainRepoName(linked)).toBe(basename(dir));

    const separate = join(dir, "separate-name");
    await execFileAsync("git", ["init", "--separate-git-dir", join(dir, "store"), separate], {
      cwd: dir,
    });
    expect(await mainRepoName(separate)).toBe("separate-name");
  });
  await withTempDir(async (dir) => {
    expect(await mainRepoName(dir)).toBe(basename(dir));
  });
});
