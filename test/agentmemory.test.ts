import { mkdir, writeFile } from "node:fs/promises";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, test } from "vitest";
import {
  type AgentmemoryClient,
  evolve,
  remember,
  resolveSecret,
  resolveServer,
} from "../src/core/agentmemory.js";
import { RelayError } from "../src/core/error.js";
import { withTempDir } from "./helper.js";

const secret = "test-secret-0123456789";
const mayHaveSucceeded = "the write may have succeeded";
const memory = { content: "Title\n", type: "bug", files: ["a.ts"], concepts: ["x"], project: "p" };
const change = { memoryId: "mem_1", newContent: "New\n" };
const loopback = { origin: "http://localhost:3111", loopback: true };

type Seen = { method?: string; url?: string; headers: IncomingHttpHeaders; body: string };

async function withServer(
  reply: (response: ServerResponse, seen: Seen) => void,
  fn: (client: AgentmemoryClient, requests: Seen[]) => Promise<void>,
): Promise<void> {
  const requests: Seen[] = [];
  const server = createServer((request, response) => {
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk: string) => {
      body += chunk;
    });
    request.on("end", () => {
      const seen = { method: request.method, url: request.url, headers: request.headers, body };
      requests.push(seen);
      reply(response, seen);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  try {
    await fn({ origin, secret }, requests);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

function json(status: number, body: unknown) {
  return (response: ServerResponse) => {
    response.writeHead(status, { "content-type": "application/json" });
    response.end(JSON.stringify(body));
  };
}

async function failure(promise: Promise<unknown>): Promise<RelayError> {
  const error = await promise.then(() => undefined, (reason: unknown) => reason);
  expect(error).toBeInstanceOf(RelayError);
  const relay = error as RelayError;
  expect(`${relay.message} ${relay.fieldPath} ${relay.stack}`).not.toContain(secret);
  return relay;
}

function urlFailure(url: string): RelayError {
  try {
    resolveServer({ AGENTMEMORY_URL: url });
  } catch (error) {
    expect(error).toBeInstanceOf(RelayError);
    return error as RelayError;
  }
  throw new Error(`accepted ${url}`);
}

test("resolveServer accepts https and loopback http, and returns the origin", () => {
  expect(resolveServer({})).toEqual(loopback);
  expect(resolveServer({ AGENTMEMORY_URL: "  " })).toEqual(loopback);
  for (const url of ["http://127.0.0.1:3111", "http://127.8.9.1", "http://[::1]:3111"]) {
    expect(resolveServer({ AGENTMEMORY_URL: `${url}/` })).toEqual({ origin: url, loopback: true });
  }
  expect(resolveServer({ AGENTMEMORY_URL: "https://memory.example" })).toEqual({
    origin: "https://memory.example",
    loopback: false,
  });
});

test("resolveServer refuses an unsafe URL and does not repeat it", () => {
  const cases: Array<[string, string]> = [
    ["not a url", "not a valid URL"],
    ["ftp://localhost", "http or https"],
    ["http://memory.example:3111", "must use https"],
    ["http://127.0.0.1.memory.example", "must use https"],
    ["http://localhost.memory.example", "must use https"],
    ["https://user:hunter2@memory.example", "user name or password"],
    ["http://user@localhost:3111", "user name or password"],
    ["https://memory.example/prefix", "path, query, or fragment"],
    ["https://memory.example/?token=hunter2", "path, query, or fragment"],
  ];
  for (const [url, message] of cases) {
    const error = urlFailure(url);
    expect(error.code).toBe("validation");
    expect(error.message).toContain(message);
    expect(error.message).not.toContain("hunter2");
  }
});

test("resolveSecret uses the environment, then .env, then the secret file", async () => {
  await withTempDir(async (home) => {
    const missing = await failure(resolveSecret({}, home, loopback));
    expect(missing.code).toBe("validation");
    expect(missing.fieldPath).toBe("AGENTMEMORY_SECRET");

    const dir = join(home, ".agentmemory");
    await mkdir(dir);
    await writeFile(join(dir, "secret"), "from-file\n");
    expect(await resolveSecret({}, home, loopback)).toBe("from-file");

    await writeFile(join(dir, ".env"), "OTHER=1\n");
    expect(await resolveSecret({}, home, loopback)).toBe("from-file");

    await writeFile(join(dir, ".env"), "AGENTMEMORY_SECRET=from-env-file\n");
    expect(await resolveSecret({}, home, loopback)).toBe("from-env-file");
    expect(await resolveSecret({ AGENTMEMORY_SECRET: " from-env " }, home, loopback)).toBe(
      "from-env",
    );
    expect(await resolveSecret({ AGENTMEMORY_SECRET: "${UNSET}" }, home, loopback)).toBe(
      "from-env-file",
    );
  });
});

test("resolveSecret parses the .env line forms", async () => {
  await withTempDir(async (home) => {
    await mkdir(join(home, ".agentmemory"));
    const cases: Array<[string, string]> = [
      ["export AGENTMEMORY_SECRET=abc", "abc"],
      ["AGENTMEMORY_SECRET=\"a#bc\" # note", "a#bc"],
      ["  AGENTMEMORY_SECRET = 'abc'\r", "abc"],
      ["AGENTMEMORY_SECRET=abc # note", "abc"],
      ["AGENTMEMORY_SECRET=\"abc", "\"abc"],
      ["AGENTMEMORY_SECRET=old\nno equals\n# AGENTMEMORY_SECRET=x\nAGENTMEMORY_SECRET=new", "new"],
    ];
    for (const [text, expected] of cases) {
      await writeFile(join(home, ".agentmemory", ".env"), `${text}\n`);
      expect(await resolveSecret({}, home, loopback), text).toBe(expected);
    }
  });
});

test("resolveSecret skips both files in explicit mode and for a remote server", async () => {
  await withTempDir(async (home) => {
    const dir = join(home, ".agentmemory");
    await mkdir(dir);
    await writeFile(join(dir, ".env"), `AGENTMEMORY_SECRET=${secret}\n`);
    await writeFile(join(dir, "secret"), secret);
    const explicit = { AGENTMEMORY_CREDENTIAL_MODE: "explicit" };
    expect((await failure(resolveSecret(explicit, home, loopback))).code).toBe("validation");
    expect(await resolveSecret({ ...explicit, AGENTMEMORY_SECRET: "abc" }, home, loopback)).toBe(
      "abc",
    );

    const remote = resolveServer({ AGENTMEMORY_URL: "https://memory.example" });
    expect((await failure(resolveSecret({}, home, remote))).code).toBe("validation");
    expect(await resolveSecret({ AGENTMEMORY_SECRET: "abc" }, home, remote)).toBe("abc");
  });
});

test("resolveSecret refuses a value that is not a valid header token", async () => {
  await withTempDir(async (home) => {
    const env = { AGENTMEMORY_SECRET: `${secret}\nX-Other: 1` };
    const error = await failure(resolveSecret(env, home, loopback));
    expect(error.code).toBe("validation");
    expect(error.message).toContain("printable ASCII");
  });
});

test("remember sends the exact request and returns the memory id", async () => {
  await withServer(
    json(201, { success: true, memory: { id: "mem_1", version: 1 } }),
    async (client, requests) => {
      expect(await remember(client, memory)).toBe("mem_1");
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ method: "POST", url: "/agentmemory/remember" });
      expect(requests[0]!.headers.authorization).toBe(`Bearer ${secret}`);
      expect(requests[0]!.headers["content-type"]).toBe("application/json");
      expect(JSON.parse(requests[0]!.body)).toEqual(memory);
    },
  );
});

test("evolve sends the exact request and returns the new memory id", async () => {
  await withServer(
    json(200, { success: true, memory: { id: "mem_2" }, previousId: "mem_1" }),
    async (client, requests) => {
      expect(await evolve(client, change)).toEqual({ status: "evolved", memoryId: "mem_2" });
      expect(requests).toHaveLength(1);
      expect(requests[0]).toMatchObject({ method: "POST", url: "/agentmemory/evolve" });
      expect(requests[0]!.headers.authorization).toBe(`Bearer ${secret}`);
      expect(requests[0]!.headers["content-type"]).toBe("application/json");
      expect(JSON.parse(requests[0]!.body)).toEqual(change);
    },
  );
});

test("evolve returns unchanged, not_found, and not_latest as results", async () => {
  const cases = [[400, "unchanged"], [404, "not_found"], [409, "not_latest"]] as const;
  for (const [status, code] of cases) {
    await withServer(json(status, { success: false, error: "no", code }), async (client) => {
      expect(await evolve(client, change)).toEqual({ status: code });
    });
  }
});

test("evolve refuses a 404 that does not come from the memory lookup", async () => {
  await withServer(json(404, { error: "no route" }), async (client) => {
    const error = await failure(evolve(client, change));
    expect(error.code).toBe("gate");
    expect(error.message).toContain("HTTP 404: no route");
  });
});

test("a refused request is a gate error without the secret", async () => {
  await withServer(
    (response, seen) =>
      json(401, { error: `unauthorized\n${seen.headers.authorization} ${"x".repeat(400)}` })(
        response,
      ),
    async (client, requests) => {
      const error = await failure(remember(client, memory));
      expect(error.code).toBe("gate");
      expect(error.message).toContain("HTTP 401: unauthorized Bearer [redacted]");
      expect(error.message).not.toContain(mayHaveSucceeded);
      expect(error.message.length).toBeLessThan(300);
      expect(requests).toHaveLength(1);
    },
  );
  await withServer(json(400, { error: "\n" }), async (client) => {
    expect((await failure(remember(client, memory))).message).toMatch(/HTTP 400$/);
  });
});

test("remember refuses HTTP 201 with success false", async () => {
  await withServer(json(201, { success: false, error: "content is required" }), async (client) => {
    const error = await failure(remember(client, memory));
    expect(error.code).toBe("gate");
    expect(error.message).toContain("HTTP 201: content is required");
    expect(error.message).not.toContain(mayHaveSucceeded);
  });
});

test("an unreadable response says that the write may have succeeded", async () => {
  const replies = [
    (response: ServerResponse) => response.end(`{"echo":"${secret}`),
    json(201, { success: true, memory: { id: " " } }),
    json(201, { success: true }),
    json(200, null),
    json(500, { error: "embedding failed" }),
    (response: ServerResponse) => response.destroy(),
  ];
  for (const reply of replies) {
    await withServer(reply, async (client, requests) => {
      const error = await failure(remember(client, memory));
      expect(error.code).toBe("gate");
      expect(error.message).toContain(mayHaveSucceeded);
      expect(requests).toHaveLength(1);
    });
  }
});

test("a redirect is refused and not followed", async () => {
  await withServer(
    (response) => {
      response.writeHead(307, { location: "/elsewhere" });
      response.end();
    },
    async (client, requests) => {
      const error = await failure(remember(client, memory));
      expect(error.code).toBe("gate");
      expect(error.message).toContain("redirect");
      expect(requests).toHaveLength(1);
    },
  );
});

test("a timeout says that the write may have succeeded and does not retry", async () => {
  await withServer(() => undefined, async (client, requests) => {
    const error = await failure(remember({ ...client, timeoutMs: 200 }, memory));
    expect(error.code).toBe("gate");
    expect(error.message).toContain("timed out");
    expect(error.message).toContain(mayHaveSucceeded);
    expect(requests).toHaveLength(1);
  });
});

test("a refused connection says that the server is unreachable", async () => {
  let closed: AgentmemoryClient | undefined;
  await withServer(json(200, {}), async (client) => {
    closed = client;
  });
  const error = await failure(remember(closed!, memory));
  expect(error.code).toBe("gate");
  expect(error.message).toContain("cannot reach the agentmemory server");
  expect(error.message).not.toContain(mayHaveSucceeded);
});
