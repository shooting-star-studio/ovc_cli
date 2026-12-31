import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { inflateRawSync } from "node:zlib";
import { EMPTY_HASH, isHash, sha256 } from "../core/hash.ts";
import { ancestors } from "../core/merge.ts";
import { treeHash, type Entry } from "../core/merkle.ts";
import { hasObject, objPath, parentsOf, readCommit, readCompressed, readTree, writeCompressed, writeRaw } from "./objects.ts";
import { authHeaders, httpFailure } from "../core/auth-token.ts";
import type { Me } from "../core/remote-client.ts";

/**
 * A repository as these functions need it: a Repository, or just the path of its .ovc folder. The
 * daemon passes the path: it runs under Node, where Repository (which uses Bun APIs) can't be used.
 */
export type RepoRef = string | { ovc: string };
const ovcOf = (repo: RepoRef) => (typeof repo === "string" ? repo : repo.ovc);

/**
 * How far a push or pull has got, for the CLI's progress line. `total` is unset while the end isn't
 * known yet (commits and trees are found by walking history). `bytes` are stored (compressed) bytes.
 */
export type Progress = {
  phase: "count" | "check" | "upload" | "commits" | "trees" | "files";
  done: number;
  total?: number;
  bytes?: number;
  totalBytes?: number;
};

/**
 * Per-call options for talking to a server. `token` overrides the saved one (the CLI passes OVC_TOKEN).
 * `onProgress` is called as work finishes; it must not throw.
 */
export type SyncOptions = { token?: string; onProgress?: (p: Progress) => void };

/** Headers that authenticate a request to `url`: the given token, else the one saved for that server. */
const headersFor = (url: string, token?: string): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : authHeaders(url);

/**
 * Upload batch size, as base64 bytes: well under Cloudflare's 100MB request limit, and small enough
 * that a slow uplink finishes one before ingress-nginx's 60s client_body_timeout.
 */
export const UPLOAD_BATCH_BYTES = 8 * 1024 * 1024;

/** Statuses a proxy returns when a request stalled or the upstream blinked: worth resending. */
const RETRY_STATUS = new Set([408, 502, 503, 504]);
const UPLOAD_ATTEMPTS = 3;

/** GET with the token for `url`'s server. */
const get = (url: string, token?: string) => fetch(url, { headers: headersFor(url, token) });

/** One object's bytes, as the server stores them uncompressed. A mount downloads file contents with it; the caller checks the hash. */
export async function fetchObject(remoteUrl: string, hash: string, token?: string): Promise<Uint8Array> {
  const res = await get(`${remoteUrl.replace(/\/+$/, "")}/api/objects/${hash}`, token);
  if (!res.ok) throw httpFailure(`fetching object ${hash} failed`, remoteUrl, res.status);
  return new Uint8Array(await res.arrayBuffer());
}

/** Asks `origin`'s server who `token` belongs to: `ovc login` checks a token with this before saving it. */
export async function whoami(origin: string, token: string): Promise<Me> {
  const res = await fetch(`${origin}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw new Error("the server rejected this token (wrong, expired or revoked)");
  if (!res.ok) throw new Error(`${origin}/auth/me failed: HTTP ${res.status}; is this an ovc server?`);
  return (await res.json()) as Me;
}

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

// ------------------------------------------------------------------ batch download

/** Most objects one POST /api/objects/batch may ask for (the server's limit). */
const BATCH_OBJECTS = 1000;
/** Batch requests in flight at once. */
const BATCH_PARALLEL = 4;
/** Length the server sends for an object it doesn't have. */
const BATCH_MISSING = 0xffffffff;

/** Runs `fn` over `items` with at most `limit` in flight; results in input order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

/** The hashes in `hashes` that aren't stored locally (EMPTY_HASH never is: it is never fetched). */
async function notStored(ovc: string, hashes: Iterable<string>): Promise<string[]> {
  const list = [...new Set(hashes)].filter((h) => h !== EMPTY_HASH);
  const have = await mapLimit(list, 32, (h) => hasObject(ovc, h));
  return list.filter((_, i) => !have[i]);
}

/** Servers without POST /api/objects/batch (older than this client): objects come one per request. */
const noBatch = new Set<string>();

/**
 * One POST /api/objects/batch. Returns each object the server sent (null: it doesn't have it),
 * or null when the server has no batch endpoint.
 */
async function postBatch(
  remoteUrl: string,
  body: { hashes: string[]; ancestors?: boolean; stop?: string[] },
  token?: string,
): Promise<Map<string, Uint8Array<ArrayBuffer> | null> | null> {
  const base = remoteUrl.replace(/\/+$/, "");
  if (noBatch.has(base)) return null;
  const res = await postJson(`${base}/api/objects/batch`, body, token);
  // an unknown route is a plain-text 404; a missing repository is a JSON one
  if (res.status === 404 && (await res.clone().text()) === "Not Found") {
    noBatch.add(base);
    return null;
  }
  if (!res.ok) throw httpFailure("fetching objects failed", remoteUrl, res.status, await errorOf(res));
  const buf = new Uint8Array(await res.arrayBuffer());
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const out = new Map<string, Uint8Array<ArrayBuffer> | null>();
  for (let at = 0; at < buf.length; ) {
    if (at + 36 > buf.length) throw new Error("object batch from the server is truncated");
    const hash = Buffer.from(buf.subarray(at, at + 32)).toString("hex");
    const len = view.getUint32(at + 32);
    at += 36;
    if (len === BATCH_MISSING) {
      out.set(hash, null);
      continue;
    }
    if (at + len > buf.length) throw new Error("object batch from the server is truncated");
    out.set(hash, buf.slice(at, at + len));
    at += len;
  }
  return out;
}

/**
 * Fetches the stored (deflated) bytes of every object in `hashes`, BATCH_OBJECTS per request and
 * BATCH_PARALLEL requests at a time. Null when the server has no batch endpoint.
 * The caller checks each object against its hash.
 */
async function fetchCompressed(
  remoteUrl: string,
  hashes: string[],
  token?: string,
  opts: { chunk?: number; onBatch?: (got: Map<string, Uint8Array | null>) => void } = {},
) {
  const out = new Map<string, Uint8Array<ArrayBuffer>>();
  const size = opts.chunk ?? BATCH_OBJECTS;
  for (let todo = hashes; todo.length; ) {
    const chunks: string[][] = [];
    for (let i = 0; i < todo.length; i += size) chunks.push(todo.slice(i, i + size));
    const results = await mapLimit(chunks, BATCH_PARALLEL, async (c) => {
      const got = await postBatch(remoteUrl, { hashes: c }, token);
      if (got) opts.onBatch?.(got);
      return got;
    });
    for (const got of results) {
      if (!got) return null;
      for (const [h, data] of got) {
        if (!data) throw new Error(`object ${h} is not on the server`);
        out.set(h, data);
      }
    }
    // a response that hit the server's size cap ends early: ask again for the rest
    const rest = todo.filter((h) => !out.has(h));
    if (rest.length === todo.length) throw new Error("the server sent none of the requested objects");
    todo = rest;
  }
  return out;
}

const inflate = (compressed: Uint8Array) => new Uint8Array(inflateRawSync(compressed));
const decodeJson = (raw: Uint8Array) => JSON.parse(new TextDecoder().decode(raw));

/** Commits the local branches point at: the server needn't send them or anything behind them. */
async function localHeads(ovc: string): Promise<string[]> {
  const dir = join(ovc, "refs", "heads");
  const names = await readdir(dir, { recursive: true }).catch(() => [] as string[]);
  const heads = await Promise.all(names.map((n) => readFile(join(dir, n), "utf8").then((s) => s.trim(), () => "")));
  return [...new Set(heads.filter(isHash))].slice(0, 100);
}

export type PushResult ={ pushed: boolean; message: string; objectsCount?: number; batches?: number };

/** Most base64 bytes one piece of a streamed upload holds: progress moves at least this often. */
const UPLOAD_PIECE = 64 * 1024;

type UploadObject = { hash: string; data: string; stored: number };

/**
 * The JSON body of POST /upload-objects, `{"objects":[{"hash","data"}...]}`, as a stream of pieces.
 * fetch pulls a piece only when the socket has taken the last one, so `onSent` follows what has
 * left the machine (give or take the socket buffer). `last` is true on the final piece of an object.
 */
function uploadBody(
  objects: UploadObject[],
  onSent: (o: UploadObject, piece: number, last: boolean) => void,
): ReadableStream<Uint8Array> {
  const enc = new TextEncoder();
  let i = 0;
  let at = 0; // offset into objects[i].data
  return new ReadableStream<Uint8Array>(
    {
      pull(ctrl) {
        if (i === objects.length) {
          ctrl.enqueue(enc.encode(objects.length ? "]}" : '{"objects":[]}'));
          ctrl.close();
          return;
        }
        const o = objects[i]!;
        const head = at === 0 ? `${i ? "," : '{"objects":['}{"hash":"${o.hash}","data":"` : "";
        const piece = o.data.slice(at, at + UPLOAD_PIECE);
        at += piece.length;
        const last = at >= o.data.length;
        ctrl.enqueue(enc.encode(head + piece + (last ? '"}' : "")));
        if (last) (i++, (at = 0));
        onSent(o, piece.length, last);
      },
    },
    { highWaterMark: 0 },
  );
}

/**
 * POST with a body from `makeBody`, resent on network errors and RETRY_STATUS with a growing pause.
 * Each attempt gets a fresh body (a stream can be read once). Only for idempotent requests: object
 * uploads are content-addressed, so a resent batch the server half-stored is harmless.
 */
async function postWithRetry(url: string, makeBody: () => ReadableStream<Uint8Array>, token?: string): Promise<Response> {
  for (let attempt = 1; ; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headersFor(url, token) },
        body: makeBody(),
        duplex: "half", // Node's fetch needs this for a stream body
      } as RequestInit);
      if (res.ok || !RETRY_STATUS.has(res.status) || attempt === UPLOAD_ATTEMPTS) return res;
    } catch (e) {
      if (attempt === UPLOAD_ATTEMPTS) throw e;
    }
    await new Promise((r) => setTimeout(r, 1000 * attempt));
  }
}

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
  const report = opts.onProgress ?? (() => {});
  const api = `${remoteUrl.replace(/\/+$/, "")}/api/sync`;

  // 1. Where is the remote branch now?
  const refRes = await get(`${api}/ref?branch=${encodeURIComponent(branch)}`, token);
  if (!refRes.ok) throw httpFailure("Remote ref check failed", remoteUrl, refRes.status, await errorOf(refRes));
  const { commit: remoteCommit } = (await refRes.json()) as { commit: string | null };
  if (remoteCommit === localCommit) return { pushed: false, message: "Everything up-to-date" };

  // 2. Ask which of our new objects the server lacks
  const hashes = await collectReachableObjects(ovc, localCommit, remoteCommit);
  report({ phase: "count", done: hashes.size, total: hashes.size });
  const checkRes = await postJson(`${api}/check-objects`, { hashes: [...hashes] }, token);
  if (!checkRes.ok) throw httpFailure("Object negotiation failed", remoteUrl, checkRes.status, await errorOf(checkRes));
  const { missing } = (await checkRes.json()) as { missing: string[] };
  report({ phase: "check", done: missing.length, total: hashes.size });
  // stored sizes, for the byte count: what's uploaded is these bytes as base64
  const sizes = await mapLimit(missing, 32, (h) => stat(objPath(ovc, h)).then((st) => st.size, () => 0));
  const totalBytes = sizes.reduce((a, b) => a + b, 0);
  // objects and stored bytes that have gone out, counted as the request body streams
  let sent = 0;
  let sentBytes = 0;
  const uploadProgress = (partial = 0) =>
    report({ phase: "upload", done: sent, total: missing.length, bytes: sentBytes + partial, totalBytes });
  uploadProgress();

  // 3. Upload them as base64 of the stored (compressed) bytes, in batches of ~8MB
  const limit = opts.batchBytes ?? UPLOAD_BATCH_BYTES;
  let batch: UploadObject[] = [];
  let batchBytes = 0;
  let batchStored = 0;
  let batches = 0;
  const flush = async () => {
    if (!batch.length) return;
    const [startSent, startBytes] = [sent, sentBytes];
    const makeBody = () => {
      // a resent batch counts from its start again
      [sent, sentBytes] = [startSent, startBytes];
      let partial = 0; // base64 bytes of the object being sent
      return uploadBody(batch, (o, piece, last) => {
        if (last) (sent++, (sentBytes += o.stored), (partial = 0));
        else partial += piece;
        uploadProgress(Math.min(o.stored, Math.floor((partial * 3) / 4)));
      });
    };
    const uploadRes = await postWithRetry(`${api}/upload-objects`, makeBody, token);
    if (!uploadRes.ok) throw httpFailure("Object upload failed", remoteUrl, uploadRes.status, await errorOf(uploadRes));
    [sent, sentBytes] = [startSent + batch.length, startBytes + batchStored];
    batch = [];
    batchBytes = 0;
    batchStored = 0;
    batches++;
    uploadProgress();
  };
  for (const hash of missing) {
    const raw = await readCompressed(ovc, hash);
    const data = Buffer.from(raw).toString("base64");
    if (batchBytes + data.length > limit) await flush();
    batch.push({ hash, data, stored: raw.length });
    batchBytes += data.length;
    batchStored += raw.length;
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
  const todo = await notStored(ovc, hashes); // readBlob knows the empty file
  if (!todo.length) return 0;
  const report = opts.onProgress ?? (() => {});
  let done = 0;
  let bytes = 0;
  report({ phase: "files", done, total: todo.length, bytes });
  // with progress on, ~20 smaller requests instead of one per 1000 files, so the percentage moves
  const chunk = opts.onProgress ? Math.min(BATCH_OBJECTS, Math.max(50, Math.ceil(todo.length / 20))) : undefined;
  const got = await fetchCompressed(remoteUrl, todo, opts.token, {
    chunk,
    onBatch: (batch) => {
      for (const data of batch.values()) if (data) (done++, (bytes += data.length));
      report({ phase: "files", done: Math.min(done, todo.length), total: todo.length, bytes });
    },
  });
  if (!got) return fetchBlobsOneByOne(ovc, remoteUrl, todo, opts.token, report);
  await mapLimit(todo, 16, async (hash) => {
    const data = got.get(hash)!;
    if (sha256(inflate(data)) !== hash) throw new Error(`blob ${hash} does not match its hash`);
    await writeCompressed(ovc, hash, data);
  });
  return todo.length;
}

/** fetchBlobs against a server without the batch endpoint: one request per blob. */
async function fetchBlobsOneByOne(
  ovc: string,
  remoteUrl: string,
  hashes: string[],
  token?: string,
  report: (p: Progress) => void = () => {},
) {
  const base = remoteUrl.replace(/\/+$/, "");
  let received = 0;
  for (const [i, hash] of hashes.entries()) {
    const res = await get(`${base}/api/objects/${hash}`, token);
    if (!res.ok) throw httpFailure(`fetching blob ${hash} failed`, remoteUrl, res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (sha256(bytes) !== hash) throw new Error(`blob ${hash} does not match its hash`);
    await writeRaw(ovc, hash, bytes);
    report({ phase: "files", done: i + 1, total: hashes.length, bytes: (received += bytes.length) });
  }
  return hashes.length;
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

type FetchedCommit = { bytes: Uint8Array<ArrayBuffer>; compressed?: Uint8Array<ArrayBuffer>; treeHash: string; parents: string[] };

/**
 * Downloads `branch`'s commits and trees from the remote, but no blobs: a mount fetches file
 * contents lazily (like git's `--filter=blob:none`). Returns the commit the branch points to.
 * Every object is checked against its hash, so the server can't hand back different content.
 */
export async function fetchHistory(repo: RepoRef, remoteUrl: string, branch = "main", opts: SyncOptions = {}): Promise<string> {
  const ovc = ovcOf(repo);
  const { token } = opts;
  const base = remoteUrl.replace(/\/+$/, "");
  const refRes = await get(`${base}/api/sync/ref?branch=${encodeURIComponent(branch)}`, token);
  if (!refRes.ok) throw httpFailure("Remote ref check failed", remoteUrl, refRes.status, await errorOf(refRes));
  const { commit } = (await refRes.json()) as { commit: string | null };
  if (!commit) throw new Error(`remote has no commits on branch '${branch}'`);
  if (await hasObject(ovc, commit)) return commit; // a stored commit always has its whole history

  const report = opts.onProgress ?? (() => {});
  const commits = await fetchCommitsBatched(ovc, remoteUrl, commit, token, (n) => report({ phase: "commits", done: n }));
  if (!commits) return fetchHistoryOneByOne(ovc, remoteUrl, commit, token);
  report({ phase: "commits", done: commits.size, total: commits.size });
  const trees = await fetchTreesBatched(ovc, remoteUrl, [...commits.values()].map((c) => c.treeHash), token, (n) =>
    report({ phase: "trees", done: n }),
  );
  if (!trees) return fetchHistoryOneByOne(ovc, remoteUrl, commit, token);
  report({ phase: "trees", done: trees.size, total: trees.size });

  // children are stored before their parent, so an interrupted fetch never leaves a tree with missing subtrees
  const storedTrees = new Set<string>();
  const storeTree = async (hash: string): Promise<void> => {
    const t = trees.get(hash);
    if (!t || storedTrees.has(hash)) return; // not fetched: stored already, or the empty tree
    storedTrees.add(hash);
    for (const e of t.entries) if (e.type === "tree") await storeTree(e.hash);
    await writeCompressed(ovc, hash, t.compressed);
  };
  await storeCommits(ovc, commit, commits, storeTree);
  return commit;
}

/**
 * Stores `fetched` commits parents-first, each after its tree: a stored commit always has its whole
 * history, so an interrupted fetch can't make the next one stop early.
 */
async function storeCommits(
  ovc: string,
  head: string,
  fetched: Map<string, FetchedCommit>,
  storeTree: (hash: string) => Promise<void>,
) {
  // iterative post-order (parents before children): history can be thousands of commits deep
  const stored = new Set<string>();
  for (const stack: [string, boolean][] = [[head, false]]; stack.length; ) {
    const [h, parentsDone] = stack.pop()!;
    const c = fetched.get(h);
    if (!c || stored.has(h)) continue;
    if (!parentsDone) {
      stack.push([h, true], ...c.parents.map((p): [string, boolean] => [p, false]));
      continue;
    }
    stored.add(h);
    await storeTree(c.treeHash);
    if (c.compressed) await writeCompressed(ovc, h, c.compressed);
    else await writeRaw(ovc, h, c.bytes);
  }
}

/**
 * The commits behind `head` that aren't stored locally, asking the server for whole stretches of
 * history at a time. Null when the server has no batch endpoint.
 */
async function fetchCommitsBatched(
  ovc: string,
  remoteUrl: string,
  head: string,
  token?: string,
  onCount: (n: number) => void = () => {},
) {
  const stop = await localHeads(ovc);
  const fetched = new Map<string, FetchedCommit>();
  for (let want = [head]; want.length; ) {
    const got = await postBatch(remoteUrl, { hashes: want.slice(0, BATCH_OBJECTS), ancestors: true, stop }, token);
    if (!got) return null;
    let added = 0;
    for (const [h, data] of got) {
      if (fetched.has(h)) continue;
      if (!data) throw new Error(`commit ${h} is not on the server`);
      const bytes = inflate(data);
      if (sha256(bytes) !== h) throw new Error(`object ${h} does not match its hash`);
      const json = decodeJson(bytes);
      fetched.set(h, { bytes, compressed: data, treeHash: json.treeHash, parents: parentsOf(json) });
      added++;
    }
    if (!added) throw new Error("the server sent none of the requested commits");
    onCount(fetched.size);
    const parents = [...fetched.values()].flatMap((c) => c.parents).filter((p) => !fetched.has(p));
    want = await notStored(ovc, parents);
  }
  return fetched;
}

/**
 * Every tree under `roots` that isn't stored locally, one directory level at a time.
 * Null when the server has no batch endpoint.
 */
async function fetchTreesBatched(
  ovc: string,
  remoteUrl: string,
  roots: string[],
  token?: string,
  onCount: (n: number) => void = () => {},
) {
  const trees = new Map<string, { compressed: Uint8Array<ArrayBuffer>; entries: Entry[] }>();
  for (let level = await notStored(ovc, roots); level.length; ) {
    const got = await fetchCompressed(remoteUrl, level, token);
    if (!got) return null;
    const children: string[] = [];
    for (const h of level) {
      const compressed = got.get(h)!;
      const json = decodeJson(inflate(compressed));
      if (json?.type !== "tree" || !Array.isArray(json.entries) || treeHash(json.entries) !== h) {
        throw new Error(`object ${h} does not match its hash`);
      }
      trees.set(h, { compressed, entries: json.entries });
      for (const e of json.entries as Entry[]) if (e.type === "tree" && !trees.has(e.hash)) children.push(e.hash);
    }
    onCount(trees.size);
    level = (await notStored(ovc, children)).filter((h) => !trees.has(h));
  }
  return trees;
}

/** fetchHistory against a server without the batch endpoint: one request per object. */
async function fetchHistoryOneByOne(ovc: string, remoteUrl: string, commit: string, token?: string): Promise<string> {
  const base = remoteUrl.replace(/\/+$/, "");
  const getObject = async (hash: string, hashOf: (bytes: Uint8Array, json: any) => string) => {
    const res = await get(`${base}/api/objects/${hash}`, token);
    if (!res.ok) throw httpFailure(`fetching object ${hash} failed`, remoteUrl, res.status);
    const bytes = new Uint8Array(await res.arrayBuffer());
    const json = decodeJson(bytes);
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
  const fetched = new Map<string, FetchedCommit>();
  for (const queue = [commit]; queue.length; ) {
    const h = queue.pop()!;
    if (fetched.has(h) || (await hasObject(ovc, h))) continue;
    const { bytes, json } = await getObject(h, (b) => sha256(b));
    const parents = parentsOf(json);
    fetched.set(h, { bytes, treeHash: json.treeHash, parents });
    queue.push(...parents);
  }
  await storeCommits(ovc, commit, fetched, getTree);
  return commit;
}
