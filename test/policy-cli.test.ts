import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, test } from "vitest";
import { initPolicy, policyPresets } from "../src/core/policy.js";
import { runCliInProcess, withTempGitRepo } from "./helper.js";

const execFileAsync = promisify(execFile);

test("policy init writes the template at the git root", async () => {
  await withTempGitRepo(async (dir) => {
    const result = await runCliInProcess(["policy", "init"], dir);
    expect(result.code).toBe(0);
    const text = await readFile(join(dir, ".agent-relay.json"), "utf8");
    expect(JSON.parse(text)).toEqual(policyPresets.standard);
    expect(policyPresets.standard.strict).toEqual({
      scope: false,
      plan: false,
      reviewIntegrity: false,
    });
    expect(text.endsWith("}\n")).toBe(true);
    expect(result.stdout).toContain("commit the file to apply it");
  });
});

test("policy init refuses when the file exists and keeps it", async () => {
  await withTempGitRepo(async (dir) => {
    expect((await runCliInProcess(["policy", "init"], dir)).code).toBe(0);
    const path = join(dir, ".agent-relay.json");
    await writeFile(path, "{\"keep\":true}\n");
    const result = await runCliInProcess(["policy", "init"], dir);
    expect(result.code).toBe(4);
    expect(await readFile(path, "utf8")).toBe("{\"keep\":true}\n");
  });
});

test("policy init from a subdirectory writes at the git root", async () => {
  await withTempGitRepo(async (dir) => {
    const sub = join(dir, "a", "b");
    await mkdir(sub, { recursive: true });
    expect((await runCliInProcess(["policy", "init"], sub)).code).toBe(0);
    expect(JSON.parse(await readFile(join(dir, ".agent-relay.json"), "utf8"))).toEqual(
      policyPresets.standard,
    );
  });
});

test("policy check passes on the file that init writes", async () => {
  await withTempGitRepo(async (dir) => {
    await runCliInProcess(["policy", "init"], dir);
    const result = await runCliInProcess(["policy", "check"], dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toMatch(/^ok: .*\.agent-relay\.json\n$/);
  });
});

test("policy check reports not_found when the file is missing", async () => {
  await withTempGitRepo(async (dir) => {
    const result = await runCliInProcess(["policy", "check"], dir);
    expect(result.code).toBe(3);
  });
});

test("policy check reports the field path of a wrong type", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self"],
        smallChange: "zero",
      }),
    );
    const result = await runCliInProcess(["policy", "check", "--json"], dir);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: "validation", path: ".agent-relay.json:smallChange" },
    });
  });
});

test("policy init does not stage the file", async () => {
  await withTempGitRepo(async (dir) => {
    await runCliInProcess(["policy", "init"], dir);
    const { stdout } = await execFileAsync("git", ["status", "--porcelain"], { cwd: dir });
    expect(stdout).toBe("?? .agent-relay.json\n");
  });
});

test("policy check rejects a legacy worktree section", async () => {
  await withTempGitRepo(async (dir) => {
    await writeFile(
      join(dir, ".agent-relay.json"),
      JSON.stringify({
        schema: 1,
        requireReviews: ["self"],
        smallChange: 0,
        worktree: { enabled: true },
      }),
    );
    const result = await runCliInProcess(["policy", "check", "--json"], dir);
    expect(result.code).toBe(2);
    expect(JSON.parse(result.stderr)).toMatchObject({
      error: { code: "validation", path: ".agent-relay.json" },
    });
  });
});

test("policy init writes each preset and each one passes policy check", async () => {
  for (const preset of ["lenient", "standard", "strict"] as const) {
    await withTempGitRepo(async (dir) => {
      const result = await runCliInProcess(["policy", "init", "--preset", preset, "--json"], dir);
      expect(result.code).toBe(0);
      expect(JSON.parse(result.stdout)).toMatchObject({ schema: 1, preset });
      const written = JSON.parse(await readFile(join(dir, ".agent-relay.json"), "utf8")) as unknown;
      expect(written).toEqual(policyPresets[preset]);
      expect((await runCliInProcess(["policy", "check"], dir)).code).toBe(0);
    });
  }
  expect(policyPresets.lenient).toMatchObject({ requireReviews: ["self"], smallChange: 100 });
  expect(policyPresets.strict.strict).toEqual({ scope: true, plan: true, reviewIntegrity: true });
});

test("policy init names the default preset and refuses an unknown one", async () => {
  await withTempGitRepo(async (dir) => {
    const unknown = await runCliInProcess(["policy", "init", "--preset", "loose"], dir);
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toContain("preset: preset must be lenient, standard, or strict");
    await expect(initPolicy(dir, "toString")).rejects.toThrow("preset must be");
    const result = await runCliInProcess(["policy", "init"], dir);
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("preset: standard");
  });
});
