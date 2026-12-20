import { expect, test } from "vitest";
import { gitCommit, runCli, runCliInProcess, withTempGitRepo } from "./helper.js";

async function both(args: string[], dir: string) {
  return [await runCli(args, dir), await runCliInProcess(args, dir)] as const;
}

test("runCliInProcess matches runCli on a success", async () => {
  await withTempGitRepo(async (dir) => {
    await gitCommit(dir);
    await runCliInProcess(["run", "new", "--slug", "same", "--title", "Same"], dir);
    const [spawned, inProcess] = await both(["status", "--json"], dir);
    expect(spawned.code).toBe(0);
    expect(inProcess).toEqual(spawned);
  });
});

test("runCliInProcess matches runCli on a usage error", async () => {
  await withTempGitRepo(async (dir) => {
    const [spawned, inProcess] = await both(["no-such-command"], dir);
    expect(spawned.code).toBe(1);
    expect(inProcess).toEqual(spawned);
  });
});

test("runCliInProcess matches runCli on a RelayError", async () => {
  await withTempGitRepo(async (dir) => {
    const [spawned, inProcess] = await both(["status", "no-such-run"], dir);
    expect(spawned.code).not.toBe(0);
    expect(inProcess).toEqual(spawned);
  });
});

test("runCliInProcess matches runCli on a --json error", async () => {
  await withTempGitRepo(async (dir) => {
    const [spawned, inProcess] = await both(["status", "no-such-run", "--json"], dir);
    expect(spawned.code).not.toBe(0);
    expect(JSON.parse(spawned.stderr)).toMatchObject({ schema: 1 });
    expect(inProcess).toEqual(spawned);
  });
});

test("runCliInProcess restores process state after a call", async () => {
  const cwd = process.cwd;
  const out = process.stdout.write;
  const err = process.stderr.write;
  const exit = process.exitCode;
  await withTempGitRepo(async (dir) => {
    const failed = await runCliInProcess(["doctor"], dir);
    expect(failed.code).not.toBe(0);
    expect(process.cwd).toBe(cwd);
    expect(process.stdout.write).toBe(out);
    expect(process.stderr.write).toBe(err);
    expect(process.exitCode).toBe(exit);
  });
});

test("runCliInProcess restores process state when main throws", async () => {
  const cwd = process.cwd;
  const out = process.stdout.write;
  const err = process.stderr.write;
  const exit = process.exitCode;
  // Spreading these args throws inside the helper's try block.
  const throwing = {
    [Symbol.iterator]() {
      throw new Error("boom");
    },
  } as unknown as string[];
  await expect(runCliInProcess(throwing, "/nonexistent-atry-dir")).rejects.toThrow("boom");
  expect(process.cwd).toBe(cwd);
  expect(process.stdout.write).toBe(out);
  expect(process.stderr.write).toBe(err);
  expect(process.exitCode).toBe(exit);
});
