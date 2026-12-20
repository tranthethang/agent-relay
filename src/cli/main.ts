import { Command } from "commander";
import { schemaVersion } from "../core/vocab.js";
import { packageVersion, versionText } from "../version.js";
import { registerCommands } from "./commands.js";
import { reportFailure } from "./fail.js";
import { writeResult } from "./output.js";

// Builds the program, runs argv, and returns the exit code.
// argv is a full process argv: node, script, then arguments.
export async function main(argv: string[]): Promise<number> {
  const json = argv.includes("--json");
  const program = new Command();
  program.name("atry");
  program.exitOverride();
  program.configureOutput({
    outputError() {
      // reportFailure prints commander errors.
    },
    writeErr(text) {
      // Help for a missing subcommand goes to stderr. Under --json it is dropped.
      if (!json) process.stderr.write(text);
    },
  });
  program.option("--json", "print JSON");
  program.option("--run <run>", "run id, slug, name, or path");

  program
    .command("version")
    .description("Print the version")
    .action((_opts, command: Command) => {
      const version = packageVersion();
      const json = command.optsWithGlobals().json === true;
      writeResult({ schema: schemaVersion, version }, json, (row) => versionText(row.version));
    });

  registerCommands(program);

  try {
    await program.parseAsync(argv);
  } catch (error) {
    return reportFailure(error, json);
  }
  return Number(process.exitCode ?? 0);
}
