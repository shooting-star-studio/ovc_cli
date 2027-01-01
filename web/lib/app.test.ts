// node --test lib/app.test.ts
import assert from "node:assert/strict";
import { test } from "node:test";
import { activity, perDay } from "./activity.ts";
import { graph } from "./graph.ts";
import { blocks } from "./markdown.ts";
import { parsePins, pinnedFirst } from "./pins.ts";

const cs = (hash: string, ...parents: string[]) =>
  ({ hash, parents, message: hash, commitDate: "2026-12-30T10:00:00Z", author: { name: "a", email: "" } }) as never;

test("perDay buckets by UTC day and drops what is out of range", () => {
  const now = Date.parse("2026-12-30T00:30:00Z");
  assert.deepEqual(perDay(["2026-12-30T00:01:00Z", "2026-12-29T23:59:00Z", "2026-12-01T00:00:00Z"], 3, now), [0, 1, 1]);
});

test("graph puts merged changesets in lane 1 and finds the fork point", () => {
  const g = graph([cs("m", "a", "s2"), cs("s2", "s1"), cs("a", "base"), cs("s1", "base"), cs("base")], "m");
  assert.deepEqual(g.rows.map((r) => [r.c.hash, r.lane]), [["m", 0], ["s2", 1], ["a", 0], ["s1", 1], ["base", 0]]);
  assert.deepEqual(g.forks, [{ from: 0, side: [1, 3], to: 4 }]);
});

test("graph draws a merge made inside a merged branch", () => {
  const g = graph([cs("m", "a", "b"), cs("b", "b0", "n"), cs("n", "a"), cs("b0", "a"), cs("a")], "m");
  assert.deepEqual(g.forks, [
    { from: 0, side: [1, 3], to: 4 },
    { from: 1, side: [2], to: 4 },
  ]);
});

test("graph ignores a merge whose side line is not listed", () => {
  assert.deepEqual(graph([cs("m", "a", "gone"), cs("a")], "m").forks, []);
});

test("activity lists merges and joins, not the owner's own membership", () => {
  const repo = { owner: "demo" } as never;
  const members = [
    { username: "demo", role: "owner" as const, addedAt: "2026-12-30T12:00:00Z" },
    { username: "bob", role: "read" as const, addedAt: "2026-12-30T11:00:00Z" },
  ];
  const out = activity([{ repo, log: [cs("m", "a", "b")], members }], 5);
  assert.deepEqual(out.map((e) => [e.kind, e.who]), [["join", "bob"], ["merge", "a"]]);
});

test("markdown blocks", () => {
  assert.deepEqual(blocks("# T\n\none\ntwo\n\n- a\n- b\n```sh\n# not a heading\n```"), [
    { type: "h", level: 1, text: "T" },
    { type: "p", text: "one two" },
    { type: "ul", items: ["a", "b"] },
    { type: "code", text: "# not a heading" },
  ]);
});

test("pins survive a bad cookie and sort first", () => {
  assert.deepEqual(parsePins("%E0%A4%A"), []);
  const repos = [{ fullName: "a/x" }, { fullName: "a/y" }];
  assert.deepEqual(pinnedFirst(repos, parsePins("a%2Fy")).map((r) => r.fullName), ["a/y", "a/x"]);
});
