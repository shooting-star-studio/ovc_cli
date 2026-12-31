// Line diffs between two trees, capped so a huge changeset can't exhaust the pod.

import { computeLineDiff, diffTrees, findBlobHash } from "@ovc/shared/core/diff.ts";
import { treeLoader } from "./history.ts";
import type { RepoStore } from "./types.ts";

/** Lines of one file's diff sent at most, and of a whole diff. The rest is counted in `truncated`. */
const MAX_DIFF_FILE_LINES = 3000;
const MAX_DIFF_RESPONSE_LINES = 20_000;
/** Blobs above this are not line-diffed. */
const MAX_DIFF_BLOB_BYTES = 1024 * 1024;

/** A blob's text for diffing: "" when absent, null when binary or too large to diff. */
async function readDiffText(store: RepoStore, blobHash: string | null): Promise<string | null> {
  if (!blobHash) return "";
  const raw = await store.getRaw(blobHash).catch(() => null);
  if (!raw) return "";
  if (raw.byteLength > MAX_DIFF_BLOB_BYTES || raw.subarray(0, 8000).includes(0)) return null;
  const text = new TextDecoder().decode(raw);
  return text.includes("\uFFFD") ? null : text;
}

/** The files that differ from tree `from` (null = empty) to tree `to`, with their line diffs. */
export async function fileDiffs(store: RepoStore, from: string | null, to: string) {
  const loader = treeLoader(store);
  const changes = await diffTrees(from, to, loader);
  // One file at a time, and the response capped: a changeset touching hundreds of files would
  // otherwise hold every blob and every line in memory at once and OOM the pod.
  const files = [];
  let linesLeft = MAX_DIFF_RESPONSE_LINES;
  for (const c of changes) {
    const oldBlobHash = await findBlobHash(from, c.path, loader);
    const newBlobHash = await findBlobHash(to, c.path, loader);
    const [oldText, newText] = [await readDiffText(store, oldBlobHash), await readDiffText(store, newBlobHash)];
    const binary = oldText === null || newText === null;
    const hunks = binary ? [] : computeLineDiff(oldText, newText);
    const shown = hunks.slice(0, Math.max(0, Math.min(MAX_DIFF_FILE_LINES, linesLeft)));
    linesLeft -= shown.length;
    files.push({
      path: c.path,
      status: c.status,
      oldBlobHash,
      newBlobHash,
      additions: hunks.filter((h) => h.type === "add").length,
      deletions: hunks.filter((h) => h.type === "del").length,
      binary,
      truncated: hunks.length - shown.length,
      hunks: shown,
    });
  }
  const sum = (key: "additions" | "deletions") => files.reduce((n, f) => n + f[key], 0);
  return { files, summary: { filesCount: files.length, additions: sum("additions"), deletions: sum("deletions") } };
}
