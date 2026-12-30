// The history graph: the branch's first-parent line in lane 0, merged-in changesets in lane 1.
import type { Changeset } from "./types";

export interface GraphRow {
  c: Changeset;
  lane: 0 | 1;
}
export interface Graph {
  rows: GraphRow[];
  /** One per merge whose side line is known: the merge's row, the side rows, the base's row (if listed). */
  forks: { from: number; side: number[]; to: number | null }[];
}

/** `main` is newest first; `others` are changesets from other branches' logs. */
export function graph(main: Changeset[], others: Changeset[]): Graph {
  const known = new Map(others.map((c) => [c.hash, c]));
  const onMain = new Set(main.map((c) => c.hash));
  const used = new Set<string>();
  const rows: GraphRow[] = [];
  const pending: { from: number; side: number[]; base: string | undefined }[] = [];
  for (const c of main) {
    const from = rows.push({ c, lane: 0 }) - 1;
    const side: number[] = [];
    let h = c.parents[1];
    for (let s = h ? known.get(h) : undefined; s && !onMain.has(s.hash) && !used.has(s.hash); s = h ? known.get(h) : undefined) {
      used.add(s.hash);
      side.push(rows.push({ c: s, lane: 1 }) - 1);
      h = s.parents[0];
    }
    if (side.length) pending.push({ from, side, base: h });
  }
  const at = new Map(rows.map((r, i) => [r.c.hash, i]));
  return { rows, forks: pending.map(({ from, side, base }) => ({ from, side, to: at.get(base ?? "") ?? null })) };
}
