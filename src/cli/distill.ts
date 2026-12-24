import { type Command } from "commander";
import { homedir } from "node:os";
import {
  distillKnowledgeDone,
  distillKnowledgeDoneText,
  distillKnowledgeNew,
  distillKnowledgeNewText,
  distillSource,
  distillSourceText,
} from "../core/distill-knowledge.js";
import { distillPush, distillPushText } from "../core/distill-push.js";
import { distillRun, distillText, distillVerifyText, verifyDistill } from "../core/distill.js";
import { RelayError } from "../core/error.js";
import { oneToken, selectRun } from "../core/select.js";
import { writeResult } from "./output.js";

function collectOption(value: string, previous: string[] | undefined): string[] {
  return [...(previous ?? []), value];
}

export function registerDistill(program: Command): void {
  const distill = program
    .command("distill")
    .description("Write or verify a sha256 manifest of the run files");
  distill
    .command("verify")
    .description("Recompute each hash and report a missing or different file")
    .argument("[run]", "run id, slug, name, or path")
    .action(async (run: string | undefined, _opts: unknown, command: Command) => {
      const result = await verifyDistill(await takeRun(command, run));
      writeResult(result, commandJson(command), distillVerifyText);
      if (!result.ok) process.exitCode = 1;
    });
  distill
    .command("source")
    .description("Collect run plan, implement, review, and decision metadata")
    .argument("[run]", "run id, slug, name, or path")
    .action(async (run: string | undefined, _opts: unknown, command: Command) => {
      const result = await distillSource(await takeRun(command, run));
      writeResult(result, commandJson(command), distillSourceText);
    });
  distill
    .command("push")
    .description("Push selected knowledge items to an agentmemory server over HTTP")
    .argument("[run]", "run id, slug, name, or path")
    // No default value: commander then refuses a call without --item.
    .requiredOption("--item <id>", "knowledge item id, such as 01 (repeatable)", collectOption)
    .action(async (run: string | undefined, opts: { item: string[] }, command: Command) => {
      const runDir = await takeRun(command, run);
      const result = await distillPush(runDir, opts.item, process.env, homedir());
      writeResult(result, commandJson(command), distillPushText);
    });
  const knowledge = distill
    .command("knowledge")
    .description("Manage extracted run knowledge under 90-distill/knowledge/");
  knowledge
    .command("new")
    .description("Scaffold a knowledge item and update 90-distill/knowledge/index.json")
    .argument("[run]", "run id, slug, name, or path")
    .requiredOption("--type <type>", "knowledge type: decision, lesson, or gotcha")
    .requiredOption("--slug <slug>", "kebab-case slug (a-z, 0-9, -)")
    .requiredOption("--title <title>", "short title for the knowledge item")
    .option(
      "--evidence <ref>",
      "supporting run artifact or event ref (repeatable)",
      collectOption,
      [],
    )
    .option("--scope <path>", "repo-relative file path in scope (repeatable)", collectOption, [])
    .option("--tag <tag>", "lowercase kebab-case domain tag (repeatable)", collectOption, [])
    .option(
      "--supersedes <ref>",
      "superseded knowledge item <runId>/<type>_<id>_<slug> (repeatable)",
      collectOption,
      [],
    )
    .action(
      async (
        run: string | undefined,
        opts: {
          type: string;
          slug: string;
          title: string;
          evidence: string[];
          scope: string[];
          tag: string[];
          supersedes: string[];
        },
        command: Command,
      ) => {
        const result = await distillKnowledgeNew(await takeRun(command, run), {
          type: opts.type,
          slug: opts.slug,
          title: opts.title,
          evidence: opts.evidence,
          ...(opts.scope.length > 0 ? { scope: opts.scope } : {}),
          ...(opts.tag.length > 0 ? { tags: opts.tag } : {}),
          ...(opts.supersedes.length > 0 ? { supersedes: opts.supersedes } : {}),
        });
        writeResult(result, commandJson(command), distillKnowledgeNewText);
      },
    );
  knowledge
    .command("done")
    .description("Validate 90-distill/knowledge/index.json and record sha256 hashes")
    .argument("[run]", "run id, slug, name, or path")
    .action(async (run: string | undefined, _opts: unknown, command: Command) => {
      const result = await distillKnowledgeDone(await takeRun(command, run));
      writeResult(result, commandJson(command), distillKnowledgeDoneText);
    });
  distill
    .argument("[run]", "run id, slug, name, or path")
    .option("--include-test-logs", "include *.test.log files in the manifest")
    .action(
      async (run: string | undefined, opts: { includeTestLogs?: boolean }, command: Command) => {
        const runDir = await takeRun(command, run);
        writeResult(
          await distillRun(runDir, { includeTestLogs: opts.includeTestLogs === true }),
          commandJson(command),
          distillText,
        );
      },
    );
}

export async function takeRun(command: Command, positional: string | undefined): Promise<string> {
  const token = oneToken(positional, flagRun(command));
  if (token === undefined) throw new RelayError("usage", "run is required", "run");
  return selectRun(process.cwd(), token);
}

export function commandJson(command: Command): boolean {
  return command.optsWithGlobals().json === true;
}

export function flagRun(command: Command): string | undefined {
  const run = command.optsWithGlobals().run;
  return typeof run === "string" ? run : undefined;
}
