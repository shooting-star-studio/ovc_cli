import type { FileDiff } from "./types";

/**
 * Diffs rendered on one page at most. Each is syntax-highlighted on the server, and rendering all
 * of a changeset with thousands of files ran the web pod out of memory.
 */
const MAX_SHOWN_FILES = 50;
const MAX_SHOWN_LINES = 5000;

/** The first files, up to the line budget; always at least one, so a huge single file still shows. */
export function shownDiffs(files: FileDiff[]): FileDiff[] {
  const shown: FileDiff[] = [];
  let lines = 0;
  for (const f of files) {
    if (shown.length >= MAX_SHOWN_FILES || (shown.length > 0 && lines + f.hunks.length > MAX_SHOWN_LINES)) break;
    shown.push(f);
    lines += f.hunks.length;
  }
  return shown;
}
