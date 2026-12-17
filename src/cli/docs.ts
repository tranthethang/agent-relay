import { type Command } from "commander";
import { detectDocs, detectDocsText, initDocs, initDocsText } from "../core/docs.js";
import { writeResult } from "./output.js";

export function registerDocs(program: Command): void {
  const docs = program
    .command("docs")
    .description("Detect or configure docs paths in .agent-relay.json");

  docs
    .command("detect")
    .description("List candidate docs paths and current docs config")
    .action(async (_opts: unknown, command: Command) => {
      writeResult(
        await detectDocs(process.cwd()),
        commandJson(command),
        detectDocsText,
      );
    });

  docs
    .command("init")
    .description("Write docs.paths into .agent-relay.json at the git root")
    .requiredOption("--paths <paths>", "comma-separated repo-relative docs paths")
    .action(async (opts: { paths: string }, command: Command) => {
      writeResult(
        await initDocs(process.cwd(), opts.paths),
        commandJson(command),
        initDocsText,
      );
    });
}

function commandJson(command: Command): boolean {
  return command.optsWithGlobals().json === true;
}
