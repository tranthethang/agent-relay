import { writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { type AddressInfo } from "node:net";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { type CliResult, runCliInProcess, withTempDir } from "./helper.js";
import { createdEvent, plannedState, runCache, runName, seedRelay, seedRun } from "./seed.js";

type Body = { content: string };
type Push = (args: string[]) => Promise<CliResult>;

afterEach(() => {
  vi.unstubAllEnvs();
});

// Every AGENTMEMORY_* value is set here, so no test reads the real `~/.agentmemory`.
async function withPush(
  fn: (push: Push, bodies: Body[], origin: string, runDir: string) => Promise<void>,
): Promise<void> {
  await withTempDir(async (home) => {
    const root = join(home, "demo");
    const relay = await seedRelay(root);
    const runDir = await seedRun(relay, runName, runCache(plannedState), [createdEvent]);
    const cli = async (args: string[]) => {
      const result = await runCliInProcess(["distill", ...args], root);
      expect(result.code, result.stderr).toBe(0);
      return result.stdout;
    };
    for (const slug of ["one", "two"]) {
      const created = await cli([
        ...["knowledge", "new", runDir, "--type", "gotcha", "--slug", slug],
        ...["--title", `Title ${slug}`, "--evidence", "events.jsonl", "--json"],
      ]);
      const { filePath } = JSON.parse(created) as { filePath: string };
      await writeFile(filePath, `# Title ${slug}\n\nBody.\n`);
    }
    await cli(["knowledge", "done", runDir]);

    const bodies: Body[] = [];
    const server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on("data", (chunk: Buffer) => chunks.push(chunk));
      request.on("end", () => {
        bodies.push(JSON.parse(Buffer.concat(chunks).toString()) as Body);
        const memory = { id: `mem_${bodies.length}` };
        response.writeHead(201).end(JSON.stringify({ success: true, memory }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("AGENTMEMORY_URL", origin);
    vi.stubEnv("AGENTMEMORY_SECRET", "test-secret");
    vi.stubEnv("AGENTMEMORY_CREDENTIAL_MODE", "explicit");
    vi.stubEnv("AGENTMEMORY_PROJECT_NAME", "");
    try {
      const push = (args: string[]) => runCliInProcess(["distill", "push", ...args], root);
      await fn(push, bodies, origin, runDir);
    } finally {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    }
  });
}

// Take a free port and close it, so nothing listens there.
async function closedOrigin(): Promise<string> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  return `http://127.0.0.1:${port}`;
}

test("distill push prints the server and one line per item, in the given order", async () => {
  await withPush(async (push, bodies, origin, runDir) => {
    const result = await push([runDir, "--item", "02", "--item", "01"]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toBe(
      `server: ${origin}\nproject: demo\n`
        + "created: gotcha_02_two.md mem_1\ncreated: gotcha_01_one.md mem_2\n",
    );
    expect(bodies.map((body) => body.content.split("\n")[0])).toEqual(["Title two", "Title one"]);
  });
});

test("distill push --json reports the server, the project, and each item", async () => {
  await withPush(async (push, bodies, origin, runDir) => {
    for (const status of ["created", "unchanged"]) {
      const result = await push(["--run", runDir, "--item", "01", "--json"]);
      expect(result.code, result.stderr).toBe(0);
      expect(JSON.parse(result.stdout)).toEqual({
        schema: 1,
        server: origin,
        project: "demo",
        items: [{ id: "01", file: "gotcha_01_one.md", status, memoryId: "mem_1" }],
      });
    }
    expect(bodies).toHaveLength(1);
  });
});

test("distill push maps each failure to its exit code", async () => {
  await withPush(async (push, bodies, _origin, runDir) => {
    const expectCode = async (args: string[], code: number, text: string) => {
      const result = await push(args);
      expect(result.code, result.stderr).toBe(code);
      expect(result.stderr).toContain(text);
      expect(result.stderr).not.toContain("test-secret");
      expect(result.stdout).toBe("");
    };
    await expectCode([runDir], 1, "--item");
    await expectCode([runDir, "--item", "09"], 3, "knowledge item 09 not found");
    vi.stubEnv("AGENTMEMORY_URL", await closedOrigin());
    await expectCode([runDir, "--item", "01"], 4, "item 01: cannot reach the agentmemory server");
    vi.stubEnv("AGENTMEMORY_SECRET", "");
    await expectCode([runDir, "--item", "01"], 2, "AGENTMEMORY_SECRET");
    vi.stubEnv("AGENTMEMORY_SECRET", "test-secret");
    const file = join(runDir, "90-distill", "knowledge", "gotcha_01_one.md");
    await writeFile(file, "# Title one\n\nEdited.\n");
    await expectCode([runDir, "--item", "01"], 2, "recorded sha256");
    expect(bodies).toHaveLength(0);
  });
});
