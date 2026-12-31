import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Repository } from "@ovc/shared/storage/repository.ts";

test(".ovcignore hides untracked files; tracked ones stay until untracked", async () => {
  const dir = await mkdtemp(join(tmpdir(), "ovc-ignore-test-"));
  const repo = await Repository.init(dir);
  try {
    await Bun.write(join(dir, "conf/kept.env"), "1");
    await repo.add(["."]);
    await repo.commit("first");

    await Bun.write(join(dir, "conf/new.env"), "2");
    await Bun.write(join(dir, "a.log"), "3");
    expect(await repo.ignore(["conf", "*.log"])).toEqual(["conf/kept.env"]);
    await repo.ignore(["*.log"]); // already listed
    expect(await Bun.file(join(dir, ".ovcignore")).text()).toBe("conf\n*.log\n");

    // the tracked file is neither deleted nor frozen; its new neighbours stay hidden
    await Bun.write(join(dir, "conf/kept.env"), "changed");
    await repo.add(["."]);
    expect((await repo.statusDetailed()).staged).toEqual([
      { path: ".ovcignore", status: "ADDED" },
      { path: "conf/kept.env", status: "MODIFIED" },
    ]);
    await repo.commit("rules");

    expect(await repo.untrack(["conf"])).toEqual(["conf/kept.env"]);
    await repo.add(["."]);
    const status = await repo.statusDetailed();
    expect(status.staged.map((c) => c.status)).toEqual(["DELETED"]);
    expect(status.untracked).toEqual([]);
    expect(await Bun.file(join(dir, "conf/kept.env")).text()).toBe("changed");
    await expect(repo.untrack(["a.log"])).rejects.toThrow("did not match");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
