// Imports a git repository's whole history into a new ovc repository: every commit reachable from
// its branches, with authors, dates, messages and merge parents kept. Reads git objects directly
// (no checkout), so files are converted once and unchanged trees are reused.
//
//   bun run client/scripts/import-git.ts <git-repo> <new-ovc-folder> [--branches a,b]
//
// Then push each branch from <new-ovc-folder> with `ovc remote add` and `ovc push origin <branch>`.

import { spawn } from "bun";
import { mkdir, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { sha256 } from "@ovc/shared/core/hash.ts";
import { EXEC_MODE, FILE_MODE, SYMLINK_MODE, TREE_MODE, addTree, type Entry, type Trees } from "@ovc/shared/core/merkle.ts";
import { computeFileChanges } from "@ovc/shared/storage/changes.ts";
import { parsePerson, readTree, writeAtomic, writeBlob, writeCommit, writeTree, type ChangesetV2 } from "@ovc/shared/storage/objects.ts";

const git = async (dir: string, args: string[]) => {
  const p = spawn(["git", "-C", dir, ...args], { stdout: "pipe", stderr: "pipe" });
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  if (code !== 0) throw new Error(`git ${args.join(" ")}: ${err.trim()}`);
  return out;
};

/** `git cat-file --batch`: one long-running process that returns any object's raw bytes. */
function catFile(dir: string) {
  const p = spawn(["git", "-C", dir, "cat-file", "--batch"], { stdin: "pipe", stdout: "pipe" });
  const reader = p.stdout.getReader();
  let buf = new Uint8Array(0);
  const fill = async (n: number) => {
    while (buf.length < n) {
      const { value, done } = await reader.read();
      if (done) throw new Error("git cat-file ended early");
      const next = new Uint8Array(buf.length + value.length);
      next.set(buf);
      next.set(value, buf.length);
      buf = next;
    }
  };
  let queue = Promise.resolve();
  const read = (oid: string) => {
    const run = queue.then(async () => {
      p.stdin.write(`${oid}\n`);
      p.stdin.flush();
      let nl = -1;
      while ((nl = buf.indexOf(10)) < 0) await fill(buf.length + 1);
      const header = new TextDecoder().decode(buf.subarray(0, nl));
      const [, type, size] = header.split(" ");
      if (type === undefined || size === undefined) throw new Error(`git cat-file: ${header}`);
      const len = Number(size);
      await fill(nl + 1 + len + 1);
      const body = buf.slice(nl + 1, nl + 1 + len);
      buf = buf.slice(nl + 1 + len + 1);
      return { type, body };
    });
    queue = run.then(() => undefined, () => undefined);
    return run;
  };
  return { read, close: () => { p.stdin.end(); p.kill(); } };
}

/** A git tree object's entries: mode, name and object id. */
function parseGitTree(body: Uint8Array) {
  const out: { mode: string; name: string; oid: string }[] = [];
  const dec = new TextDecoder();
  let i = 0;
  while (i < body.length) {
    const sp = body.indexOf(32, i);
    const nul = body.indexOf(0, sp);
    const mode = dec.decode(body.subarray(i, sp));
    const name = dec.decode(body.subarray(sp + 1, nul));
    const oid = Buffer.from(body.subarray(nul + 1, nul + 21)).toString("hex");
    out.push({ mode, name, oid });
    i = nul + 21;
  }
  return out;
}

/** A git commit object's header fields and message. Signatures and other headers are dropped. */
function parseGitCommit(body: Uint8Array) {
  const text = new TextDecoder().decode(body);
  const split = text.indexOf("\n\n");
  const head = split < 0 ? text : text.slice(0, split);
  const message = split < 0 ? "" : text.slice(split + 2).replace(/\n$/, "");
  let tree = "";
  const parents: string[] = [];
  let author = "";
  let committer = "";
  for (const line of head.split("\n")) {
    if (line.startsWith("tree ")) tree = line.slice(5);
    else if (line.startsWith("parent ")) parents.push(line.slice(7));
    else if (line.startsWith("author ")) author = line.slice(7);
    else if (line.startsWith("committer ")) committer = line.slice(10);
  }
  return { tree, parents, author, committer, message };
}

/** "Name <email> 1700000000 +0700" → person and milliseconds. */
function personAndTime(s: string) {
  const m = /^(.*>)\s+(\d+)\s+[+-]\d{4}$/.exec(s);
  if (!m) return { person: parsePerson(s), ms: 0 };
  return { person: parsePerson(m[1]!), ms: Number(m[2]) * 1000 };
}

async function main() {
  const args = process.argv.slice(2);
  const only = args.includes("--branches") ? args[args.indexOf("--branches") + 1]!.split(",") : null;
  const [gitDir, outDir] = args.filter((a, i) => !a.startsWith("--") && args[i - 1] !== "--branches");
  if (!gitDir || !outDir) {
    console.error("usage: bun run client/scripts/import-git.ts <git-repo> <new-ovc-folder> [--branches a,b]");
    process.exit(2);
  }
  const root = resolve(outDir);
  if (await stat(join(root, ".ovc")).then(() => true, () => false)) throw new Error(`${root}/.ovc already exists; pick a new folder`);
  const ovc = join(root, ".ovc");
  await mkdir(join(ovc, "refs", "heads"), { recursive: true });

  // branches: refs/heads in a mirror or bare clone, else the clone's origin branches
  let refs = (await git(gitDir, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/heads"])).trim().split("\n").filter(Boolean);
  const remote = (await git(gitDir, ["for-each-ref", "--format=%(refname) %(objectname)", "refs/remotes/origin"])).trim().split("\n").filter(Boolean);
  const heads = new Map<string, string>();
  for (const r of [...remote.filter((l) => !l.startsWith("refs/remotes/origin/HEAD ")), ...refs]) {
    const [name, oid] = r.split(" ");
    heads.set(name!.replace(/^refs\/(heads|remotes\/origin)\//, ""), oid!);
  }
  if (only) for (const b of [...heads.keys()]) if (!only.includes(b)) heads.delete(b);
  if (!heads.size) throw new Error("no branches to import");

  // every commit reachable from them, parents before children
  const order = (await git(gitDir, ["rev-list", "--topo-order", "--reverse", ...new Set(heads.values())])).trim().split("\n").filter(Boolean);
  console.log(`${heads.size} branches, ${order.length} commits`);

  const cat = catFile(gitDir);
  const blobs = new Map<string, Entry>(); // git blob id + mode → ovc entry (without name)
  const trees = new Map<string, string>(); // git tree id → ovc tree hash
  const commits = new Map<string, string>(); // git commit id → ovc changeset hash
  const loader = (h: string) => readTree(ovc, h);

  const convertTree = async (oid: string): Promise<string> => {
    const done = trees.get(oid);
    if (done) return done;
    const { type, body } = await cat.read(oid);
    if (type !== "tree") throw new Error(`${oid} is a ${type}, not a tree`);
    const entries: Entry[] = [];
    for (const e of parseGitTree(body)) {
      if (e.mode === "160000") continue; // submodule: ovc has no equivalent
      if (e.mode === "40000") {
        entries.push({ name: e.name, type: "tree", hash: await convertTree(e.oid), size: 0, mode: TREE_MODE });
        continue;
      }
      const mode = e.mode === "120000" ? SYMLINK_MODE : e.mode === "100755" ? EXEC_MODE : FILE_MODE;
      const key = `${e.oid}:${mode}`;
      let blob = blobs.get(key);
      if (!blob) {
        const { body: bytes } = await cat.read(e.oid);
        const hash = sha256(bytes);
        await writeBlob(ovc, hash, new Uint8Array(bytes));
        blob = { name: "", type: "blob", hash, size: bytes.length, mode };
        blobs.set(key, blob);
      }
      entries.push({ ...blob, name: e.name });
    }
    const built: Trees = new Map();
    const hash = addTree(built, entries);
    await writeTree(ovc, hash, built.get(hash)!);
    trees.set(oid, hash);
    return hash;
  };

  const started = Date.now();
  for (const [i, oid] of order.entries()) {
    const { body } = await cat.read(oid);
    const g = parseGitCommit(body);
    const treeHash = await convertTree(g.tree);
    const parents = g.parents.map((p) => {
      const h = commits.get(p);
      if (!h) throw new Error(`parent ${p} of ${oid} was not imported first`);
      return h;
    });
    const a = personAndTime(g.author);
    const c = personAndTime(g.committer);
    const firstParentTree = parents.length ? (await readCommitTree(parents[0]!)) : null;
    const changeset: ChangesetV2 = {
      type: "changeset",
      version: 2,
      treeHash,
      parents,
      author: a.person,
      authorDate: a.ms,
      committer: c.person,
      commitDate: c.ms,
      message: g.message,
      fileChanges: await computeFileChanges(firstParentTree, treeHash, loader),
    };
    const hash = await writeCommit(ovc, changeset);
    commits.set(oid, hash);
    commitTrees.set(hash, treeHash);
    if ((i + 1) % 100 === 0 || i === order.length - 1) {
      console.log(`  ${i + 1}/${order.length} commits, ${blobs.size} files, ${Math.round((Date.now() - started) / 1000)}s`);
    }
  }
  cat.close();

  for (const [name, oid] of heads) await writeAtomic(join(ovc, "refs", "heads", name), commits.get(oid)! + "\n");
  const main = heads.has("main") ? "main" : heads.has("master") ? "master" : [...heads.keys()][0]!;
  await writeAtomic(join(ovc, "HEAD"), `ref: refs/heads/${main}\n`);
  console.log(`done: ${root} (HEAD on ${main})`);
}

const commitTrees = new Map<string, string>(); // ovc changeset hash → its tree hash
const readCommitTree = async (hash: string) => commitTrees.get(hash) ?? null;

main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
