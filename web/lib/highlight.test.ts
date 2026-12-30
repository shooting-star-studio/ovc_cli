import assert from "node:assert/strict";
import { test } from "node:test";
import { highlight } from "./highlight.ts";

test("highlight colours known languages and leaves the rest plain", async () => {
  const lines = await highlight("const a = 1;\nconst b = 2;", "src/a.ts");
  assert.equal(lines?.length, 2);
  assert.match(lines![0]![0]!.color!, /^light-dark\(/);
  assert.equal(await highlight("x", "a.unknownext"), null);
  assert.equal(await highlight("x", "constructor"), null);
});
