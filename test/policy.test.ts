import { execFile } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { RelayError } from "../src/core/error.js";
import { parsePolicy, policyDocsPaths, policyPresets, readPolicy } from "../src/core/policy.js";
import { gitCommit, withTempGitRepo } from "./helper.js";

const execFileAsync = promisify(execFile);

async function base(cwd: string): Promise<string> {
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], { cwd });
  return stdout.trim();
}

test("readPolicy uses defaults when the base has no policy", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    expect(await readPolicy(dir, await base(dir))).toEqual({
      schema: 1,
      requireReviews: ["self", "cross"],
      smallChange: 20,
      strict: { scope: false, plan: false, reviewIntegrity: false },
    });
  });
});

test("readPolicy reads a valid policy from the base", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["cross"],
        smallChange: 5,
        testCommand: "npm test",
        strict: { scope: false, plan: false, reviewIntegrity: false },
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir);
    expect(await readPolicy(dir, await base(dir))).toEqual({
      schema: 1,
      requireReviews: ["cross"],
      smallChange: 5,
      testCommand: "npm test",
      strict: { scope: false, plan: false, reviewIntegrity: false },
    });
  });
});

test("readPolicy rejects invalid schema fields", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self", "self"],
        smallChange: -1,
      }),
    );
    await execFileAsync("git", ["add", ".agent-relay.json"], { cwd: dir });
    await gitCommit(dir);
    await expect(readPolicy(dir, await base(dir))).rejects.toMatchObject(
      {
        code: "validation",
        fieldPath: ".agent-relay.json:requireReviews",
      } satisfies Partial<RelayError>,
    );
  });
});

test("readPolicy ignores a policy that exists only in the working tree", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const commit = await base(dir);
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self"],
        smallChange: 0,
      }),
    );
    expect(await readPolicy(dir, commit)).toEqual({
      schema: 1,
      requireReviews: ["self", "cross"],
      smallChange: 20,
      strict: { scope: false, plan: false, reviewIntegrity: false },
    });
  });
});

test("parsePolicy rejects an unknown worktree key", () => {
  const text = JSON.stringify({
    schema: 1,
    requireReviews: ["self"],
    smallChange: 0,
    worktree: { enabled: false },
  });
  expect(() => parsePolicy(text)).toThrow(
    expect.objectContaining({ code: "validation", fieldPath: ".agent-relay.json" }),
  );
});

test("parsePolicy reports invalid JSON", () => {
  expect(() => parsePolicy("{")).toThrow(
    expect.objectContaining({
      code: "validation",
      message: "invalid JSON",
      fieldPath: ".agent-relay.json",
    }),
  );
});

test("parsePolicy defaults strict gate groups to false and accepts overrides", () => {
  const base = { schema: 1, requireReviews: ["self"], smallChange: 0 };
  expect(parsePolicy(JSON.stringify(base)).strict).toEqual({
    scope: false,
    plan: false,
    reviewIntegrity: false,
  });
  expect(parsePolicy(JSON.stringify({ ...base, strict: { scope: true } })).strict).toEqual({
    scope: true,
    plan: false,
    reviewIntegrity: false,
  });
});

test("parsePolicy accepts docs.paths and policyDocsPaths returns null when missing", () => {
  const base = { schema: 1, requireReviews: ["self"], smallChange: 0 };
  const withoutDocs = parsePolicy(JSON.stringify(base));
  expect(policyDocsPaths(withoutDocs)).toBeNull();

  const emptyDocs = parsePolicy(JSON.stringify({ ...base, docs: { paths: [] } }));
  expect(policyDocsPaths(emptyDocs)).toEqual([]);

  const withDocs = parsePolicy(JSON.stringify({ ...base, docs: { paths: ["docs", "specs"] } }));
  expect(policyDocsPaths(withDocs)).toEqual(["docs", "specs"]);
});

test("parsePolicy rejects invalid docs paths and extra keys under docs", () => {
  const base = { schema: 1, requireReviews: ["self"], smallChange: 0 };
  for (const invalidPath of ["/abs/docs", "../docs", "docs/../specs", ""]) {
    const text = JSON.stringify({ ...base, docs: { paths: [invalidPath] } });
    expect(() => parsePolicy(text)).toThrow(
      expect.objectContaining({ code: "validation", fieldPath: ".agent-relay.json:docs.paths[0]" }),
    );
  }
  const extraKey = JSON.stringify({ ...base, docs: { paths: ["docs"], extra: true } });
  expect(() => parsePolicy(extraKey)).toThrow(
    expect.objectContaining({ code: "validation", fieldPath: ".agent-relay.json:docs" }),
  );
});

test("policyPresets do not include docs", () => {
  for (const preset of Object.values(policyPresets)) {
    expect("docs" in preset).toBe(false);
  }
});
