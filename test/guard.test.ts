import { mkdir, realpath, symlink, writeFile } from "node:fs/promises";
import { join, parse } from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { realExisting } from "../src/core/guard.js";
import { gitCommit, runCliInProcess, withTempDir, withTempGitRepo } from "./helper.js";
import { createRun, startImplement, writeTasks } from "./plan-helper.js";

vi.mock("node:fs/promises", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:fs/promises")>();
  return { ...real, realpath: vi.fn(real.realpath) };
});

afterEach(() => {
  vi.restoreAllMocks();
  // restoreAllMocks does not reset a vi.fn; mockReset puts back the real realpath.
  vi.mocked(realpath).mockReset();
});

test("guard allows an in-progress task path and refuses the rest", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "guard-path");
    await writeTasks(run, [
      { title: "Own", files: ["src/own.ts"] },
      { title: "Peer", files: ["src/peer.ts"] },
    ]);
    expect((await runCliInProcess(["plan", "done", run], dir)).code).toBe(0);
    await startImplement(dir, run);
    expect((await runCliInProcess(["claim", run, "T1", "--session", "alice"], dir)).code).toBe(0);
    expect((await runCliInProcess(["claim", run, "T2", "--session", "bob"], dir)).code).toBe(0);
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src/own.ts"), "export {};\n");

    const allowed = await runCliInProcess([
      "guard",
      run,
      "src/own.ts",
      "--session",
      "alice",
      "--json",
    ], dir);
    expect(allowed.code).toBe(0);
    expect(JSON.parse(allowed.stdout)).toMatchObject({ allowed: true, task: "T1" });

    const windows = await runCliInProcess(["guard", run, "src\\own.ts", "--session", "alice"], dir);
    expect(windows.code).toBe(0);
    expect(windows.stdout).toContain("allowed: yes");

    const wrong = await runCliInProcess(
      ["guard", run, "src/own.ts", "--session", "bob", "--json"],
      dir,
    );
    expect(wrong.code).toBe(4);
    expect(JSON.parse(wrong.stdout)).toMatchObject({ allowed: false, task: null });

    const refused = await runCliInProcess(["guard", run, "src/missing.ts", "--json"], dir);
    expect(refused.code).toBe(4);
    expect(JSON.parse(refused.stdout)).toMatchObject({ allowed: false, task: null });

    const outside = await runCliInProcess(["guard", run, "/tmp/outside.ts", "--json"], dir);
    expect(outside.code).toBe(4);
    expect(JSON.parse(outside.stdout)).toMatchObject({ allowed: false, task: null });

    const runFile = await runCliInProcess(["guard", run, join(run, "events.jsonl"), "--json"], dir);
    expect(runFile.code).toBe(0);
    expect(JSON.parse(runFile.stdout)).toMatchObject({ allowed: true, task: null });
  });
});

test("guard allows a symlinked repo path and a ..cache filename", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "guard-paths");
    await writeTasks(run, [
      { title: "Own", files: ["src/own.ts", "..cache"] },
    ]);
    expect((await runCliInProcess(["plan", "done", run], dir)).code).toBe(0);
    await startImplement(dir, run);
    expect((await runCliInProcess(["claim", run, "T1", "--session", "alice"], dir)).code).toBe(0);
    await mkdir(join(dir, "src"), { recursive: true });
    await writeFile(join(dir, "src/own.ts"), "export {};\n");
    await writeFile(join(dir, "..cache"), "cache\n");

    await withTempDir(async (other) => {
      const link = join(other, "repo-link");
      await symlink(dir, link, "dir");
      const linked = await runCliInProcess(
        ["guard", run, join(link, "src/own.ts"), "--session", "alice", "--json"],
        dir,
      );
      expect(linked.code, linked.stderr).toBe(0);
      expect(JSON.parse(linked.stdout)).toMatchObject({ allowed: true, task: "T1" });

      const dotted = await runCliInProcess(
        ["guard", run, "..cache", "--session", "alice", "--json"],
        dir,
      );
      expect(dotted.code, dotted.stderr).toBe(0);
      expect(JSON.parse(dotted.stdout)).toMatchObject({ allowed: true, task: "T1" });
    });
  });
});

test("realExisting stops when dirname(path) equals path", async () => {
  const root = parse(process.cwd()).root;
  const missing = join(root, "missing-drive-folder", "file.ts");
  const enoent = Object.assign(new Error("ENOENT"), { code: "ENOENT" });
  vi.mocked(realpath).mockRejectedValue(enoent);
  await expect(realExisting(missing)).resolves.toBe(missing);
});

test("guard refuses a path through a regular file instead of crashing", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    const run = await createRun(dir, "guard-enotdir");
    await writeTasks(run, [{ title: "Own", files: ["src/own.ts"] }]);
    expect((await runCliInProcess(["plan", "done", run], dir)).code).toBe(0);
    await startImplement(dir, run);
    expect((await runCliInProcess(["claim", run, "T1", "--session", "alice"], dir)).code).toBe(0);
    await writeFile(join(dir, "README.md"), "# readme\n");

    const through = await runCliInProcess(["guard", run, "README.md/x", "--json"], dir);
    expect(through.code, through.stderr).toBe(4);
    expect(JSON.parse(through.stdout)).toMatchObject({ allowed: false, task: null });
  });
});

test("realExisting rethrows an error other than ENOENT and ENOTDIR", async () => {
  const eacces = Object.assign(new Error("EACCES"), { code: "EACCES" });
  vi.mocked(realpath).mockRejectedValue(eacces);
  await expect(realExisting(join(process.cwd(), "blocked"))).rejects.toBe(eacces);
});
