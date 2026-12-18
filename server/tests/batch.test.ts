/** POST /api/objects/batch, and pull/clone fetching through it (or without it, from an older server). */
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BATCH_MISSING, createServer, MAX_BATCH_OBJECTS } from "../src/index.ts";
import { Repository } from "../../client/src/storage/repository.ts";
import { fetchBlobs, fetchHistory, push } from "../../client/src/storage/sync.ts";
import { readCommit } from "../../client/src/storage/objects.ts";

const FILES = 60;
const COMMITS = 5;

let dirs: string[] = [];
let server: ReturnType<typeof createServer>;
let url: string;
let alice: Repository;
let head: string;

const tmp = async () => {
  const d = await mkdtemp(join(tmpdir(), "ovc-batch-"));
  dirs.push(d);
  return d;
};

/** Counts requests by path while `fn` runs. */
async function countRequests<T>(fn: () => Promise<T>): Promise<{ result: T; paths: string[] }> {
  const real = globalThis.fetch;
  const paths: string[] = [];
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    paths.push(new URL(typeof input === "string" || input instanceof URL ? input : input.url).pathname);
    return real(input, init);
  }) as typeof fetch;
  try {
    return { result: await fn(), paths };
  } finally {
    globalThis.fetch = real;
  }
}

async function clone(remote: string) {
  const repo = await Repository.init(await tmp());
  await repo.setRemote("origin", remote);
  const commit = await fetchHistory(repo, remote);
  const pulled = await repo.pullTo(commit, (h) => fetchBlobs(repo, remote, h));
  expect(pulled.status).toBe("fast-forward");
  return repo;
}

async function expectSameFiles(repo: Repository) {
  for (let i = 0; i < FILES; i++) {
    expect(await Bun.file(join(repo.root, `d${i % 6}/sub${i % 3}/f${i}.txt`)).text()).toBe(`file ${i} v${COMMITS}`);
  }
}

const batch = (body: unknown) =>
  fetch(`${url}/api/objects/batch`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

beforeEach(async () => {
  const origin = await Repository.init(await tmp());
  server = createServer(origin.root, 0);
  url = `http://localhost:${server.port}`;
  alice = await Repository.init(await tmp());
  for (let c = 1; c <= COMMITS; c++) {
    for (let i = 0; i < FILES; i++) await Bun.write(join(alice.root, `d${i % 6}/sub${i % 3}/f${i}.txt`), `file ${i} v${c}`);
    await alice.add(["."]);
    head = (await alice.commit(`commit ${c}`))!;
  }
  await push(alice, url);
});

afterEach(async () => {
  server.stop(true);
  await Promise.all(dirs.map((d) => rm(d, { recursive: true, force: true })));
  dirs = [];
});

test("clone takes a few requests, not one per object", async () => {
  const { result: repo, paths } = await countRequests(() => clone(url));
  await expectSameFiles(repo);
  expect(await repo.headCommit()).toBe(head);
  expect(paths.filter((p) => p.startsWith("/api/objects/") && p !== "/api/objects/batch")).toEqual([]);
  // 1 ref + 1 for the commits + 1 per tree level (3) + 1 for the blobs
  expect(paths.length).toBeLessThanOrEqual(8);
});

test("pull fetches only what changed, in batches", async () => {
  const bob = await clone(url);
  for (let i = 0; i < 10; i++) await Bun.write(join(alice.root, `d${i % 6}/sub${i % 3}/f${i}.txt`), `changed ${i}`);
  await alice.add(["."]);
  const next = (await alice.commit("change ten"))!;
  await push(alice, url);

  const { paths } = await countRequests(async () => {
    const commit = await fetchHistory(bob, url);
    expect(commit).toBe(next);
    expect((await bob.pullTo(commit, (h) => fetchBlobs(bob, url, h))).status).toBe("fast-forward");
  });
  expect(await Bun.file(join(bob.root, "d0/sub0/f0.txt")).text()).toBe("changed 0");
  expect(paths.length).toBeLessThanOrEqual(8);
  // the commit request stopped at bob's branch instead of walking the whole history again
  expect((await readCommit(bob.ovc, next)).parents).toEqual([head]);
});

test("a client still clones from a server without the batch endpoint", async () => {
  // an older server: the batch route doesn't exist
  const old = Bun.serve({
    port: 0,
    fetch(req) {
      const u = new URL(req.url);
      if (u.pathname.endsWith("/api/objects/batch")) return new Response("Not Found", { status: 404 });
      return fetch(new Request(`${url}${u.pathname}${u.search}`, req));
    },
  });
  try {
    const repo = await clone(`http://localhost:${old.port}`);
    await expectSameFiles(repo);
  } finally {
    old.stop(true);
  }
});

test("batch: objects in order, missing ones marked", async () => {
  const tree = (await readCommit(alice.ovc, head)).treeHash;
  const absent = "0".repeat(64);
  const res = await batch({ hashes: [head, absent, tree] });
  expect(res.status).toBe(200);
  const buf = new Uint8Array(await res.arrayBuffer());
  const view = new DataView(buf.buffer);
  const got: [string, number][] = [];
  for (let at = 0; at < buf.length; ) {
    const len = view.getUint32(at + 32);
    got.push([Buffer.from(buf.subarray(at, at + 32)).toString("hex"), len]);
    at += 36 + (len === BATCH_MISSING ? 0 : len);
  }
  expect(got.map(([h]) => h)).toEqual([head, absent, tree]);
  expect(got[1]![1]).toBe(BATCH_MISSING);
  expect(got[0]![1]).toBeGreaterThan(0);
});

test("batch: ancestors walk the history and stop where asked", async () => {
  const parent = (await readCommit(alice.ovc, head)).parents[0]!;
  const count = async (body: unknown) => {
    const buf = new Uint8Array(await (await batch(body)).arrayBuffer());
    let n = 0;
    for (let at = 0; at < buf.length; n++) at += 36 + new DataView(buf.buffer).getUint32(at + 32);
    return n;
  };
  expect(await count({ hashes: [head], ancestors: true })).toBe(COMMITS);
  expect(await count({ hashes: [head], ancestors: true, stop: [parent] })).toBe(1);
});

test("batch: bad requests are refused", async () => {
  expect((await batch({ hashes: ["nope"] })).status).toBe(400);
  expect((await batch({ hashes: "x" })).status).toBe(400);
  expect((await batch({ hashes: [head], stop: ["x"] })).status).toBe(400);
  expect((await batch({ hashes: Array(MAX_BATCH_OBJECTS + 1).fill(head) })).status).toBe(400);
});

