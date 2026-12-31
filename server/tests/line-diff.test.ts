import { expect, test } from "bun:test";
import { computeLineDiff } from "@ovc/shared/core/diff.ts";

/** Length of the longest common subsequence: the most unchanged lines any diff can keep. */
function lcs(a: string[], b: string[]) {
  const dp = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++)
      dp[i]![j] = a[i - 1] === b[j - 1] ? dp[i - 1]![j - 1]! + 1 : Math.max(dp[i - 1]![j]!, dp[i]![j - 1]!);
  return dp[a.length]![b.length]!;
}

test("line diff rebuilds both sides and keeps the most unchanged lines", () => {
  for (let t = 0; t < 3000; t++) {
    const gen = () => Array.from({ length: Math.floor(Math.random() * 15) }, () => "abcd"[Math.floor(Math.random() * 4)]!);
    const a = gen().join("\n");
    const b = gen().join("\n");
    const d = computeLineDiff(a, b);
    expect(d.filter((h) => h.type !== "add").map((h) => h.text).join("\n")).toBe(a);
    expect(d.filter((h) => h.type !== "del").map((h) => h.text).join("\n")).toBe(b);
    expect(d.filter((h) => h.type === "same").length).toBe(lcs(a ? a.split("\n") : [], b ? b.split("\n") : []));
  }
});

test("line diff of large files stays fast", () => {
  const lines = 50_000;
  const a = Array.from({ length: lines }, (_, i) => `line ${i}`).join("\n");
  const b = Array.from({ length: lines }, (_, i) => (i % 50 === 0 ? `changed ${i}` : `line ${i}`)).join("\n");
  const t = performance.now();
  const d = computeLineDiff(a, b);
  expect(performance.now() - t).toBeLessThan(1000);
  expect(d.filter((h) => h.type === "same").length).toBe(lines - lines / 50);
  // a full rewrite falls back to "delete all, add all" instead of searching
  const rewritten = computeLineDiff(a, a.replaceAll("line", "other"));
  expect(rewritten.filter((h) => h.type === "same").length).toBe(0);
});
