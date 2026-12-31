import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "../src/index.ts";
import { hasObject, readCommit, readTree } from "@ovc/shared/storage/objects.ts";
import { Repository } from "@ovc/shared/storage/repository.ts";
import { collectReachableObjects, push } from "@ovc/shared/storage/sync.ts";

test("push: transfers missing Merkle objects and updates remote ref", async () => {
  const serverDir = await mkdtemp(join(tmpdir(), "ovc-server-"));
  const clientDir = await mkdtemp(join(tmpdir(), "ovc-client-"));

  // 1. Initialize server repository and start server
  const serverRepo = await Repository.init(serverDir);
  const server = createServer(serverDir, 0);

  try {
    const remoteUrl = `http://localhost:${server.port}`;

    // 2. Initialize client repository & create 1st commit
    const clientRepo = await Repository.init(clientDir);
    await Bun.write(join(clientDir, "a.txt"), "hello a");
    await Bun.write(join(clientDir, "b.txt"), "hello b");
    await clientRepo.add(["."]);
    const c1 = (await clientRepo.commit("commit 1"))!;

    // 3. Push to remote server
    const p1 = await push(clientRepo, remoteUrl, "main");
    expect(p1.pushed).toBe(true);
    expect(p1.objectsCount).toBeGreaterThan(0);

    // Verify remote server has the commit and objects
    const remoteHead = await serverRepo.headCommit();
    expect(remoteHead).toBe(c1);
    const remoteCommitObj = await readCommit(serverRepo.ovc, c1);
    expect(remoteCommitObj.message).toBe("commit 1");
    const remoteEntries = await readTree(serverRepo.ovc, remoteCommitObj.treeHash);
    expect(remoteEntries.map((e) => e.name)).toEqual(["a.txt", "b.txt"]);

    // 4. Push again without changes -> up-to-date
    const p2 = await push(clientRepo, remoteUrl, "main");
    expect(p2.pushed).toBe(false);
    expect(p2.message).toBe("Everything up-to-date");

    // 5. Modify only 1 file (a.txt), create 2nd commit
    await Bun.write(join(clientDir, "a.txt"), "hello a modified");
    await clientRepo.add(["a.txt"]);
    const c2 = (await clientRepo.commit("commit 2"))!;

    // 6. Push 2nd commit -> only transfers modified blob, new tree, new commit (b.txt is reused!)
    const p3 = await push(clientRepo, remoteUrl, "main");
    expect(p3.pushed).toBe(true);
    // Transferred objects should be 3: 1 modified blob (a.txt), 1 new root tree, 1 new commit
    expect(p3.objectsCount).toBe(3);

    const remoteHead2 = await serverRepo.headCommit();
    expect(remoteHead2).toBe(c2);

    // 7. An unrelated history can't replace the remote branch
    const otherDir = await mkdtemp(join(tmpdir(), "ovc-other-"));
    try {
      const other = await Repository.init(otherDir);
      await Bun.write(join(otherDir, "x.txt"), "x");
      await other.add(["."]);
      await other.commit("unrelated");
      await expect(push(other, remoteUrl, "main")).rejects.toThrow("has new commits on the server");
      expect(await serverRepo.headCommit()).toBe(c2);
    } finally {
      await rm(otherDir, { recursive: true, force: true });
    }
  } finally {
    server.stop();
    await rm(serverDir, { recursive: true, force: true });
    await rm(clientDir, { recursive: true, force: true });
  }
});

test("push uploads every level of nested folders", async () => {
  const serverDir = await mkdtemp(join(tmpdir(), "ovc-server-"));
  const clientDir = await mkdtemp(join(tmpdir(), "ovc-client-"));
  const serverRepo = await Repository.init(serverDir);
  const server = createServer(serverDir, 0);
  try {
    const clientRepo = await Repository.init(clientDir);
    await Bun.write(join(clientDir, "a/b/c/deep.txt"), "deep");
    await clientRepo.add(["."]);
    await clientRepo.commit("nested");
    await push(clientRepo, `http://localhost:${server.port}`, "main");
    // every object the commit reaches must exist on the server
    for (const h of await collectReachableObjects(clientRepo, (await clientRepo.headCommit())!)) {
      expect(await hasObject(serverRepo.ovc, h)).toBe(true);
    }
  } finally {
    server.stop();
    await rm(serverDir, { recursive: true, force: true });
    await rm(clientDir, { recursive: true, force: true });
  }
});

test("push resends an upload batch the proxy dropped", async () => {
  const serverDir = await mkdtemp(join(tmpdir(), "ovc-server-"));
  const clientDir = await mkdtemp(join(tmpdir(), "ovc-client-"));
  const serverRepo = await Repository.init(serverDir);
  const server = createServer(serverDir, 0);
  // Stands in for ingress-nginx: the first upload gets a 502, everything else goes through.
  let dropped = 0;
  const proxy = Bun.serve({
    port: 0,
    async fetch(req) {
      const url = new URL(req.url);
      if (url.pathname.endsWith("/upload-objects") && dropped++ === 0) return new Response("bad gateway", { status: 502 });
      return fetch(`http://localhost:${server.port}${url.pathname}${url.search}`, {
        method: req.method,
        headers: req.headers,
        body: req.method === "GET" ? undefined : await req.arrayBuffer(),
      });
    },
  });
  try {
    const clientRepo = await Repository.init(clientDir);
    await Bun.write(join(clientDir, "a.txt"), "hello a");
    await clientRepo.add(["."]);
    const c1 = (await clientRepo.commit("commit 1"))!;
    const res = await push(clientRepo, `http://localhost:${proxy.port}`, "main");
    expect(res.pushed).toBe(true);
    expect(dropped).toBe(2);
    expect(await serverRepo.headCommit()).toBe(c1);
  } finally {
    proxy.stop();
    server.stop();
    await rm(serverDir, { recursive: true, force: true });
    await rm(clientDir, { recursive: true, force: true });
  }
});

test("push reports upload progress per object while a batch is still going out", async () => {
  const serverDir = await mkdtemp(join(tmpdir(), "ovc-server-"));
  const clientDir = await mkdtemp(join(tmpdir(), "ovc-client-"));
  await Repository.init(serverDir);
  const server = createServer(serverDir, 0);
  try {
    const repo = await Repository.init(clientDir);
    // random contents don't compress, so one 300KB file streams as several pieces
    await Bun.write(join(clientDir, "big.bin"), crypto.getRandomValues(new Uint8Array(300_000)));
    for (let i = 0; i < 5; i++) await Bun.write(join(clientDir, `f${i}.txt`), `file ${i}`);
    await repo.add(["."]);
    await repo.commit("files");

    const ups: { done: number; total?: number; bytes?: number; totalBytes?: number }[] = [];
    const res = await push(repo, `http://localhost:${server.port}`, "main", {
      onProgress: (p) => p.phase === "upload" && ups.push(p),
    });
    expect(res.pushed).toBe(true);
    expect(res.batches).toBe(1); // everything fits one batch, yet progress moves inside it

    const last = ups.at(-1)!;
    expect(last.done).toBe(last.total!);
    expect(last.bytes).toBe(last.totalBytes!);
    // objects counted one at a time, bytes rising inside the big file, never going backwards
    const doneSteps = new Set(ups.map((p) => p.done));
    expect(doneSteps.size).toBe(last.total! + 1);
    expect(ups.some((p) => p.done < last.total! && p.bytes! > 0 && p.bytes! < last.totalBytes!)).toBe(true);
    for (let i = 1; i < ups.length; i++) {
      expect(ups[i]!.done).toBeGreaterThanOrEqual(ups[i - 1]!.done);
      expect(ups[i]!.bytes!).toBeGreaterThanOrEqual(ups[i - 1]!.bytes!);
    }
  } finally {
    server.stop();
    await rm(serverDir, { recursive: true, force: true });
    await rm(clientDir, { recursive: true, force: true });
  }
});
