import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "vitest";
import { runCliInProcess, withTempGitRepo } from "./helper.js";

test("docs detect reports empty candidates and unconfigured when policy is missing", async () => {
  await withTempGitRepo(async (dir) => {
    const result = await runCliInProcess(["docs", "detect", "--json"], dir);
    expect(result.code, result.stderr).toBe(0);
    expect(JSON.parse(result.stdout)).toEqual({
      schema: 1,
      candidates: [],
      configured: false,
      paths: null,
    });

    const text = await runCliInProcess(["docs", "detect"], dir);
    expect(text.code, text.stderr).toBe(0);
    expect(text.stdout).toContain("configured: false");
    expect(text.stdout).toContain("paths: (not configured)");
    expect(text.stdout).toContain("candidates: (none)");
  });
});

test("docs detect lists root doc folders and files and reads configured paths", async () => {
  await withTempGitRepo(async (dir) => {
    await mkdir(join(dir, "docs"));
    await mkdir(join(dir, "specs"));
    await writeFile(join(dir, "documents"), "not a directory\n");
    await writeFile(join(dir, "README.md"), "# Readme\n");
    await writeFile(join(dir, "CONTRIBUTING.md"), "# Contributing\n");
    expect((await runCliInProcess(["policy", "init"], dir)).code).toBe(0);

    const before = await runCliInProcess(["docs", "detect", "--json"], dir);
    expect(before.code, before.stderr).toBe(0);
    expect(JSON.parse(before.stdout)).toEqual({
      schema: 1,
      candidates: ["docs", "specs", "README.md", "CONTRIBUTING.md"],
      configured: false,
      paths: null,
    });

    const init = await runCliInProcess(["docs", "init", "--paths", "docs,specs"], dir);
    expect(init.code, init.stderr).toBe(0);
    expect(init.stdout).toContain("commit the file to apply it");

    const after = await runCliInProcess(["docs", "detect", "--json"], dir);
    expect(after.code, after.stderr).toBe(0);
    expect(JSON.parse(after.stdout)).toEqual({
      schema: 1,
      candidates: ["docs", "specs", "README.md", "CONTRIBUTING.md"],
      configured: true,
      paths: ["docs", "specs"],
    });

    const afterText = await runCliInProcess(["docs", "detect"], dir);
    expect(afterText.code, afterText.stderr).toBe(0);
    expect(afterText.stdout).toContain("configured: true");
    expect(afterText.stdout).toContain("paths: docs, specs");
    expect(afterText.stdout).toContain("candidates: docs, specs, README.md, CONTRIBUTING.md");
  });
});

test("docs init keeps other keys, passes policy check, and supports empty paths", async () => {
  await withTempGitRepo(async (dir) => {
    const policyPath = join(dir, ".agent-relay.json");
    await writeFile(
      policyPath,
      JSON.stringify({
        schema: 1,
        requireReviews: ["cross"],
        smallChange: 10,
        testCommand: "npm test",
      }),
    );

    const init = await runCliInProcess(["docs", "init", "--paths", "docs,specs", "--json"], dir);
    expect(init.code, init.stderr).toBe(0);
    expect(JSON.parse(init.stdout)).toEqual({
      schema: 1,
      path: policyPath,
      paths: ["docs", "specs"],
    });

    const saved = JSON.parse(await readFile(policyPath, "utf8")) as Record<string, unknown>;
    expect(saved).toEqual({
      schema: 1,
      requireReviews: ["cross"],
      smallChange: 10,
      testCommand: "npm test",
      docs: { paths: ["docs", "specs"] },
    });

    const check = await runCliInProcess(["policy", "check"], dir);
    expect(check.code, check.stderr).toBe(0);

    const empty = await runCliInProcess(["docs", "init", "--paths", ""], dir);
    expect(empty.code, empty.stderr).toBe(0);
    expect(empty.stdout).toContain("docs.paths: (none)");

    const detect = await runCliInProcess(["docs", "detect"], dir);
    expect(detect.code, detect.stderr).toBe(0);
    expect(detect.stdout).toContain("configured: true");
    expect(detect.stdout).toContain("paths: (none)");
  });
});

test("docs init fails with not_found when policy file is missing and never creates it", async () => {
  await withTempGitRepo(async (dir) => {
    const result = await runCliInProcess(["docs", "init", "--paths", "docs", "--json"], dir);
    expect(result.code).toBe(3);
    const body = JSON.parse(result.stderr) as { error: { code: string; path: string } };
    expect(body.error.code).toBe("not_found");
    expect(body.error.path).toBe(".agent-relay.json");
    await expect(stat(join(dir, ".agent-relay.json"))).rejects.toMatchObject({ code: "ENOENT" });
  });
});

test("docs init rejects invalid paths with validation error and field path", async () => {
  await withTempGitRepo(async (dir) => {
    expect((await runCliInProcess(["policy", "init"], dir)).code).toBe(0);
    for (const invalid of ["/abs/docs", "../docs", "docs/../specs"]) {
      const result = await runCliInProcess(["docs", "init", "--paths", invalid, "--json"], dir);
      expect(result.code).toBe(2);
      const body = JSON.parse(result.stderr) as { error: { code: string; path: string } };
      expect(body.error.code).toBe("validation");
      expect(body.error.path).toBe(".agent-relay.json:docs.paths[0]");
    }
  });
});

test("docs commands propagate non-ENOENT and invalid policy errors", async () => {
  await withTempGitRepo(async (dir) => {
    await mkdir(join(dir, "README.md"));
    await writeFile(join(dir, ".agent-relay.json"), "{");
    const badPolicy = await runCliInProcess(["docs", "detect", "--json"], dir);
    expect(badPolicy.code).toBe(2);
    const body = JSON.parse(badPolicy.stderr) as { error: { code: string; path: string } };
    expect(body.error.code).toBe("validation");
    expect(body.error.path).toBe(".agent-relay.json");
  });

  await withTempGitRepo(async (dir) => {
    await mkdir(join(dir, ".agent-relay.json"));
    const dirPolicy = await runCliInProcess(["docs", "init", "--paths", "docs"], dir);
    expect(dirPolicy.code).not.toBe(0);
  });
});
