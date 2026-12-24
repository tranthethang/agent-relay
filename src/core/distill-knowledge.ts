import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { z } from "zod";
import { loadPlanIndex } from "./claim.js";
import { fromZod, RelayError } from "./error.js";
import { type EventLine, parseEventLine } from "./event.js";
import { atomicWrite, isEnoent, joinUnder, readJson, readJsonl, readText } from "./files.js";
import { gitProgram } from "./git.js";
import { listReviewPaths, readReviewDocument, type ReviewJson } from "./review.js";
import { parseRunJson, type RunJson } from "./run.js";
import { schemaVersion } from "./vocab.js";

export const knowledgeTypes = ["decision", "lesson", "gotcha"] as const;
export type KnowledgeType = (typeof knowledgeTypes)[number];

export const knowledgeOrigins = ["human-decided", "review-confirmed", "agent-claimed"] as const;
export type KnowledgeOrigin = (typeof knowledgeOrigins)[number];

export const knowledgeTypeSchema = z.enum(knowledgeTypes);
export const knowledgeOriginSchema = z.enum(knowledgeOrigins);
export const knowledgeSlugSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const knowledgeIdSchema = z.string().regex(/^\d{2,}$/);
export const knowledgeTagSchema = z.string().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/);
export const knowledgeSupersedesSchema = z
  .string()
  .regex(/^\d+\/(?:decision|lesson|gotcha)_\d{2,}_[a-z0-9]+(?:-[a-z0-9]+)*$/);

export const knowledgeItemSchema = z.object({
  id: knowledgeIdSchema,
  type: knowledgeTypeSchema,
  slug: knowledgeSlugSchema,
  title: z.string().min(1),
  file: z.string().min(1),
  scope: z.array(z.string().min(1)),
  origin: knowledgeOriginSchema,
  evidence: z.array(z.string().min(1)).min(1),
  tags: z.array(knowledgeTagSchema).min(1).optional(),
  supersedes: z.array(knowledgeSupersedesSchema).min(1).optional(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
}).strict();

export type KnowledgeItem = z.infer<typeof knowledgeItemSchema>;

export const knowledgeIndexSchema = z.object({
  schema: z.literal(schemaVersion),
  runId: z.string().min(1),
  repo: z.string().min(1).optional(),
  baseCommit: z.string().min(1).optional(),
  createdAt: z.string().min(1).optional(),
  items: z.array(knowledgeItemSchema),
}).strict().superRefine((value, context) => {
  const seenIds = new Set<string>();
  const seenTypeSlugs = new Set<string>();
  value.items.forEach((item, index) => {
    if (seenIds.has(item.id)) {
      context.addIssue({
        code: "custom",
        message: `duplicate knowledge id ${item.id}`,
        path: ["items", index, "id"],
      });
    }
    seenIds.add(item.id);
    const key = `${item.type}:${item.slug}`;
    if (seenTypeSlugs.has(key)) {
      context.addIssue({
        code: "custom",
        message: `duplicate knowledge item for ${item.type} and ${item.slug}`,
        path: ["items", index, "slug"],
      });
    }
    seenTypeSlugs.add(key);
    const expectedFile = knowledgeFilename(item.type, item.id, item.slug);
    if (item.file !== expectedFile) {
      context.addIssue({
        code: "custom",
        message: `file must be ${expectedFile}`,
        path: ["items", index, "file"],
      });
    }
  });
});

export type KnowledgeIndex = z.infer<typeof knowledgeIndexSchema>;

export type DistillSourceDecision = {
  stage: string;
  action: string;
  question?: string;
  answer?: string;
  via?: string;
  ref?: string;
  reason?: string;
};

export type DistillSourceResult = {
  schema: 1;
  run: {
    name: string;
    id: string;
    slug: string;
    title: string;
    lifecycle: RunJson["state"]["lifecycle"];
    stage: RunJson["state"]["stage"];
    brainstorm: string | null;
  };
  plan: {
    overview: string | null;
    tasks: Array<{
      id: string;
      title: string;
      files: string[];
      implement: string | null;
    }>;
  };
  reviews: Array<{
    path: string;
    kind: ReviewJson["kind"];
    findings: NonNullable<ReviewJson["findings"]>;
    unverified: NonNullable<ReviewJson["unverified"]>;
    open: ReviewJson["open"];
  }>;
  decisions: DistillSourceDecision[];
  candidateScope: string[];
  ruleFiles: string[];
  origins: {
    humanDecided: string[];
    reviewConfirmed: string[];
  };
};

export type KnowledgeNewInput = {
  type: string;
  slug: string;
  title: string;
  evidence: string[];
  scope?: string[];
  tags?: string[];
  supersedes?: string[];
};

export type KnowledgeNewResult = {
  schema: 1;
  indexPath: string;
  filePath: string;
  item: KnowledgeItem;
};

export type KnowledgeDoneResult = {
  schema: 1;
  indexPath: string;
  items: number;
  verified: string[];
};

const execFileAsync = promisify(execFile);
export const knowledgeRelDir = "90-distill/knowledge";
export const knowledgeIndexRel = `${knowledgeRelDir}/index.json`;
const placeholderMarker = "<!-- TODO:";
const repoRuleFilenames = ["AGENTS.md", "CLAUDE.md", "GEMINI.md", "CONTRIBUTING.md"] as const;

/** Format the canonical Markdown filename for a knowledge item. */
export function knowledgeFilename(type: KnowledgeType, id: string, slug: string): string {
  return `${type}_${id}_${slug}.md`;
}

/** Collect plan, implement, review, decision, and candidate scope metadata without mutating events. */
export async function distillSource(runDir: string): Promise<DistillSourceResult> {
  const { runJson, events, reviews } = await loadRunArtifacts(runDir);
  const overview = await readOptionalText(join(runDir, "10-plan", "overview.md"));
  const planIndex = await readOptionalPlanIndex(runDir);

  const tasks: DistillSourceResult["plan"]["tasks"] = [];
  const scopeSet = new Set<string>();
  for (const task of planIndex?.tasks ?? []) {
    for (const file of task.files) scopeSet.add(file);
    const implement = await readOptionalText(join(runDir, "20-implement", `${task.id}.md`));
    tasks.push({ id: task.id, title: task.title, files: task.files, implement });
  }

  const reviewSummaries: DistillSourceResult["reviews"] = [];
  for (const [path, doc] of reviews) {
    const findings = doc.findings ?? [];
    for (const finding of findings) {
      if (finding.file !== null) scopeSet.add(finding.file);
    }
    reviewSummaries.push({
      path,
      kind: doc.kind,
      findings,
      unverified: doc.unverified ?? [],
      open: doc.open,
    });
  }

  const decisions = extractDecisions(events);
  const origins = collectOriginRefs(events, reviews);
  const ruleFiles = await detectRepoRuleFiles(runDir);

  return {
    schema: schemaVersion,
    run: {
      name: basename(runDir),
      id: runJson.id,
      slug: runJson.slug,
      title: runJson.title,
      lifecycle: runJson.state.lifecycle,
      stage: runJson.state.stage,
      brainstorm: runJson.from ?? null,
    },
    plan: { overview, tasks },
    reviews: reviewSummaries,
    decisions,
    candidateScope: [...scopeSet].sort(),
    ruleFiles,
    origins,
  };
}

/** Format `distill source` output for terminal display. */
export function distillSourceText(result: DistillSourceResult): string {
  const lines = [
    `run: ${result.run.name}`,
    `lifecycle: ${result.run.lifecycle}`,
    `stage: ${result.run.stage}`,
    `tasks: ${result.plan.tasks.length}`,
    `reviews: ${result.reviews.length}`,
    `decisions: ${result.decisions.length}`,
    `candidate scope: ${result.candidateScope.length}`,
    `rule files: ${result.ruleFiles.length}`,
  ];
  return `${lines.join("\n")}\n`;
}

/** Scaffold a knowledge item in `90-distill/knowledge/index.json` and its Markdown file. */
export async function distillKnowledgeNew(
  runDir: string,
  input: KnowledgeNewInput,
): Promise<KnowledgeNewResult> {
  const type = parseKnowledgeType(input.type);
  const slug = parseKnowledgeSlug(input.slug);
  const title = input.title.trim();
  if (title.length === 0) throw new RelayError("validation", "title must not be empty", "title");
  const rawEvidence = input.evidence.map((entry) => entry.trim()).filter((entry) =>
    entry.length > 0
  );
  if (rawEvidence.length === 0) {
    throw new RelayError("validation", "at least one --evidence ref is required", "evidence");
  }

  const { runJson, events, reviews } = await loadRunArtifacts(runDir);
  const evidence = await validateEvidenceRefs(runDir, rawEvidence, events, reviews);
  const planIndex = await readOptionalPlanIndex(runDir);
  const existing = await readKnowledgeIndex(runDir);
  const repo = existing?.repo ?? await resolveRepoName(runDir);
  const baseCommit = existing?.baseCommit ?? runJson.base;
  const createdAt = existing?.createdAt ?? new Date().toISOString();
  const index: KnowledgeIndex = existing
    ? { ...existing, repo, baseCommit, createdAt }
    : {
      schema: schemaVersion,
      runId: runJson.id,
      repo,
      baseCommit,
      createdAt,
      items: [],
    };

  if (index.items.some((item) => item.type === type && item.slug === slug)) {
    throw new RelayError(
      "validation",
      `duplicate knowledge item for ${type} and ${slug}`,
      "slug",
    );
  }

  const id = nextKnowledgeId(index.items);
  const file = knowledgeFilename(type, id, slug);
  const origin = deriveOrigin(evidence, events, reviews);
  const scope = input.scope !== undefined && input.scope.length > 0
    ? validateScopePaths(input.scope)
    : deriveScopeFromEvidence(evidence, planIndex?.tasks ?? [], reviews);
  const tags = input.tags !== undefined && input.tags.length > 0
    ? parseUniqueRefs(
      input.tags,
      knowledgeTagSchema,
      "tags",
      "tag must match ^[a-z0-9]+(-[a-z0-9]+)*$",
    )
    : undefined;
  const supersedes = input.supersedes !== undefined && input.supersedes.length > 0
    ? parseUniqueRefs(
      input.supersedes,
      knowledgeSupersedesSchema,
      "supersedes",
      "supersedes ref must match <runId>/<type>_<id>_<slug>",
    )
    : undefined;

  const item: KnowledgeItem = {
    id,
    type,
    slug,
    title,
    file,
    scope,
    origin,
    evidence,
    ...(tags !== undefined ? { tags } : {}),
    ...(supersedes !== undefined ? { supersedes } : {}),
    sha256: null,
  };
  index.items.push(item);

  const knowledgeDir = join(runDir, knowledgeRelDir);
  await mkdir(knowledgeDir, { recursive: true });
  const filePath = joinUnder(knowledgeDir, file);
  const scaffold =
    `# ${title}\n\n${placeholderMarker} describe this ${type} and its supporting evidence -->\n`;
  await atomicWrite(filePath, scaffold);

  const indexPath = join(runDir, knowledgeIndexRel);
  await atomicWrite(indexPath, `${JSON.stringify(index, null, 2)}\n`);

  return { schema: schemaVersion, indexPath, filePath, item };
}

/** Format `distill knowledge new` output for terminal display. */
export function distillKnowledgeNewText(result: KnowledgeNewResult): string {
  return `created: ${result.item.file}\nid: ${result.item.id}\norigin: ${result.item.origin}\n`;
}

/** Validate `90-distill/knowledge/index.json` and its `.md` files, recording SHA-256 hashes. */
export async function distillKnowledgeDone(runDir: string): Promise<KnowledgeDoneResult> {
  const index = await readKnowledgeIndex(runDir);
  if (index === null) {
    throw new RelayError("not_found", "knowledge index not found", knowledgeIndexRel);
  }

  const knowledgeDir = join(runDir, knowledgeRelDir);
  const verified: string[] = [];
  const listedFiles = new Set<string>();

  for (let i = 0; i < index.items.length; i += 1) {
    const item = index.items[i]!;
    listedFiles.add(item.file);
    const filePath = joinUnder(knowledgeDir, item.file);
    let raw: Buffer;
    try {
      raw = await readFile(filePath);
    } catch (error) {
      if (isEnoent(error)) {
        throw new RelayError(
          "validation",
          `missing knowledge file ${item.file}`,
          `items[${i}].file`,
        );
      }
      throw error;
    }
    const text = raw.toString("utf8").replaceAll("\r\n", "\n").replaceAll("\r", "\n");
    if (isPlaceholderContent(text)) {
      throw new RelayError(
        "validation",
        `knowledge file ${item.file} has empty or placeholder content`,
        `items[${i}].file`,
      );
    }
    item.sha256 = createHash("sha256").update(raw).digest("hex");
    verified.push(item.file);
  }

  await rejectOrphanMarkdown(knowledgeDir, listedFiles);

  const indexPath = join(runDir, knowledgeIndexRel);
  await atomicWrite(indexPath, `${JSON.stringify(index, null, 2)}\n`);
  return { schema: schemaVersion, indexPath, items: index.items.length, verified };
}

/** Format `distill knowledge done` output for terminal display. */
export function distillKnowledgeDoneText(result: KnowledgeDoneResult): string {
  return `knowledge: ok\nitems: ${result.items}\n`;
}

function parseKnowledgeType(value: string): KnowledgeType {
  const parsed = knowledgeTypeSchema.safeParse(value);
  if (!parsed.success) {
    throw new RelayError(
      "validation",
      `type must be one of ${knowledgeTypes.join(", ")}`,
      "type",
    );
  }
  return parsed.data;
}

function parseKnowledgeSlug(value: string): string {
  const parsed = knowledgeSlugSchema.safeParse(value);
  if (!parsed.success) {
    throw new RelayError(
      "validation",
      "slug must match ^[a-z0-9]+(-[a-z0-9]+)*$",
      "slug",
    );
  }
  return parsed.data;
}

function nextKnowledgeId(items: KnowledgeItem[]): string {
  let maxId = 0;
  for (const item of items) {
    const num = Number.parseInt(item.id, 10);
    if (Number.isFinite(num) && num > maxId) maxId = num;
  }
  return String(maxId + 1).padStart(2, "0");
}

function validateScopePaths(paths: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < paths.length; i += 1) {
    const normalized = paths[i]!.trim().replaceAll("\\", "/");
    if (
      normalized.length === 0
      || normalized.startsWith("/")
      || /^[A-Za-z]:/.test(normalized)
      || normalized.split("/").includes("..")
    ) {
      throw new RelayError(
        "validation",
        "scope path must be a relative path inside the repo",
        `scope[${i}]`,
      );
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

function parseUniqueRefs(
  values: string[],
  schema: z.ZodType<string>,
  field: string,
  message: string,
): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]!.trim();
    if (!schema.safeParse(value).success) {
      throw new RelayError("validation", message, `${field}[${i}]`);
    }
    if (!seen.has(value)) {
      seen.add(value);
      out.push(value);
    }
  }
  return out;
}

async function resolveRepoName(runDir: string): Promise<string> {
  const repoRoot = resolve(dirname(dirname(runDir)));
  try {
    const { stdout } = await execFileAsync(gitProgram, ["remote", "get-url", "origin"], {
      cwd: repoRoot,
    });
    const normalized = normalizeGitRemoteUrl(stdout);
    if (normalized !== null) return normalized;
  } catch {
    // No git repo or no origin remote; fall back to repoRoot directory name.
  }
  return basename(repoRoot);
}

function normalizeGitRemoteUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  let rawPath: string | null = null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "file:") return null;
      rawPath = parsed.pathname;
    } catch {
      return null;
    }
  } else {
    const scpMatch = /^[^@/\s]+@[^:/\s]+:(.+)$/.exec(trimmed);
    if (scpMatch !== null) {
      rawPath = scpMatch[1]!;
    }
  }

  if (rawPath === null) return null;
  const cleaned = rawPath.replace(/^\/+|\/+$/g, "").replace(/\.git$/i, "");
  const parts = cleaned.split("/").filter((part) => part.length > 0);
  if (parts.length < 2) return null;
  return parts.join("/");
}

async function detectRepoRuleFiles(runDir: string): Promise<string[]> {
  const repoRoot = dirname(dirname(runDir));
  const found: string[] = [];
  for (const name of repoRuleFilenames) {
    try {
      const info = await stat(join(repoRoot, name));
      if (info.isFile()) found.push(name);
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }
  }
  return found.sort();
}

function deriveScopeFromEvidence(
  evidence: string[],
  tasks: Array<{ id: string; files: string[] }>,
  reviews: Map<string, ReviewJson>,
): string[] {
  const scope = new Set<string>();
  for (const ref of evidence) {
    const baseRef = ref.split("#")[0]!;
    const taskMatch = /^(?:10-plan|20-implement)\/(T[1-9]\d*)\.md$/.exec(baseRef);
    if (taskMatch !== null) {
      const task = tasks.find((entry) => entry.id === taskMatch[1]);
      for (const file of task?.files ?? []) scope.add(file);
    }
    const review = reviews.get(baseRef);
    if (review !== undefined) {
      const fragment = ref.includes("#") ? ref.split("#")[1] : undefined;
      for (const finding of review.findings ?? []) {
        if (fragment !== undefined && finding.id !== fragment) continue;
        if (finding.file !== null) scope.add(finding.file);
      }
    }
  }
  return [...scope].sort();
}

const humanDecisionActions = new Set<EventLine["action"]>([
  "decided",
  "approved",
  "waived",
  "abandoned",
]);

function isHumanDecisionEvent(event: EventLine): boolean {
  return humanDecisionActions.has(event.action);
}

function splitEvidenceRef(ref: string): [string, string | undefined] {
  const hashIndex = ref.indexOf("#");
  if (hashIndex === -1) return [ref, undefined];
  return [ref.slice(0, hashIndex), ref.slice(hashIndex + 1)];
}

async function validateEvidenceRefs(
  runDir: string,
  evidence: string[],
  events: EventLine[],
  reviews: Map<string, ReviewJson>,
): Promise<string[]> {
  const rootDir = resolve(runDir);
  const normalized: string[] = [];
  for (let i = 0; i < evidence.length; i += 1) {
    const ref = evidence[i]!;
    const fieldPath = `evidence[${i}]`;
    const [baseRef, fragment] = splitEvidenceRef(ref);
    if (baseRef.length === 0 || fragment === "") {
      throw new RelayError("validation", `invalid evidence ref ${ref}`, fieldPath);
    }

    let resolved: string;
    try {
      resolved = joinUnder(rootDir, baseRef);
    } catch (error) {
      throw new RelayError("validation", (error as Error).message, fieldPath);
    }

    let isFile = false;
    try {
      const info = await stat(resolved);
      isFile = info.isFile();
    } catch (error) {
      if (!isEnoent(error)) throw error;
    }
    if (!isFile) {
      throw new RelayError("validation", `evidence file not found: ${baseRef}`, fieldPath);
    }

    const normalizedBase = relative(rootDir, resolved).replaceAll("\\", "/");
    const normalizedRef = fragment === undefined ? normalizedBase : `${normalizedBase}#${fragment}`;

    if (normalizedBase === "events.jsonl") {
      if (
        fragment !== undefined
        && !events.some((event) => event.action === fragment || event.ref === fragment)
      ) {
        throw new RelayError(
          "validation",
          `event not found in events.jsonl: ${fragment}`,
          fieldPath,
        );
      }
      normalized.push(normalizedRef);
      continue;
    }

    const review = reviews.get(normalizedBase);
    if (review !== undefined && fragment !== undefined) {
      const found = (review.findings ?? []).some((finding) => finding.id === fragment);
      if (!found) {
        throw new RelayError(
          "validation",
          `finding ${fragment} not found in ${normalizedBase}`,
          fieldPath,
        );
      }
    }
    normalized.push(normalizedRef);
  }
  return normalized;
}

function deriveOrigin(
  evidence: string[],
  events: EventLine[],
  reviews: Map<string, ReviewJson>,
): KnowledgeOrigin {
  const humanRefs = new Set<string>();
  for (const event of events) {
    if (event.stage === "plan" && event.action === "approved") {
      humanRefs.add("10-plan/overview.md");
      humanRefs.add("10-plan/index.json");
    }
    if (isHumanDecisionEvent(event) && "ref" in event && typeof event.ref === "string") {
      humanRefs.add(event.ref);
    }
  }

  for (const ref of evidence) {
    const [baseRef, fragment] = splitEvidenceRef(ref);
    if (baseRef === "events.jsonl") {
      const matched = fragment === undefined
        ? events.some((event) => isHumanDecisionEvent(event))
        : events.some(
          (event) =>
            isHumanDecisionEvent(event) && (event.action === fragment || event.ref === fragment),
        );
      if (matched) return "human-decided";
      continue;
    }
    if (humanRefs.has(ref) || humanRefs.has(baseRef)) {
      return "human-decided";
    }
  }

  for (const ref of evidence) {
    const [baseRef] = splitEvidenceRef(ref);
    if (reviews.has(baseRef)) return "review-confirmed";
  }

  return "agent-claimed";
}

function extractDecisions(events: EventLine[]): DistillSourceDecision[] {
  const decisions: DistillSourceDecision[] = [];
  for (const event of events) {
    if (
      event.action !== "decided"
      && event.action !== "approved"
      && event.action !== "waived"
      && event.action !== "abandoned"
    ) {
      continue;
    }
    const entry: DistillSourceDecision = { stage: event.stage, action: event.action };
    if ("question" in event && typeof event.question === "string") entry.question = event.question;
    if ("answer" in event && typeof event.answer === "string") entry.answer = event.answer;
    if ("via" in event && typeof event.via === "string") entry.via = event.via;
    if ("ref" in event && typeof event.ref === "string") entry.ref = event.ref;
    if ("reason" in event && typeof event.reason === "string") entry.reason = event.reason;
    decisions.push(entry);
  }
  return decisions;
}

function collectOriginRefs(
  events: EventLine[],
  reviews: Map<string, ReviewJson>,
): DistillSourceResult["origins"] {
  const humanDecided = new Set<string>();
  for (const event of events) {
    if (event.stage === "plan" && event.action === "approved") {
      humanDecided.add("10-plan/overview.md");
    }
    if (
      event.action === "decided"
      || event.action === "approved"
      || event.action === "waived"
      || event.action === "abandoned"
    ) {
      if ("ref" in event && typeof event.ref === "string") humanDecided.add(event.ref);
    }
  }

  const reviewConfirmed = new Set<string>();
  for (const [path] of reviews) reviewConfirmed.add(path);

  return {
    humanDecided: [...humanDecided].sort(),
    reviewConfirmed: [...reviewConfirmed].sort(),
  };
}

export function isPlaceholderContent(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length === 0) return true;
  if (trimmed.includes(placeholderMarker)) return true;
  const nonEmptyLines = trimmed.split("\n").map((line) => line.trim()).filter((line) =>
    line.length > 0
  );
  if (nonEmptyLines.length === 1 && nonEmptyLines[0]!.startsWith("#")) return true;
  return false;
}

async function rejectOrphanMarkdown(knowledgeDir: string, listedFiles: Set<string>): Promise<void> {
  const entries = await readdir(knowledgeDir, { withFileTypes: true });
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith(".md")) continue;
    if (!listedFiles.has(entry.name)) {
      throw new RelayError(
        "validation",
        `orphan knowledge file ${entry.name}`,
        `${knowledgeRelDir}/${entry.name}`,
      );
    }
  }
}

export async function readKnowledgeIndex(runDir: string): Promise<KnowledgeIndex | null> {
  const path = join(runDir, knowledgeIndexRel);
  let value: unknown;
  try {
    value = await readJson(path);
  } catch (error) {
    if (isEnoent(error)) return null;
    if (error instanceof RelayError && error.message === "invalid JSON") {
      throw new RelayError("validation", "invalid JSON", knowledgeIndexRel);
    }
    throw error;
  }
  const parsed = knowledgeIndexSchema.safeParse(value);
  if (!parsed.success) {
    const issue = fromZod(parsed.error);
    const fieldPath = issue.fieldPath.length === 0
      ? knowledgeIndexRel
      : `${knowledgeIndexRel}:${issue.fieldPath}`;
    throw new RelayError(issue.code, issue.message, fieldPath);
  }
  return parsed.data;
}

async function loadRunArtifacts(runDir: string): Promise<{
  runJson: RunJson;
  events: EventLine[];
  reviews: Map<string, ReviewJson>;
}> {
  const runJson = parseRunJson(await readJson(join(runDir, "run.json")));
  const rawEvents = await readJsonl(join(runDir, "events.jsonl"));
  const events = rawEvents.map((row) => parseEventLine(row));
  const reviewPaths = [
    ...(await listReviewPaths(runDir, "self")),
    ...(await listReviewPaths(runDir, "cross")),
  ];
  const reviews = new Map<string, ReviewJson>();
  for (const rel of reviewPaths) {
    reviews.set(rel, await readReviewDocument(runDir, rel));
  }
  return { runJson, events, reviews };
}

async function readOptionalPlanIndex(runDir: string) {
  try {
    return await loadPlanIndex(runDir);
  } catch (error) {
    if (error instanceof RelayError && error.code === "not_found") return null;
    throw error;
  }
}

async function readOptionalText(filePath: string): Promise<string | null> {
  try {
    return await readText(filePath);
  } catch (error) {
    if (isEnoent(error)) return null;
    throw error;
  }
}
