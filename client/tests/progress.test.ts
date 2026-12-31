import { expect, test } from "bun:test";
import { formatProgress, progressPrinter } from "../src/cli/progress.ts";

const MB = 1024 * 1024;

test("upload line shows percent, counts, megabytes and speed", () => {
  const line = formatProgress({ phase: "upload", done: 80, total: 186, bytes: 34.2 * MB, totalBytes: 79.5 * MB }, 8, false);
  expect(line).toBe("Uploading objects:  43% (80/186), 34.2/79.5 MB | 4.3 MB/s");
});

test("finished lines end with done", () => {
  expect(formatProgress({ phase: "files", done: 360, total: 360, bytes: 78.1 * MB }, 13, true)).toBe(
    "Receiving files: 100% (360/360), 78.1 MB | 6.0 MB/s, done.",
  );
  expect(formatProgress({ phase: "commits", done: 12, total: 12 }, 1, true)).toBe("Receiving commits: 12, done.");
});

test("nothing to send counts as complete", () => {
  expect(formatProgress({ phase: "upload", done: 0, total: 0, bytes: 0, totalBytes: 0 }, 0, true)).toBe(
    "Uploading objects: 100% (0/0), 0.0/0.0 MB, done.",
  );
});

test("outside a terminal only each phase's final line is written", () => {
  const out: string[] = [];
  const stream = { isTTY: false, write: (s: string) => out.push(s) } as unknown as NodeJS.WriteStream;
  const p = progressPrinter(stream);
  p.update({ phase: "count", done: 3, total: 3 });
  p.update({ phase: "check", done: 2, total: 3 });
  p.update({ phase: "upload", done: 0, total: 2, bytes: 0, totalBytes: 10 });
  p.update({ phase: "upload", done: 2, total: 2, bytes: 10, totalBytes: 10 });
  p.end(true);
  expect(out).toEqual([
    "Counting objects: 3, done.\n",
    "Checking server: 2 missing.\n",
    "Uploading objects: 100% (2/2), 0.0/0.0 MB, done.\n",
  ]);
});
