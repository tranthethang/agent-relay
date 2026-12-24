import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { z } from "zod";
import { RelayError } from "./error.js";

export type Env = Readonly<Record<string, string | undefined>>;

export type AgentmemoryServer = {
  origin: string;
  loopback: boolean;
};

export type AgentmemoryClient = {
  origin: string;
  secret: string;
  timeoutMs?: number;
};

export type RememberInput = {
  content: string;
  type: string;
  files: string[];
  concepts: string[];
  project: string;
};

export type EvolveInput = {
  memoryId: string;
  newContent: string;
};

export type EvolveResult =
  | { status: "evolved"; memoryId: string }
  | { status: "unchanged" }
  | { status: "not_found" }
  | { status: "not_latest" };

const defaultUrl = "http://localhost:3111";
// The server computes an embedding before it answers.
const defaultTimeoutMs = 30_000;
const secretKey = "AGENTMEMORY_SECRET";
const maxDetailLength = 200;
const mayHaveSucceeded = "the write may have succeeded, so check the server before you push again";

const successSchema = z.object({
  success: z.literal(true),
  memory: z.object({ id: z.string().trim().min(1) }),
});
const failureSchema = z.object({
  success: z.boolean().optional(),
  error: z.string().optional(),
  code: z.string().optional(),
});

type Reply = { status: number; body: unknown };

/** Resolve the server from `AGENTMEMORY_URL`. Error text never repeats the URL, which can hold credentials. */
export function resolveServer(env: Env): AgentmemoryServer {
  const raw = env.AGENTMEMORY_URL?.trim() || defaultUrl;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw urlError("AGENTMEMORY_URL is not a valid URL");
  }
  if (url.username !== "" || url.password !== "") {
    throw urlError("AGENTMEMORY_URL must not contain a user name or password");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw urlError("AGENTMEMORY_URL must use http or https");
  }
  const loopback = isLoopback(url.hostname);
  if (url.protocol === "http:" && !loopback) {
    throw urlError("AGENTMEMORY_URL must use https for a host that is not loopback");
  }
  if (url.pathname !== "/" || url.search !== "" || url.hash !== "") {
    throw urlError("AGENTMEMORY_URL must not contain a path, query, or fragment");
  }
  return { origin: url.origin, loopback };
}

/** Resolve the secret. The files under `~/.agentmemory` apply to a loopback server only. */
export async function resolveSecret(
  env: Env,
  home: string,
  server: AgentmemoryServer,
): Promise<string> {
  let secret = usable(env[secretKey]);
  if (secret === "" && server.loopback && env.AGENTMEMORY_CREDENTIAL_MODE !== "explicit") {
    const dir = join(home, ".agentmemory");
    secret = usable(envFileValue(await readOptional(join(dir, ".env")), secretKey))
      || usable(await readOptional(join(dir, "secret")));
  }
  if (secret === "") {
    throw new RelayError("validation", "agentmemory secret not found", secretKey);
  }
  // `fetch` repeats an invalid header value in its own error, so refuse it here.
  if (!/^[\x21-\x7e]+$/.test(secret)) {
    throw new RelayError(
      "validation",
      "agentmemory secret must be printable ASCII without spaces",
      secretKey,
    );
  }
  return secret;
}

/** Create a memory with `POST /agentmemory/remember` and return its id. */
export async function remember(client: AgentmemoryClient, input: RememberInput): Promise<string> {
  const reply = await post(client, "/agentmemory/remember", input);
  return memoryId(client, reply);
}

/** Replace a memory with `POST /agentmemory/evolve`. The caller handles each refused state. */
export async function evolve(
  client: AgentmemoryClient,
  input: EvolveInput,
): Promise<EvolveResult> {
  const reply = await post(client, "/agentmemory/evolve", input);
  const failure = failureSchema.safeParse(reply.body);
  const code = failure.success && failure.data.success === false ? failure.data.code : undefined;
  if (reply.status === 400 && code === "unchanged") return { status: "unchanged" };
  // A 404 without the code comes from a server that has no such route.
  if (reply.status === 404 && code === "not_found") return { status: "not_found" };
  if (reply.status === 409 && code === "not_latest") return { status: "not_latest" };
  return { status: "evolved", memoryId: memoryId(client, reply) };
}

function urlError(message: string): RelayError {
  return new RelayError("validation", message, "AGENTMEMORY_URL");
}

function gateError(message: string): RelayError {
  return new RelayError("gate", message, "agentmemory");
}

function isLoopback(hostname: string): boolean {
  return hostname === "localhost" || hostname === "[::1]"
    || /^127(?:\.\d{1,3}){3}$/.test(hostname);
}

// An unexpanded `${NAME}` placeholder is not a secret. The agentmemory client skips it too.
function usable(value: string | undefined): string {
  const trimmed = value?.trim() ?? "";
  return trimmed.startsWith("${") && trimmed.endsWith("}") ? "" : trimmed;
}

// Match the agentmemory client: a file that cannot be read counts as missing.
async function readOptional(path: string): Promise<string> {
  try {
    return await readFile(path, "utf8");
  } catch {
    return "";
  }
}

// The last matching line wins, as in the agentmemory client.
function envFileValue(content: string, name: string): string {
  let found = "";
  for (const line of content.split("\n")) {
    const trimmed = line.trim();
    const eq = trimmed.indexOf("=");
    if (eq === -1 || trimmed.startsWith("#")) continue;
    if (trimmed.slice(0, eq).replace(/^export\s+/, "").trim() !== name) continue;
    found = unquote(trimmed.slice(eq + 1).trim());
  }
  return found;
}

function unquote(value: string): string {
  const quote = value[0];
  if (quote === "\"" || quote === "'") {
    const close = value.indexOf(quote, 1);
    if (close !== -1) return value.slice(1, close);
  }
  const comment = value.indexOf(" #");
  return comment === -1 ? value : value.slice(0, comment).trim();
}

async function post(client: AgentmemoryClient, path: string, body: unknown): Promise<Reply> {
  let status: number;
  let text: string;
  try {
    const response = await fetch(`${client.origin}${path}`, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${client.secret}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(client.timeoutMs ?? defaultTimeoutMs),
    });
    status = response.status;
    text = await response.text();
  } catch (error) {
    throw requestError(client.origin, error);
  }
  try {
    return { status, body: JSON.parse(text) as unknown };
  } catch {
    return { status, body: undefined };
  }
}

// Build the message from known text only. A `fetch` error can repeat request data.
function requestError(origin: string, error: unknown): RelayError {
  if (error instanceof Error && error.name === "TimeoutError") {
    return gateError(`request to ${origin} timed out; ${mayHaveSucceeded}`);
  }
  const cause = error instanceof Error ? error.cause : undefined;
  if (cause instanceof Error) {
    if ("code" in cause && (cause.code === "ECONNREFUSED" || cause.code === "ENOTFOUND")) {
      return gateError(`cannot reach the agentmemory server at ${origin}`);
    }
    if (cause.message === "unexpected redirect") {
      return gateError(`${origin} answered with a redirect, which is refused`);
    }
  }
  return gateError(`lost the connection to ${origin}; ${mayHaveSucceeded}`);
}

function memoryId(client: AgentmemoryClient, reply: Reply): string {
  const ok = reply.status >= 200 && reply.status < 300;
  const success = successSchema.safeParse(reply.body);
  if (ok && success.success) return success.data.memory.id;

  const failure = failureSchema.safeParse(reply.body);
  const refused = failure.success && failure.data.success === false;
  const reason = failure.success ? detail(client.secret, failure.data.error) : "";
  if (ok && !refused) {
    return fail(`${client.origin} sent an unreadable response; ${mayHaveSucceeded}`);
  }
  const unsure = reply.status >= 500 && !refused ? `; ${mayHaveSucceeded}` : "";
  return fail(
    `${client.origin} refused the request with HTTP ${reply.status}${reason}${unsure}`,
  );
}

function fail(message: string): never {
  throw gateError(message);
}

// The server can echo the request, so drop the secret before the text is cut.
function detail(secret: string, text: string | undefined): string {
  if (text === undefined) return "";
  const clean = text.replace(/[\p{Cc}\p{Cf}]+/gu, " ").replaceAll(secret, "[redacted]").trim();
  return clean === "" ? "" : `: ${clean.slice(0, maxDetailLength)}`;
}
