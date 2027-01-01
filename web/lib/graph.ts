// The history graph: the branch's first-parent line in lane 0, everything merged into it in lane 1.
import type { Changeset } from "./types";

export interface GraphRow {
  c: Changeset;
  lane: 0 | 1;
}
export interface Graph {
  rows: GraphRow[];
  /** One per merged line: the merge's row, the line's rows, and the row it forked from (if listed). */
  forks: { from: number; side: number[]; to: number | null }[];
}

/** `list` is every changeset reachable from `head`, newest first. */
export function graph(list: Changeset[], head: string | null): Graph {
  const at = new Map(list.map((c, i) => [c.hash, i]));
  const main = new Set<string>();
  for (let h = head ?? list[0]?.hash; h && at.has(h); h = list[at.get(h)!]!.parents[0]) main.add(h);
  const rows: GraphRow[] = list.map((c) => ({ c, lane: main.has(c.hash) ? 0 : 1 }));
  const used = new Set<string>();
  const forks: Graph["forks"] = [];
  list.forEach((c, from) => {
    for (const parent of c.parents.slice(1)) {
      const side: number[] = [];
      let h: string | undefined = parent;
      while (h && at.has(h) && !main.has(h) && !used.has(h)) {
        used.add(h);
        side.push(at.get(h)!);
        h = list[at.get(h)!]!.parents[0];
      }
      if (side.length) forks.push({ from, side, to: at.get(h ?? "") ?? null });
    }
  });
  return { rows, forks };
}
