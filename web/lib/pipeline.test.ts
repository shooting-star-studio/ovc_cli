// node --test lib/pipeline.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { blocks } from "./markdown.ts";
import { failureReport, layout } from "./pipeline.ts";

test("layout puts a job one column after the last thing it needs", () => {
  const at = layout([{ key: "a" }, { key: "a" }, { key: "b", needs: ["a"] }, { key: "c", needs: ["a", "b"] }, { key: "d" }]);
  assert.deepEqual(at.map((n) => [n.col, n.row]), [[0, 0], [0, 1], [1, 0], [2, 0], [0, 2]]);
});

test("failureReport names the failed step and keeps a log fence inside its block", () => {
  const md = failureReport(
    { name: "CI", number: 3, event: "push", branch: "main", commit: "abcdef123", actor: "le", error: null },
    [
      { id: "1", name: "test", conclusion: "failure", steps: [{ id: "s", name: "Run tests", conclusion: "failure" }] },
      { id: "2", name: "deploy", conclusion: "skipped", steps: [] },
    ],
    { "1": { s: "2026-12-31T00:00:00.000Z ```\n2026-12-31T00:00:01.000Z ##[error]exit code 1\n" } },
  );
  assert.match(md, /# CI #3 failed/);
  assert.match(md, /Failed step: \*\*Run tests\*\*/);
  assert.match(md, /⏭️ deploy: skipped/);
  const code = blocks(md).filter((b) => b.type === "code");
  assert.deepEqual(code.map((b) => b.type === "code" && b.text), ["exit code 1", "    ```\nexit code 1"]);
});
