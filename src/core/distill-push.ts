import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod";
import {
  type AgentmemoryClient,
  type Env,
  evolve,
  remember,
  resolveSecret,
  resolveServer,
} from "./agentmemory.js";
import {
  isPlaceholderContent,
  knowledgeIdSchema,
  type KnowledgeIndex,
  knowledgeIndexRel,
  type KnowledgeItem,
  knowledgeRelDir,
  type KnowledgeType,
  readKnowledgeIndex,
} from "./distill-knowledge.js";
import { fromZod, RelayError } from "./error.js";
import { atomicWrite, isEnoent, joinUnder, readJson } from "./files.js";
import { mainRepoName } from "./git.js";
import { acquireRunLock, releaseRunLock } from "./runlock.js";
import { schemaVersion } from "./vocab.js";

export const pushedRel = `${knowledgeRelDir}/pushed.json`;

const pushedEntrySchema = z.object({
  server: z.string().min(1),
  item: knowledgeIdSchema,
  memoryId: z.string().min(1),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  pushedAt: z.string().min(1),
}).strict();

export const pushedSchema = z.object({
  schema: z.literal(schemaVersion),
  entries: z.array(pushedEntrySchema),
}).strict().superRefine((value, context) => {
  const seen = new Set<string>();
  value.entries.forEach((entry, index) => {
    const key = `${entry.server} ${entry.item}`;
    if (seen.has(key)) {
      context.addIssue({
        code: "custom",
        message: `duplicate entry for item ${entry.item} on ${entry.server}`,
        path: ["entries", index],
      });
    }
    seen.add(key);
  });
});

type PushedEntry = z.infer<typeof pushedEntrySchema>;
type PushedState = z.infer<typeof pushedSchema>;

export type PushStatus = "created" | "unchanged" | "updated";

export type DistillPushResult = {
  schema: 1;
  server: string;
  project: string;
  items: Array<{ id: string; file: string; status: PushStatus; memoryId: string }>;
};

type ReadyItem = { item: KnowledgeItem; sha256: string; content: string };

const memoryTypes: Record<KnowledgeType, string> = {
  decision: "architecture",
  gotcha: "bug",
  lesson: "workflow",
};

/** Push the selected knowledge items to agentmemory. Every check runs before the first request. */
export async function distillPush(
  runDir: string,
  itemIds: string[],
  env: Env,
  home: string,
): Promise<DistillPushResult> {
  const index = await readKnowledgeIndex(runDir);
  if (index === null) {
    throw new RelayError("not_found", "knowledge index not found", knowledgeIndexRel);
  }
  const ready: ReadyItem[] = [];
  for (const id of new Set(itemIds)) ready.push(await readyItem(runDir, index, id));
  const state = await readPushed(runDir);
  const server = resolveServer(env);
  const client = { origin: server.origin, secret: await resolveSecret(env, home, server) };
  const project = env.AGENTMEMORY_PROJECT_NAME?.trim()
    || await mainRepoName(dirname(dirname(runDir)));

  const items: DistillPushResult["items"] = [];
  for (const entry of ready) {
    const pushed = await pushItem(runDir, client, project, state, entry);
    items.push({ id: entry.item.id, file: entry.item.file, ...pushed });
  }
  return { schema: schemaVersion, server: server.origin, project, items };
}

/** Format `distill push` output for terminal display. */
export function distillPushText(result: DistillPushResult): string {
  const lines = [`server: ${result.server}`, `project: ${result.project}`];
  for (const item of result.items) lines.push(`${item.status}: ${item.file} ${item.memoryId}`);
  return `${lines.join("\n")}\n`;
}

async function readyItem(runDir: string, index: KnowledgeIndex, id: string): Promise<ReadyItem> {
  const item = index.items.find((candidate) => candidate.id === id);
  if (item === undefined) {
    throw new RelayError("not_found", `knowledge item ${id} not found`, knowledgeIndexRel);
  }
  const refuse = (problem: string) =>
    new RelayError(
      "validation",
      `item ${id} ${problem}; run atry distill knowledge done`,
      `${knowledgeRelDir}/${item.file}`,
    );
  if (item.sha256 === null) throw refuse("has no recorded sha256");
  let raw: Buffer;
  try {
    raw = await readFile(joinUnder(join(runDir, knowledgeRelDir), item.file));
  } catch (error) {
    if (isEnoent(error)) throw refuse("has no file");
    throw error;
  }
  const text = raw.toString("utf8").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
  if (isPlaceholderContent(text)) throw refuse("has empty or placeholder content");
  if (createHash("sha256").update(raw).digest("hex") !== item.sha256) {
    throw refuse("does not match its recorded sha256");
  }
  return { item, sha256: item.sha256, content: memoryContent(index, item, text) };
}

// The server takes the memory title from the first characters of the content.
function memoryContent(index: KnowledgeIndex, item: KnowledgeItem, text: string): string {
  const source = [
    `run ${index.runId}`,
    `item ${item.file.replace(/\.md$/, "")}`,
    `origin ${item.origin}`,
    ...(index.baseCommit === undefined ? [] : [`base ${index.baseCommit}`]),
  ];
  return `${text.trim().replace(/^# +/, "")}\n\nSource: agent-relay ${source.join(", ")}\n`;
}

async function pushItem(
  runDir: string,
  client: AgentmemoryClient,
  project: string,
  state: PushedState,
  { item, sha256, content }: ReadyItem,
): Promise<{ status: PushStatus; memoryId: string }> {
  const known = state.entries.find((entry) =>
    entry.server === client.origin && entry.item === item.id
  );
  if (known?.sha256 === sha256) return { status: "unchanged", memoryId: known.memoryId };

  let status: PushStatus;
  let memoryId: string;
  try {
    if (known === undefined) {
      status = "created";
      memoryId = await remember(client, {
        content,
        type: memoryTypes[item.type],
        files: item.scope,
        concepts: item.tags ?? [],
        project,
      });
    } else {
      [status, memoryId] = await updateMemory(client, known, content);
    }
  } catch (error) {
    if (!(error instanceof RelayError)) throw error;
    throw new RelayError(error.code, `item ${item.id}: ${error.message}`, error.fieldPath);
  }

  const next: PushedEntry = {
    server: client.origin,
    item: item.id,
    memoryId,
    sha256,
    pushedAt: known !== undefined && status === "unchanged"
      ? known.pushedAt
      : new Date().toISOString(),
  };
  try {
    await recordPush(runDir, next);
  } catch {
    // Without this id, the next push would create a second version.
    throw new RelayError(
      "gate",
      `item ${item.id}: the server stored memory ${memoryId}, but the file was not written; record that id before you push again`,
      pushedRel,
    );
  }
  return { status, memoryId };
}

// Another push can finish during the request, so merge into the current file under the run lock.
// The lock does not cover the request, which can outlast the stale lock limit.
async function recordPush(runDir: string, next: PushedEntry): Promise<void> {
  const lock = await acquireRunLock(runDir);
  try {
    const { schema, entries } = await readPushed(runDir);
    const at = entries.findIndex((entry) =>
      entry.server === next.server && entry.item === next.item
    );
    if (at === -1) entries.push(next);
    else entries[at] = next;
    await atomicWrite(
      join(runDir, pushedRel),
      `${JSON.stringify({ schema, entries }, null, 2)}\n`,
    );
  } finally {
    await releaseRunLock(lock);
  }
}

async function updateMemory(
  client: AgentmemoryClient,
  known: PushedEntry,
  content: string,
): Promise<[PushStatus, string]> {
  const result = await evolve(client, { memoryId: known.memoryId, newContent: content });
  switch (result.status) {
    case "evolved":
      return ["updated", result.memoryId];
    case "unchanged":
      return ["unchanged", known.memoryId];
    case "not_found":
    case "not_latest": {
      const problem = result.status === "not_found"
        ? "does not exist on the server"
        : "is not the latest version on the server";
      throw new RelayError(
        "gate",
        `memory ${known.memoryId} ${problem}; check the entry for ${client.origin}`,
        pushedRel,
      );
    }
  }
}

async function readPushed(runDir: string): Promise<PushedState> {
  let value: unknown;
  try {
    value = await readJson(join(runDir, pushedRel));
  } catch (error) {
    if (isEnoent(error)) return { schema: schemaVersion, entries: [] };
    if (error instanceof RelayError) throw new RelayError(error.code, error.message, pushedRel);
    throw error;
  }
  const parsed = pushedSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const issue = fromZod(parsed.error);
  const path = issue.fieldPath === "" ? pushedRel : `${pushedRel}:${issue.fieldPath}`;
  throw new RelayError(issue.code, issue.message, path);
}
