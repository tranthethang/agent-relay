import { expect, test, vi } from "vitest";
import { z } from "zod";
import { reportFailure } from "../src/cli/fail.js";
import {
  errorJson,
  errorText,
  exitCodes,
  formatIssuePath,
  fromZod,
  RelayError,
} from "../src/core/error.js";

test("exit codes match the plan", () => {
  expect(exitCodes.ok).toBe(0);
  expect(exitCodes.usage).toBe(1);
  expect(exitCodes.validation).toBe(2);
  expect(exitCodes.not_found).toBe(3);
  expect(exitCodes.ambiguous).toBe(3);
  expect(exitCodes.gate).toBe(4);
  expect(exitCodes.lock).toBe(5);
});

test("fromZod maps the first issue to a field path", () => {
  const schema = z.object({
    tasks: z.array(z.object({ deps: z.array(z.string().regex(/^T[1-9][0-9]*$/)) })),
  });
  const parsed = schema.safeParse({
    tasks: [{ deps: ["T1"] }, { deps: ["T1"] }, { deps: ["nope"] }],
  });
  expect(parsed.success).toBe(false);
  if (parsed.success) return;
  const error = fromZod(parsed.error);
  expect(error).toBeInstanceOf(RelayError);
  expect(error.code).toBe("validation");
  expect(error.exitCode).toBe(2);
  expect(error.fieldPath).toBe("tasks[2].deps[0]");
  expect(errorText(error)).toBe(`${error.fieldPath}: ${error.message}\n`);
  expect(errorJson(error)).toBe(
    `${
      JSON.stringify({
        schema: 1,
        error: { code: "validation", message: error.message, path: "tasks[2].deps[0]" },
      })
    }\n`,
  );
});

test("errorText omits the path when it is empty", () => {
  const error = new RelayError("gate", "plan not approved");
  expect(error.exitCode).toBe(4);
  expect(errorText(error)).toBe("plan not approved\n");
  expect(JSON.parse(errorJson(error))).toEqual({
    schema: 1,
    error: { code: "gate", message: "plan not approved", path: "" },
  });
});

test("reportFailure converts a raw ZodError to a validation error with exit code 2", () => {
  const schema = z.object({ schema: z.literal(1) });
  const parsed = schema.safeParse({ schema: 2 });
  expect(parsed.success).toBe(false);
  if (parsed.success) return;

  const writes: string[] = [];
  const spy = vi.spyOn(process.stderr, "write").mockImplementation((chunk) => {
    writes.push(String(chunk));
    return true;
  });
  try {
    expect(reportFailure(parsed.error, false)).toBe(2);
    expect(writes[0]).toMatch(/^schema: /);
    expect(reportFailure(parsed.error, true)).toBe(2);
    expect(JSON.parse(writes[1] ?? "")).toMatchObject({
      schema: 1,
      error: { code: "validation", path: "schema" },
    });
  } finally {
    spy.mockRestore();
  }
});

test("formatIssuePath renders numbers, names, odd keys, and symbols", () => {
  expect(formatIssuePath(["tasks", 2, "deps", 0])).toBe("tasks[2].deps[0]");
  expect(formatIssuePath(["a b", "c"])).toBe("[\"a b\"].c");
  expect(formatIssuePath(["files", Symbol("odd")])).toBe("files[\"Symbol(odd)\"]");
});
