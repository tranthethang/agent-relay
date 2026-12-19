import { type Command } from "commander";
import {
  claimTask,
  claimText,
  listTasks,
  listText,
  releaseTask,
  releaseText,
  stealTask,
} from "../core/claim.js";
import { RelayError } from "../core/error.js";
import { guardExit, guardPath, guardText } from "../core/guard.js";
import { commandJson, takeRun } from "./distill.js";
import { writeResult } from "./output.js";

export function registerClaim(program: Command): void {
  program
    .command("claim")
    .description("Claim a task. With worktree.enabled, add one worktree and branch")
    .argument("<run>", "run id, slug, name, or path")
    .argument("<task>", "task id")
    .requiredOption("--session <tag>", "session tag")
    .action(async (run: string, task: string, opts: { session: string }, command: Command) => {
      const runDir = await takeRun(command, run);
      writeResult(await claimTask(runDir, task, opts.session), commandJson(command), claimText);
    });

  program
    .command("release")
    .description("Release a claimed task and remove a clean task worktree")
    .argument("<run>", "run id, slug, name, or path")
    .argument("<task>", "task id")
    .requiredOption("--session <tag>", "session tag")
    .option("--force", "release a lock this session does not own")
    .option("--reason <text>", "why the forced release happens")
    .action(async (
      run: string,
      task: string,
      opts: { session: string; force?: boolean; reason?: string },
      command: Command,
    ) => {
      const runDir = await takeRun(command, run);
      writeResult(
        await releaseTask(runDir, task, opts.session, opts.force === true, opts.reason),
        commandJson(command),
        releaseText,
      );
    });

  program
    .command("steal")
    .description("Take a stale task lock")
    .argument("<run>", "run id, slug, name, or path")
    .argument("<task>", "task id")
    .requiredOption("--session <tag>", "session tag")
    .requiredOption("--ttl <minutes>", "lock age in minutes, at least 15")
    .requiredOption("--reason <text>", "why the lock owner is gone")
    .action(async (
      run: string,
      task: string,
      opts: { session: string; ttl: string; reason: string },
      command: Command,
    ) => {
      const runDir = await takeRun(command, run);
      writeResult(
        await stealTask(runDir, task, opts.session, parseTtl(opts.ttl), opts.reason),
        commandJson(command),
        claimText,
      );
    });

  program
    .command("guard")
    .description("Check one path against in-progress task files")
    .argument("<run>", "run id, slug, name, or path")
    .argument("<path>", "repo path to check")
    .option("--session <tag>", "session that must hold the task")
    .action(async (
      run: string,
      filePath: string,
      opts: { session?: string },
      command: Command,
    ) => {
      const runDir = await takeRun(command, run);
      const result = await guardPath(runDir, filePath, opts.session);
      writeResult(result, commandJson(command), guardText);
      process.exitCode = guardExit(result);
    });

  program
    .command("list")
    .description("List tasks with status, owner, and blocked deps")
    .argument("<run>", "run id, slug, name, or path")
    .action(async (run: string, _opts: unknown, command: Command) => {
      const runDir = await takeRun(command, run);
      writeResult(await listTasks(runDir), commandJson(command), listText);
    });
}

function parseTtl(value: string): number {
  const ttl = Number(value);
  if (!Number.isFinite(ttl)) {
    throw new RelayError("usage", "ttl must be a non-negative number", "ttl");
  }
  return ttl;
}
