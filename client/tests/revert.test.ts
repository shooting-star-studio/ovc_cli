import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readCommit } from "@ovc/shared/storage/objects.ts";
import { abort, finishMerge, merge, readOperation, revert } from "@ovc/shared/storage/operation.ts";
import { Repository } from "@ovc/shared/storage/repository.ts";

let repo: Repository;
const read = (p: string) => Bun.file(join(repo.root, p)).text();
const has = (p: string) => Bun.file(join(repo.root, p)).exists();
async function commit(msg: string, files: Record<string, string>) {
  for (const [p, s] of Object.entries(files)) await Bun.write(join(repo.root, p), s);
  await repo.add(["."]);
  return (await repo.commit(msg))!;
}
const clean = async () => expect(await repo.statusDetailed()).toEqual({ staged: [], unstaged: [], untracked: [] });
const done = async (r: Awaited<ReturnType<typeof revert>>) => {
  if (r.status !== "done") throw new Error(r.status);
  return readCommit(repo.ovc, r.commit);
};

beforeEach(async () => {
  repo = await Repository.init(await mkdtemp(join(tmpdir(), "ovc-revert-")));
});
afterEach(() => rm(repo.root, { recursive: true, force: true }));

test("revert undoes one commit and keeps the later ones", async () => {
  await commit("base", { "a.txt": "1\n" });
  const bad = await commit("bad", { "a.txt": "2\n", "new.txt": "x" });
  const later = await commit("later", { "b.txt": "b" });
  const c = await done(await revert(repo, bad));
  expect(c.parents).toEqual([later]);
  expect(c.message).toBe(`Revert "bad"\n\nThis reverts commit ${bad}.`);
  expect(await read("a.txt")).toBe("1\n");
  expect(await has("new.txt")).toBe(false);
  expect(await read("b.txt")).toBe("b");
  await clean();
  await expect(revert(repo, bad)).rejects.toThrow("already gone");
});

test("revert with a conflict: abort restores, ovc commit finishes", async () => {
  await commit("base", { "a.txt": "1\n" });
  const bad = await commit("bad", { "a.txt": "2\n" });
  const later = await commit("later", { "a.txt": "3\n" });
  expect((await revert(repo, bad)).status).toBe("conflict");
  await abort(repo, "revert");
  expect(await read("a.txt")).toBe("3\n");
  await clean();

  await revert(repo, bad);
  const op = (await readOperation(repo))!;
  await expect(finishMerge(repo, op)).rejects.toThrow("conflict markers");
  await Bun.write(join(repo.root, "a.txt"), "1\n");
  const hash = await finishMerge(repo, (await readOperation(repo))!);
  expect((await readCommit(repo.ovc, hash)).parents).toEqual([later]);
  expect(await readOperation(repo)).toBeNull();
});

test("revert of a merge commit needs -m", async () => {
  await commit("base", { "a.txt": "a" });
  await repo.createBranch("feature");
  await repo.checkout("feature");
  await commit("feature", { "f.txt": "f" });
  await repo.checkout("main");
  await commit("main", { "m.txt": "m" });
  const r = await merge(repo, "feature");
  if (r.status !== "done") throw new Error(r.status);
  await expect(revert(repo, r.commit)).rejects.toThrow("merge commit");
  await done(await revert(repo, r.commit, { mainline: 1 }));
  expect(await has("f.txt")).toBe(false);
  expect(await has("m.txt")).toBe(true);
  await clean();
});

test("revert of the first commit, and of an unknown revision", async () => {
  const first = await commit("first", { "a.txt": "a" });
  await commit("second", { "b.txt": "b" });
  await done(await revert(repo, first));
  expect(await has("a.txt")).toBe(false);
  expect(await has("b.txt")).toBe(true);
  await expect(revert(repo, "ffffffff")).rejects.toThrow("unknown revision");
});
