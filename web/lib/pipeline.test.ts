// node --test lib/pipeline.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { blocks } from "./markdown.ts";
import { connector, failureReport, groups, layout } from "./pipeline.ts";

test("layout puts a job one column after the last thing it needs", () => {
  const at = layout([{ key: "a" }, { key: "a" }, { key: "b", needs: ["a"] }, { key: "c", needs: ["a", "b"] }, { key: "d" }]);
  assert.deepEqual(at.map((n) => [n.col, n.row]), [[0, 0], [0, 1], [1, 0], [2, 0], [0, 2]]);
});

test("groups boxes together only jobs with the same neighbours", () => {
  const found = groups([{ key: "a" }, { key: "b" }, { key: "build" }, { key: "c", needs: ["a", "b", "build"] }, { key: "d", needs: ["a", "b"] }]);
  assert.deepEqual(found.map((g) => g.jobs.map((j) => j.key)), [["a", "b"], ["build"], ["c"], ["d"]]);
});

test("connector is straight on one level and never bends past half the drop", () => {
  assert.equal(connector(0, 10, 100, 10, 20), "M0,10 H100");
  assert.equal(connector(0, 0, 100, 10, 20), "M0,0 H75 Q80,0 80,5 V5 Q80,10 85,10 H100");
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
