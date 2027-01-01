import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/index.ts";
import { Repository } from "@ovc/shared/storage/repository.ts";
import { readCommit, writeCommit, type ChangesetV2 } from "@ovc/shared/storage/objects.ts";

test("server API: init, status, commit, tree", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ovc-server-"));
  const server = createServer(dir, 0); // port 0 for random free port

  try {
    const base = `http://localhost:${server.port}`;

    // 1. Uninitialized status
    const s1: any = await fetch(`${base}/api/status`).then((r) => r.json());
    expect(s1.initialized).toBe(false);

    // 2. Init via API
    const initRes: any = await fetch(`${base}/api/init`, { method: "POST" }).then((r) => r.json());
    expect(initRes.success).toBe(true);

    // 3. Status after init
    const s2: any = await fetch(`${base}/api/status`).then((r) => r.json());
    expect(s2.initialized).toBe(true);

    // 4. Create file and commit
    await Bun.write(join(dir, "hello.txt"), "world");
    const commitRes: any = await fetch(`${base}/api/commit`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: "initial commit" }),
    }).then((r) => r.json());
    expect(commitRes.hash).toBeDefined();

    // 5. Tree API
    const treeRes: any = await fetch(`${base}/api/tree`).then((r) => r.json());
    expect(treeRes.tree.name).toBe("/");
    expect(treeRes.tree.children.length).toBe(1);
    expect(treeRes.tree.children[0].name).toBe("hello.txt");

    // 6. Diff API
    const diffRes: any = await fetch(`${base}/api/diff?commit=${commitRes.hash}`).then((r) => r.json());
    expect(diffRes.commit.hash).toBe(commitRes.hash);
    expect(diffRes.summary.filesCount).toBe(1);
    expect(diffRes.summary.additions).toBe(1);
    expect(diffRes.files[0].path).toBe("hello.txt");
    expect(diffRes.files[0].status).toBe("ADDED");
    expect(diffRes.files[0].hunks[0].type).toBe("add");
    expect(diffRes.files[0].hunks[0].text).toBe("world");

    // 7. Diff Steps API (Real Merkle Trace)
    const traceRes: any = await fetch(`${base}/api/diff-steps?commit=${commitRes.hash}`).then((r) => r.json());
    expect(traceRes.commit.hash).toBe(commitRes.hash);
    expect(traceRes.steps.length).toBeGreaterThan(0);
    expect(traceRes.steps[0].decisions[0].name).toBe("hello.txt");
    expect(traceRes.steps[0].decisions[0].decision).toBe("ADDED");
  } finally {
    server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("diff API caps lines per file and per changeset, and flags binary files", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ovc-server-"));
  const server = createServer(dir, 0);
  try {
    const repo = await Repository.init(dir);
    const big = Array.from({ length: 5000 }, (_, i) => `line ${i}`).join("\n");
    for (let f = 0; f < 8; f++) await Bun.write(join(dir, `f${f}.txt`), big);
    await Bun.write(join(dir, "bin.dat"), new Uint8Array([1, 0, 2, 0, 3]));
    await repo.add(["."]);
    const hash = (await repo.commit("big"))!;

    const diff: any = await fetch(`http://localhost:${server.port}/api/diff?commit=${hash}`).then((r) => r.json());
    expect(diff.summary.filesCount).toBe(9);
    expect(diff.summary.additions).toBe(40000);
    const bin = diff.files.find((f: any) => f.path === "bin.dat");
    expect(bin.binary).toBe(true);
    expect(bin.hunks.length).toBe(0);
    const texts = diff.files.filter((f: any) => f.path !== "bin.dat");
    for (const f of texts) {
      expect(f.hunks.length).toBeLessThanOrEqual(3000);
      expect(f.hunks.length + f.truncated).toBe(5000);
    }
    expect(texts.reduce((n: number, f: any) => n + f.hunks.length, 0)).toBe(20000);

    // one file asked for by path: only it comes back, past the per-file cap of a full diff
    const one: any = await fetch(`http://localhost:${server.port}/api/diff?commit=${hash}&path=f7.txt`).then((r) => r.json());
    expect(one.files.map((f: any) => f.path)).toEqual(["f7.txt"]);
    expect(one.files[0].hunks.length).toBe(5000);
    expect(one.files[0].truncated).toBe(0);
    const none: any = await fetch(`http://localhost:${server.port}/api/diff?commit=${hash}&path=nope.txt`).then((r) => r.json());
    expect(none.files).toEqual([]);
  } finally {
    server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});

test("commits API lists merged changesets only with all=1", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ovc-server-"));
  const server = createServer(dir, 0);
  try {
    const repo = await Repository.init(dir);
    const commit = async (name: string) => {
      await Bun.write(join(dir, name), name);
      await repo.add(["."]);
      return (await repo.commit(name))!;
    };
    const base = await commit("base");
    // a side changeset on top of base, then a merge of it into main
    const side = await commit("side");
    await Bun.write(repo.branchPath("main"), base + "\n");
    const main = await commit("main");
    const head = await readCommit(repo.ovc, main);
    const merge = await writeCommit(repo.ovc, { ...(head as ChangesetV2), parents: [main, side], message: "merge", commitDate: head.commitDate + 1 });
    await Bun.write(repo.branchPath("main"), merge + "\n");

    const list = async (query: string) =>
      ((await fetch(`http://localhost:${server.port}/api/commits${query}`).then((r) => r.json())) as any).commits.map((c: any) => c.hash);
    expect(await list("")).toEqual([merge, main, base]);
    const all = await list("?all=1");
    expect(all.sort()).toEqual([merge, main, side, base].sort());
    expect(await list("?all=1&limit=1")).toEqual([merge]);
  } finally {
    server.stop();
    await rm(dir, { recursive: true, force: true });
  }
});
