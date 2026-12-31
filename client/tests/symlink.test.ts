import { expect, test } from "bun:test";
import { lstat, mkdir, mkdtemp, readlink, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SYMLINK_MODE } from "@ovc/shared/core/merkle.ts";
import { readCommit, readTree } from "@ovc/shared/storage/objects.ts";
import { Repository } from "@ovc/shared/storage/repository.ts";

test("symlinks are tracked, committed, and restored", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ovc-symlink-test-"));
  const restoreDir = await mkdtemp(join(tmpdir(), "ovc-symlink-restore-"));
  const repo = await Repository.init(dir);

  try {
    await Bun.write(join(dir, "real", "target.txt"), "hello");
    await symlink("real/target.txt", join(dir, "link.txt"));

    const status = await repo.statusDetailed();
    expect(status.untracked).toEqual(["link.txt", "real/target.txt"]);

    await repo.add(["."]);
    const c1 = (await repo.commit("add symlink"))!;
    const treeHash = (await readCommit(repo.ovc, c1)).treeHash;
    const entries = await readTree(repo.ovc, treeHash);
    expect(entries.find((e) => e.name === "link.txt")?.mode).toBe(SYMLINK_MODE);

    // restoring the tree elsewhere re-creates a real symlink, not a copy of the target's content
    await mkdir(restoreDir, { recursive: true });
    await repo.restoreTree(treeHash, restoreDir);
    const st = await lstat(join(restoreDir, "link.txt"));
    expect(st.isSymbolicLink()).toBe(true);
    expect(await readlink(join(restoreDir, "link.txt"))).toBe("real/target.txt");

    // deleting the symlink and forcing it back (writeFiles path, not restoreTree) restores it the same way
    await rm(join(dir, "link.txt"));
    await repo.applyTree(treeHash, treeHash, { restore: ["link.txt"], force: true });
    const st2 = await lstat(join(dir, "link.txt"));
    expect(st2.isSymbolicLink()).toBe(true);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await rm(restoreDir, { recursive: true, force: true });
  }
});
