import { EMPTY_HASH, sha256 } from "../core/hash.ts";
import { ancestors } from "../core/merge.ts";
import { treeHash, type Entry } from "../core/merkle.ts";
import { hasObject, parentsOf, readCommit, readCompressed, readTree, writeRaw } from "./objects.ts";
import { authHeaders, httpFailure } from "../core/auth-token.ts";

/**
 * A repository as these functions need it: a Repository, or just the path of its .ovc folder. The
 * daemon passes the path: it runs under Node, where Repository (which uses Bun APIs) can't be used.
 */
export type RepoRef = string | { ovc: string };
const ovcOf = (repo: RepoRef) => (typeof repo === "string" ? repo : repo.ovc);

/** Per-call options for talking to a server. `token` overrides the saved one (the CLI passes OVC_TOKEN). */
export type SyncOptions = { token?: string };

/** Headers that authenticate a request to `url`: the given token, else the one saved for that server. */
const headersFor = (url: string, token?: string): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : authHeaders(url);

/** Upload batch size, as base64 bytes: well under Cloudflare's 100MB request limit. */
export const UPLOAD_BATCH_BYTES = 20 * 1024 * 1024;

/** GET with the token for `url`'s server. */
const get = (url: string, token?: string) => fetch(url, { headers: headersFor(url, token) });

/** The server's `{ error }` message, if it sent one. */
const errorOf = async (res: Response) =>
  ((await res.json().catch(() => null)) as { error?: string } | null)?.error;

/** True when `ancestor` is null (empty branch) or is `commit` or reachable through any of its parents. */
export async function hasAncestor(ovc: string, commit: string, ancestor: string | null): Promise<boolean> {
  if (ancestor === null) return true;
  const seen = new Set<string>();
  for (const queue = [commit]; queue.length; ) {
    const h = queue.pop()!;
    if (h === ancestor) return true;
    if (seen.has(h)) continue;
    seen.add(h);
    queue.push(...(await readCommit(ovc, h)).parents);
  }
  return false;
}

/** Every commit, tree and blob reachable from `commitHash`, stopping at `stopAtCommit`. */
export async function collectReachableObjects(
  repo: RepoRef,
  commitHash: string,
  stopAtCommit?: string | null,
): Promise<Set<string>> {
  const ovc = ovcOf(repo);
  const hashes = new Set<string>();

  async function walkTree(treeHash: string) {
    if (hashes.has(treeHash)) return;
    hashes.add(treeHash);
    for (const e of await readTree(ovc, treeHash)) {
      // walkTree adds a subtree itself; adding it here first made it return before reading it
      if (e.type === "tree") await walkTree(e.hash);
      else hashes.add(e.hash);
    }
  }

  // a merge commit's second parent may not lead through `stopAtCommit`, so skip everything it reaches
  const load = (h: string) => readCommit(ovc, h);
  // a remote commit we don't have means the push will be refused anyway; send everything like before
  const known = stopAtCommit && (await hasObject(ovc, stopAtCommit));
  const remote = known ? await ancestors(stopAtCommit, load) : new Set<string>();
  for (const queue = [commitHash]; queue.length; ) {
    const cur = queue.pop()!;
    if (remote.has(cur) || hashes.has(cur)) continue;
    hashes.add(cur);
    const commit = await load(cur);
    await walkTree(commit.treeHash);
    queue.push(...commit.parents);
  }
  return hashes;
}

const postJson = (url: string, body: unknown, token?: string) =>
  fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headersFor(url, token) },
    body: JSON.stringify(body),
  });

export type PushResult = { pushed: boolean; message: string; objectsCount?: number; batches?: number };

/**
 * Pushes `commit` (default: the repository's HEAD commit) to `branch` on the remote. Given only an
 * .ovc path, pass `commit`: there is no Repository to read HEAD from.
 */
export async function push(
  repo: RepoRef | { ovc: string; headCommit(): Promise<string | null> },
  remoteUrl: string,
  branch = "main",
  opts: SyncOptions & { batchBytes?: number; commit?: string | null } = {},
): Promise<PushResult> {
  const ovc = ovcOf(repo);
  const localCommit =
    opts.commit !== undefined ? opts.commit : typeof repo !== "string" && "headCommit" in repo ? await repo.headCommit() : null;
  if (!localCommit) throw new Error("No commits to push. Make a commit first.");
  const { token } = opts;
  const api = `${remoteUrl.replace(/\/+$/, "")}/api/sync`;

  // 1. Where is the remote branch now?
  const refRes = await get(`${api}/ref?branch=${encodeURIComponent(branch)}`, token);
  if (!refRes.ok) throw httpFailure("Remote ref check failed", remoteUrl, refRes.status, await errorOf(refRes));
  const { commit: remoteCommit } = (await refRes.json()) as { commit: string | null };
  if (remoteCommit === localCommit) return { pushed: false, message: "Everything up-to-date" };

  // 2. Ask which of our new objects the server lacks
  const hashes = await collectReachableObjects(ovc, localCommit, remoteCommit);
  const checkRes = await postJson(`${api}/check-objects`, { hashes: [...hashes] }, token);
  if (!checkRes.ok) throw httpFailure("Object negotiation failed", remoteUrl, checkRes.status, await errorOf(checkRes));
  const { missing } = (await checkRes.json()) as { missing: string[] };

  // 3. Upload them as base64 of the stored (compressed) bytes, in batches of ~20MB
  const limit = opts.batchBytes ?? UPLOAD_BATCH_BYTES;
  let batch: { hash: string; data: string }[] = [];
  let batchBytes = 0;
  let batches = 0;
  const flush = async () => {
    if (!batch.length) return;
    const uploadRes = await postJson(`${api}/upload-objects`, { objects: batch }, token);
    if (!uploadRes.ok) throw httpFailure("Object upload failed", remoteUrl, uploadRes.status, await errorOf(uploadRes));
    batch = [];
    batchBytes = 0;
    batches++;
  };
  for (const hash of missing) {
    const data = Buffer.from(await readCompressed(ovc, hash)).toString("base64");
    if (batchBytes + data.length > limit) await flush();
    batch.push({ hash, data });
    batchBytes += data.length;
  }
  await flush();

  // 4. Move the remote branch
  const updateRes = await postJson(
    `${api}/update-ref`,
    { branch, commit: localCommit, expectedOldCommit: remoteCommit },
    token,
  );
  if (!updateRes.ok) {
    const err = await errorOf(updateRes);
    if (updateRes.status === 409) throw new Error(`Remote ref update rejected: ${err}`);
    throw httpFailure("Remote ref update rejected", remoteUrl, updateRes.status, err);
  }

  return {
    pushed: true,
    message: `Pushed [${localCommit.slice(0, 7)}] to ${branch}`,
    objectsCount: missing.length,
    batches,
  };
}

/** Downloads the blobs in `hashes` that aren't stored yet, checking each against its hash. */
export async function fetchBlobs(repo: RepoRef, remoteUrl: string, hashes: string[], opts: SyncOptions = {}): Promise<number> {
  const ovc = ovcOf(repo);
  const base = remoteUrl.replace(/\/+$/, "");
  let fetched = 0;
  for (const hash of new Set(hashes)) {
    if (hash === EMPTY_HASH || (await hasObject(ovc, hash))) continue; // readBlob knows the empty file
    const res = await get(`${base}/api/objects/${hash}`, opts.token);
    if (!res.ok) throw httpFailure(`fetching blob ${hash} failed`, remoteUrl, res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (sha256(bytes) !== hash) throw new Error(`blob ${hash} does not match its hash`);
    await writeRaw(ovc, hash, bytes);
    fetched++;
  }
  return fetched;
}

/** How missing blobs are downloaded during pull, merge and rebase. */
export type BlobDownloader = (ovc: string, remoteUrl: string, hashes: string[]) => Promise<unknown>;
let blobDownloader: BlobDownloader = (ovc, remoteUrl, hashes) => fetchBlobs(ovc, remoteUrl, hashes);

/** Replaces how missing blobs are downloaded: the CLI sends them through the daemon. */
export function setBlobDownloader(download: BlobDownloader) {
  blobDownloader = download;
}

/** Downloads missing blobs the configured way (directly, unless setBlobDownloader changed it). */
export const downloadBlobs = (repo: RepoRef, remoteUrl: string, hashes: string[]) =>
  blobDownloader(ovcOf(repo), remoteUrl, hashes);

/**
 * Downloads `branch`'s commits and trees from the remote, but no blobs: a mount fetches file
 * contents lazily (like git's `--filter=blob:none`). Returns the commit the branch points to.
 */
export async function fetchHistory(repo: RepoRef, remoteUrl: string, branch = "main", opts: SyncOptions = {}): Promise<string> {
  const ovc = ovcOf(repo);
  const { token } = opts;
  const base = remoteUrl.replace(/\/+$/, "");
  const refRes = await get(`${base}/api/sync/ref?branch=${encodeURIComponent(branch)}`, token);
  if (!refRes.ok) throw httpFailure("Remote ref check failed", remoteUrl, refRes.status, await errorOf(refRes));
  const { commit } = (await refRes.json()) as { commit: string | null };
  if (!commit) throw new Error(`remote has no commits on branch '${branch}'`);

  // every object is checked against its hash, so the server can't hand back different content
  const getObject = async (hash: string, hashOf: (bytes: Uint8Array, json: any) => string) => {
    const res = await get(`${base}/api/objects/${hash}`, token);
    if (!res.ok) throw httpFailure(`fetching object ${hash} failed`, remoteUrl, res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const json = JSON.parse(new TextDecoder().decode(bytes));
    if (hashOf(bytes, json) !== hash) throw new Error(`object ${hash} does not match its hash`);
    return { bytes, json };
  };
  // children are stored before their parent, so an interrupted fetch never leaves a tree with missing subtrees
  const getTree = async (hash: string): Promise<void> => {
    if (hash === EMPTY_HASH || (await hasObject(ovc, hash))) return; // readTree knows the empty tree
    const { bytes, json } = await getObject(hash, (_, t: { entries: Entry[] }) => treeHash(t.entries));
    for (const e of json.entries as Entry[]) if (e.type === "tree") await getTree(e.hash);
    await writeRaw(ovc, hash, bytes);
  };
  // download missing commits first, then store them parents-first: a stored commit always has its
  // whole history, so an interrupted fetch can't make the next one stop early
  const fetched = new Map<string, { bytes: Uint8Array<ArrayBuffer>; treeHash: string; parents: string[] }>();
  for (const queue = [commit]; queue.length; ) {
    const h = queue.pop()!;
    if (fetched.has(h) || (await hasObject(ovc, h))) continue;
    const { bytes, json } = await getObject(h, (b) => sha256(b));
    const parents = parentsOf(json);
    fetched.set(h, { bytes, treeHash: json.treeHash, parents });
    queue.push(...parents);
  }
  // iterative post-order (parents before children): history can be thousands of commits deep
  const stored = new Set<string>();
  for (const stack: [string, boolean][] = [[commit, false]]; stack.length; ) {
    const [h, parentsDone] = stack.pop()!;
    const c = fetched.get(h);
    if (!c || stored.has(h)) continue;
    if (!parentsDone) {
      stack.push([h, true], ...c.parents.map((p): [string, boolean] => [p, false]));
      continue;
    }
    stored.add(h);
    await getTree(c.treeHash);
    await writeRaw(ovc, h, c.bytes);
  }
  return commit;
}
