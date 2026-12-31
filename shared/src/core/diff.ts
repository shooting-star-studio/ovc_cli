import type { Entry, TreeLoader } from "./merkle.ts";

export type { TreeLoader } from "./merkle.ts";
export type Status = "ADDED" | "DELETED" | "MODIFIED" | "TYPE_CHANGED";
export type Change = { path: string; status: Status };
export type LineDiff = { type: "add" | "del" | "same"; text: string };

export type StepDecision = {
  name: string;
  type: string;
  hashA: string | null;
  hashB: string | null;
  decision: "SKIPPED_REUSED" | "TRAVERSE_DEEPER" | Status;
  reason: string;
};

export type DiffStep = {
  step: number;
  scope: string;
  hashA: string | null;
  hashB: string | null;
  decisions: StepDecision[];
};

/** How one name compares between two trees. `x` is the old entry, `y` the new one. */
type Pair = { name: string; x?: Entry; y?: Entry };
type Kind = "SAME" | "TREE" | Status;

/** Loads both trees (null = empty) and pairs their entries by name, sorted. */
async function pairEntries(a: string | null, b: string | null, load: TreeLoader): Promise<Pair[]> {
  const ma = new Map((a ? await load(a) : []).map((e) => [e.name, e]));
  const mb = new Map((b ? await load(b) : []).map((e) => [e.name, e]));
  const names = [...new Set([...ma.keys(), ...mb.keys()])].sort();
  return names.map((name) => ({ name, x: ma.get(name), y: mb.get(name) }));
}

function classify({ x, y }: Pair): Kind {
  if (x?.hash === y?.hash && x?.type === y?.type) return "SAME";
  if (x && y && x.type !== y.type) return "TYPE_CHANGED";
  if (x?.type === "tree" || y?.type === "tree") return "TREE";
  return !x ? "ADDED" : !y ? "DELETED" : "MODIFIED";
}

const short = (hash: string | undefined) => `${hash?.slice(0, 8)}...`;

function decide(pair: Pair, kind: Kind): StepDecision {
  const { name, x, y } = pair;
  const hashA = x?.hash || null;
  const hashB = y?.hash || null;
  switch (kind) {
    case "SAME":
      return { name, type: x?.type || "blob", hashA, hashB, decision: "SKIPPED_REUSED",
        reason: `Trùng hash (${short(x?.hash)}) -> Tái sử dụng 100%, bỏ qua không duyệt` };
    case "TYPE_CHANGED":
      return { name, type: `${x!.type} -> ${y!.type}`, hashA, hashB, decision: "TYPE_CHANGED",
        reason: `Đổi kiểu từ ${x!.type} sang ${y!.type}` };
    case "TREE":
      return { name, type: "tree", hashA, hashB, decision: "TRAVERSE_DEEPER",
        reason: `Khác tree hash -> Cần đi sâu đệ quy xuống kiểm tra các con` };
    case "ADDED":
      return { name, type: "blob", hashA, hashB, decision: "ADDED",
        reason: `Chỉ xuất hiện ở commit mới -> Đánh dấu ADDED` };
    case "DELETED":
      return { name, type: "blob", hashA, hashB, decision: "DELETED",
        reason: `Chỉ có ở commit cũ -> Đánh dấu DELETED` };
    case "MODIFIED":
      return { name, type: "blob", hashA, hashB, decision: "MODIFIED",
        reason: `Blob hash khác nhau (${short(x!.hash)} != ${short(y!.hash)}) -> Đánh dấu MODIFIED` };
  }
}

/** Recursive Merkle diff. null means "no tree" (e.g. no commits yet). Equal hashes exit early. */
export async function diffTrees(
  a: string | null,
  b: string | null,
  load: TreeLoader,
  prefix = "",
): Promise<Change[]> {
  if (a === b) return [];
  const out: Change[] = [];
  for (const pair of await pairEntries(a, b, load)) {
    const kind = classify(pair);
    const path = prefix + pair.name;
    if (kind === "SAME") continue;
    if (kind === "TREE") out.push(...(await diffTrees(pair.x?.hash ?? null, pair.y?.hash ?? null, load, `${path}/`)));
    else out.push({ path, status: kind });
  }
  return out;
}

/** Same walk as `diffTrees`, but records every decision so the algorithm can be visualized. */
export async function traceDiffTrees(
  rootA: string | null,
  rootB: string | null,
  load: TreeLoader,
): Promise<DiffStep[]> {
  const steps: DiffStep[] = [];

  async function walk(a: string | null, b: string | null, path: string) {
    if (a === b) {
      steps.push({
        step: steps.length + 1,
        scope: path,
        hashA: a,
        hashB: b,
        decisions: [{
          name: path,
          type: "tree",
          hashA: a,
          hashB: b,
          decision: "SKIPPED_REUSED",
          reason: "Mã băm hoàn toàn trùng khớp -> Bỏ qua toàn bộ nhánh con (O(1) exit)",
        }],
      });
      return;
    }

    const decisions: StepDecision[] = [];
    const subtrees: Pair[] = [];
    for (const pair of await pairEntries(a, b, load)) {
      const kind = classify(pair);
      decisions.push(decide(pair, kind));
      if (kind === "TREE") subtrees.push(pair);
    }
    steps.push({ step: steps.length + 1, scope: path, hashA: a, hashB: b, decisions });

    for (const { name, x, y } of subtrees) {
      await walk(x?.hash || null, y?.hash || null, path === "/" ? name : `${path}/${name}`);
    }
  }

  await walk(rootA, rootB, "/");
  return steps;
}

/** Finds a blob hash at path by walking trees. */
/** The entry at `path` in a tree, or null. */
export async function findEntry(treeHash: string | null, path: string, load: TreeLoader): Promise<Entry | null> {
  let entry: Entry | undefined;
  let cur = treeHash;
  for (const part of path.split("/")) {
    if (!cur) return null;
    entry = (await load(cur)).find((e) => e.name === part);
    if (!entry) return null;
    cur = entry.type === "tree" ? entry.hash : null;
  }
  return entry ?? null;
}

export async function findBlobHash(treeHash: string | null, path: string, load: TreeLoader): Promise<string | null> {
  const e = await findEntry(treeHash, path, load);
  return e?.type === "blob" ? e.hash : null;
}

/**
 * Edits the line diff searches for at most. Myers' cost grows with this, not with file size; past
 * it the two versions barely share anything, and "delete all, add all" is shown instead.
 */
const MAX_EDIT_DISTANCE = 2000;

/**
 * Line-by-line diff with Myers' algorithm (the one git uses): O((n + m) · d) time and O(d²)
 * memory for d changed lines, so a small change in a large file stays cheap.
 */
export function computeLineDiff(oldText: string, newText: string): LineDiff[] {
  const oldLines = oldText ? oldText.split("\n") : [];
  const newLines = newText ? newText.split("\n") : [];
  const out: LineDiff[] = [];
  const same = (from: number, to: number) => { for (let i = from; i < to; i++) out.push({ type: "same", text: oldLines[i]! }); };
  const dels = (from: number, to: number) => { for (let i = from; i < to; i++) out.push({ type: "del", text: oldLines[i]! }); };
  const adds = (from: number, to: number) => { for (let j = from; j < to; j++) out.push({ type: "add", text: newLines[j]! }); };

  // Unchanged lines at both ends need no search.
  let start = 0;
  while (start < oldLines.length && start < newLines.length && oldLines[start] === newLines[start]) start++;
  let endOld = oldLines.length;
  let endNew = newLines.length;
  while (endOld > start && endNew > start && oldLines[endOld - 1] === newLines[endNew - 1]) { endOld--; endNew--; }

  same(0, start);
  const script = myers(oldLines, newLines, start, endOld, start, endNew);
  if (script) {
    for (const [kind, from, to] of script) (kind === "same" ? same : kind === "del" ? dels : adds)(from, to);
  } else {
    dels(start, endOld);
    adds(start, endNew);
  }
  same(endOld, oldLines.length);
  return out;
}

/** The edit script turning a[a0..a1) into b[b0..b1), as index ranges; null past MAX_EDIT_DISTANCE. */
function myers(a: string[], b: string[], a0: number, a1: number, b0: number, b1: number) {
  const n = a1 - a0;
  const m = b1 - b0;
  if (!n && !m) return [];
  const maxD = Math.min(n + m, MAX_EDIT_DISTANCE);
  // Lines compared as small ints: one string comparison per line instead of one per step.
  const ids = new Map<string, number>();
  const id = (s: string) => { let v = ids.get(s); if (v === undefined) ids.set(s, (v = ids.size)); return v; };
  const A = Int32Array.from({ length: n }, (_, i) => id(a[a0 + i]!));
  const B = Int32Array.from({ length: m }, (_, j) => id(b[b0 + j]!));

  // v[k + offset] = furthest x on diagonal k (k = x - y). trace[d] keeps v after step d for backtracking.
  const offset = maxD + 1;
  const v = new Int32Array(2 * offset + 1);
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= maxD && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[k - 1 + offset]! < v[k + 1 + offset]!) ? v[k + 1 + offset]! : v[k - 1 + offset]! + 1;
      let y = x - k;
      while (x < n && y < m && A[x] === B[y]) { x++; y++; }
      v[k + offset] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
    trace.push(v.slice(offset - d - 1, offset + d + 2));
  }
  if (found < 0) return null;

  // Walk back from (n, m), collecting the steps in reverse.
  type Op = ["same" | "del" | "add", number, number];
  const ops: Op[] = [];
  const push = (kind: Op[0], from: number, to: number) => {
    if (from === to) return;
    const last = ops[ops.length - 1];
    if (last && last[0] === kind && last[1] === to) last[1] = from;
    else ops.push([kind, from, to]);
  };
  let x = n;
  let y = m;
  for (let d = found; d > 0; d--) {
    const prev = trace[d - 1]!; // covers k in [-d, d] at index k + d
    const at = (k: number) => prev[k + d]!;
    const k = x - y;
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1));
    const pk = down ? k + 1 : k - 1;
    const px = at(pk);
    const py = px - pk;
    const sx = down ? px : px + 1; // where this step's snake starts
    push("same", a0 + sx, a0 + x);
    if (down) push("add", b0 + py, b0 + py + 1);
    else push("del", a0 + px, a0 + px + 1);
    x = px;
    y = py;
  }
  push("same", a0, a0 + x);
  return ops.reverse();
}
