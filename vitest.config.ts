import { devNull } from "node:os";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Most CLI tests run in process; subprocess tests and the 10 s run-lock timeout test need headroom.
    testTimeout: 20_000,
    // Half the cores: fastest in benchmarks and fewer subprocess timeouts.
    maxWorkers: "50%",
    // Isolate tests from host system/global git config (for example, global gitignore rules).
    env: {
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_CONFIG_GLOBAL: devNull,
    },
    coverage: {
      provider: "v8",
      autoAttachSubprocess: true,
      excludeAfterRemap: true,
      reporter: ["json"],
      reportsDirectory: "coverage",
      // dist/atry.js stays in the raw report so the coverage script can apply its source map.
      include: [
        "src/**/*.ts",
        "scripts/maint/**/*.ts",
        "tsup.config.ts",
        "vitest.config.ts",
        "dist/atry.js",
      ],
      exclude: [
        "test/**",
        "**/*.test.ts",
        "node_modules/**",
        "coverage/**",
      ],
    },
  },
});
