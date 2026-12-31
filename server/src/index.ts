import { computeLineDiff, diffTrees, findBlobHash, traceDiffTrees } from "@ovc/shared/core/diff.ts";
import { isHash } from "@ovc/shared/core/hash.ts";
import { flattenTree, type Entry, type TreeLoader } from "@ovc/shared/core/merkle.ts";
import { inflateRawSync } from "node:zlib";
import { parentsOf, type Commit } from "@ovc/shared/storage/objects.ts";
import { Repository } from "@ovc/shared/storage/repository.ts";
import { childPath } from "@ovc/shared/core/util.ts";
import { cloudConfigFromEnv, cloudProvider } from "./store/cloud.ts";
import { fsProvider } from "./store/fs.ts";
import {
  firstParentLog,
  hasAncestor,
  MAX_OBJECT_BYTES,
  NotFound,
  readCommit,
  resolveRev,
  treeLoader,
  validateNewCommits,
  verifyObject,
} from "./store/history.ts";
import type { RepoStore, StoreProvider } from "./store/types.ts";
import { authRoutes, errorResponse } from "./auth/routes.ts";
import { Auth, type Principal } from "./auth/service.ts";
import { actionsApi } from "./actions/api.ts";
import { runnerRoutes } from "./actions/runner.ts";
import { Actions, type RunContext } from "./actions/service.ts";

/** Bumped when the wire format changes; clients compare it via /healthz. */
export const API_VERSION = 2;
const PORT = Number(process.env.PORT || 3000);

type Ctx = {
  req: Request;
  url: URL;
  /** working-copy folder of the legacy single-repo server (working-copy routes only) */
  cwd: string;
  /** path after the repo prefix, e.g. `/api/objects/<hash>` */
  path: string;
  /** the repository this request is for */
  store: () => Promise<RepoStore>;
  /** set when Actions is on: starts the workflows a push triggers */
  onPush?: (push: { branch: string; from: string | null; to: string }) => void;
};
/** `readOnly`: a POST that only reads, so it needs read access instead of write. */
type Route = { method?: "POST"; readOnly?: boolean; handle: (ctx: Ctx) => Promise<Response> };

const badRequest = (error: string) => Response.json({ error }, { status: 400 });

/** Turns any thrown error into a 400 `{ error }` response (404 for a missing repo or object). */
const guarded =
  (handle: Route["handle"]): Route["handle"] =>
  (ctx) =>
    handle(ctx).catch((e) =>
      e instanceof NotFound
        ? Response.json({ error: e.message }, { status: 404 })
        : badRequest((e as Error).message),
    );

/** Tree of the first parent (the one a diff is shown against), or null for a root commit. */
const parentTreeOf = async (store: RepoStore, commit: Commit) =>
  commit.parents[0] ? (await readCommit(store, commit.parents[0])).treeHash : null;

/** Lines of one file's diff sent at most, and of a whole changeset's diff. The rest is counted in `truncated`. */
const MAX_DIFF_FILE_LINES = 3000;
const MAX_DIFF_RESPONSE_LINES = 20_000;
/** Blobs above this are not line-diffed. */
const MAX_DIFF_BLOB_BYTES = 1024 * 1024;

/** A blob's text for diffing: "" when absent, null when binary or too large to diff. */
async function readDiffText(store: RepoStore, blobHash: string | null): Promise<string | null> {
  if (!blobHash) return "";
  const raw = await store.getRaw(blobHash).catch(() => null);
  if (!raw) return "";
  if (raw.byteLength > MAX_DIFF_BLOB_BYTES || raw.subarray(0, 8000).includes(0)) return null;
  const text = new TextDecoder().decode(raw);
  return text.includes("\uFFFD") ? null : text;
}

/** Branch names become ref file paths in fs mode, so only plain path segments are allowed. */
const BRANCH_RE = /^(?!.*(?:^|\/)\.{1,2}(?:\/|$))[A-Za-z0-9._\/-]{1,200}$/;
function branchParam(value: string | null | undefined): string {
  const branch = value || "main";
  if (!BRANCH_RE.test(branch) || branch.startsWith("/") || branch.endsWith("/")) {
    throw new Error(`invalid branch name: ${branch}`);
  }
  return branch;
}

// ------------------------------------------------------------------ history API

async function status({ cwd }: Ctx) {
  try {
    const repo = await Repository.find(cwd);
    const head = await repo.headCommit();
    const headTree = await repo.headTree();
    const work = await repo.workingTree();
    const changes = await diffTrees(headTree, work.hash, repo.loader(work.trees));
    return Response.json({ initialized: true, root: repo.root, head, headTree, workingRoot: work.hash, changes });
  } catch {
    return Response.json({ initialized: false, root: cwd });
  }
}

async function init({ cwd }: Ctx) {
  const repo = await Repository.init(cwd);
  return Response.json({ success: true, ovc: repo.ovc });
}

async function commits({ store: open, url }: Ctx) {
  try {
    const store = await open();
    const refs = await store.listRefs();
    const branchesAt = new Map<string, string[]>();
    for (const [b, h] of refs) branchesAt.set(h, [...(branchesAt.get(h) ?? []), b]);
    const currentBranch = url.searchParams.get("branch") || (await store.defaultBranch());
    const headCommit = currentBranch ? (refs.get(currentBranch) ?? null) : null;
    const limit = Math.min(Number(url.searchParams.get("limit")) || 500, 5000);

    const list = [];
    for await (const [hash, c] of firstParentLog(store, headCommit, limit)) {
      list.push({ hash, ...c, branches: branchesAt.get(hash) || [], isHead: hash === headCommit });
    }
    return Response.json({ commits: list, currentBranch });
  } catch {
    return Response.json({ commits: [], currentBranch: null });
  }
}

async function diff({ store: open, url }: Ctx) {
  const store = await open();
  const rev = url.searchParams.get("commit");
  if (!rev) return badRequest("Missing commit parameter");
  const hash = await resolveRev(store, rev);
  const commit = await readCommit(store, hash);
  const parentTree = await parentTreeOf(store, commit);
  const loader = treeLoader(store);

  const changes = await diffTrees(parentTree, commit.treeHash, loader);
  // One file at a time, and the response capped: a changeset touching hundreds of files would
  // otherwise hold every blob and every line in memory at once and OOM the pod.
  const files = [];
  let linesLeft = MAX_DIFF_RESPONSE_LINES;
  for (const c of changes) {
    const oldBlobHash = await findBlobHash(parentTree, c.path, loader);
    const newBlobHash = await findBlobHash(commit.treeHash, c.path, loader);
    const [oldText, newText] = [await readDiffText(store, oldBlobHash), await readDiffText(store, newBlobHash)];
    const binary = oldText === null || newText === null;
    const hunks = binary ? [] : computeLineDiff(oldText, newText);
    const shown = hunks.slice(0, Math.max(0, Math.min(MAX_DIFF_FILE_LINES, linesLeft)));
    linesLeft -= shown.length;
    files.push({
      path: c.path,
      status: c.status,
      oldBlobHash,
      newBlobHash,
      additions: hunks.filter((h) => h.type === "add").length,
      deletions: hunks.filter((h) => h.type === "del").length,
      binary,
      truncated: hunks.length - shown.length,
      hunks: shown,
    });
  }

  const sum = (key: "additions" | "deletions") => files.reduce((n, f) => n + f[key], 0);
  return Response.json({
    commit: { hash, ...commit },
    summary: { filesCount: files.length, additions: sum("additions"), deletions: sum("deletions") },
    files,
  });
}

async function diffSteps({ store: open, url }: Ctx) {
  const store = await open();
  const hash = await resolveRev(store, url.searchParams.get("commit") || "HEAD");

  const commit = await readCommit(store, hash);
  const parentHash = commit.parents[0] ?? null;
  const parent = parentHash ? await readCommit(store, parentHash) : null;
  const steps = await traceDiffTrees(parent?.treeHash ?? null, commit.treeHash, treeLoader(store));

  return Response.json({
    commit: { hash, ...commit },
    parentCommit: parentHash ? { hash: parentHash, ...parent } : null,
    steps,
  });
}

type TreeNode = {
  name: string;
  type: "blob" | "tree";
  hash: string;
  size?: number;
  status?: string;
  oldHash?: string;
  children?: TreeNode[];
};

/** Tree of a commit (vs. its parent) or of the working copy (vs. HEAD), each node tagged by status. */
async function tree({ cwd, url, store: open, path }: Ctx) {
  const rev = url.searchParams.get("rev");
  let rootHash: string;
  let baseTreeHash: string | null;
  let loader: TreeLoader;

  if (rev) {
    const store = await open();
    const commit = await readCommit(store, await resolveRev(store, rev));
    rootHash = commit.treeHash;
    baseTreeHash = await parentTreeOf(store, commit);
    loader = treeLoader(store);
  } else {
    // the working copy exists only for the legacy single-repo server
    if (path !== url.pathname) return badRequest("rev is required");
    const repo = await Repository.find(cwd);
    const work = await repo.workingTree();
    rootHash = work.hash;
    baseTreeHash = await repo.headTree();
    loader = repo.loader(work.trees);
  }

  const base =
    baseTreeHash && baseTreeHash !== rootHash ? await flattenTree(baseTreeHash, loader) : new Map<string, Entry>();
  const summary = { modified: 0, added: 0, reused: 0 };

  const statusOf = (e: Entry, old: Entry | undefined) => {
    if (!baseTreeHash) return "INITIAL";
    if (!old) {
      summary.added++;
      return "ADDED";
    }
    if (old.hash === e.hash) {
      summary.reused++;
      return "REUSED";
    }
    summary.modified++;
    return "MODIFIED";
  };

  async function build(hash: string, name: string, path: string): Promise<TreeNode> {
    const children = await Promise.all(
      (await loader(hash)).map(async (e): Promise<TreeNode> => {
        const fullPath = childPath(path, e.name);
        const old = baseTreeHash ? base.get(fullPath) : undefined;
        const status = statusOf(e, old);
        const oldHash = old?.hash;
        if (e.type === "tree") return { ...(await build(e.hash, e.name, fullPath)), status, oldHash };
        return { name: e.name, type: "blob", hash: e.hash, size: e.size, status, oldHash };
      }),
    );
    return { name, type: "tree", hash, children };
  }

  return Response.json({ rootHash, baseTreeHash, tree: await build(rootHash, "/", ""), summary });
}

async function commit({ cwd, req }: Ctx) {
  const repo = await Repository.find(cwd);
  const { message } = (await req.json()) as { message?: string };
  if (!message?.trim()) return badRequest("Commit message required");
  const hash = await repo.commit(message.trim());
  return Response.json({ hash, message: hash ? "Committed" : "Nothing to commit" });
}

/** GET /api/refs: every branch with the commit it points at, and the default branch. */
async function refs({ store: open }: Ctx) {
  const store = await open();
  const branches = [...(await store.listRefs())]
    .map(([name, commit]) => ({ name, commit }))
    .sort((a, b) => a.name.localeCompare(b.name));
  return Response.json({ defaultBranch: await store.defaultBranch(), branches });
}

// ------------------------------------------------------------------ sync API (used by `ovc push`)

async function syncRef({ store: open, url }: Ctx) {
  const store = await open();
  const branch = branchParam(url.searchParams.get("branch"));
  return Response.json({ branch, commit: await store.getRef(branch) });
}

async function checkObjects({ store: open, req }: Ctx) {
  const store = await open();
  const { hashes } = (await req.json()) as { hashes: string[] };
  if (!Array.isArray(hashes) || !hashes.every(isHash)) return badRequest("hashes must be object hashes");
  return Response.json({ missing: await store.missing([...new Set(hashes)]) });
}

/** Stores uploaded objects, each checked against its hash first: a client can't plant bad content. */
async function uploadObjects({ store: open, req }: Ctx) {
  const store = await open();
  const { objects } = (await req.json()) as { objects: Array<{ hash: string; data: string }> };
  if (!Array.isArray(objects)) return badRequest("objects must be an array");
  const decoded = objects.map(({ hash, data }) => ({ hash, bytes: new Uint8Array(Buffer.from(String(data), "base64")) }));
  for (const { hash, bytes } of decoded) {
    const err = verifyObject(hash, bytes);
    if (err) return badRequest(err);
  }
  await mapLimit(decoded, 16, ({ hash, bytes }) => store.putCompressed(hash, bytes));
  return Response.json({ success: true, count: objects.length });
}

/** Most objects one POST /api/objects/batch may ask for, or send back. */
export const MAX_BATCH_OBJECTS = 1000;
/** Rough cap on one batch response's size; the first object is always sent, however big. */
export const MAX_BATCH_BYTES = 32 * 1024 * 1024;
/** Length that marks a requested object the server doesn't have. */
export const BATCH_MISSING = 0xffffffff;

/**
 * POST /api/objects/batch `{ hashes, ancestors?, stop? }`: stored (deflated) objects, each as its
 * 32-byte hash, a 4-byte big-endian length (BATCH_MISSING: not stored), then the bytes.
 * Without `ancestors`: the objects in `hashes`, in order. With `ancestors`: `hashes` are commits,
 * and their ancestors follow, breadth first, not past any commit in `stop`. A response that hits
 * the count or size cap ends early; the client asks again for what it still lacks.
 * Pull and clone fetch with it: a few requests instead of one per object.
 */
async function objectsBatch({ store: open, req }: Ctx) {
  const store = await open();
  const body = (await req.json()) as { hashes?: unknown; ancestors?: unknown; stop?: unknown };
  const hashList = (a: unknown): a is string[] => Array.isArray(a) && a.every((h) => typeof h === "string" && isHash(h));
  const { hashes } = body;
  const stop = body.stop ?? [];
  if (!hashList(hashes) || !hashList(stop)) return badRequest("hashes must be object hashes");
  if (hashes.length > MAX_BATCH_OBJECTS) return badRequest(`at most ${MAX_BATCH_OBJECTS} hashes per request`);

  const parts: Uint8Array[] = [];
  let count = 0;
  let size = 0;
  const full = () => count >= MAX_BATCH_OBJECTS || size >= MAX_BATCH_BYTES;
  const add = (hash: string, data: Uint8Array | null) => {
    const head = new Uint8Array(36);
    head.set(Buffer.from(hash, "hex"));
    new DataView(head.buffer).setUint32(32, data ? data.byteLength : BATCH_MISSING);
    parts.push(head);
    if (data) parts.push(data);
    count++;
    size += 36 + (data?.byteLength ?? 0);
  };
  /** Reads `group` in parallel and adds each to the response; returns what was found. */
  const send = async (group: string[]) => {
    const found = await Promise.all(group.map((h) => store.getCompressed(h)));
    group.forEach((h, i) => add(h, found[i] ?? null));
    return found;
  };

  if (!body.ancestors) {
    for (let i = 0; i < hashes.length && !full(); i += 16) await send(hashes.slice(i, i + 16));
  } else {
    const seen = new Set<string>(stop);
    let level = [...new Set(hashes)].filter((h) => !seen.has(h));
    while (level.length && !full()) {
      const next: string[] = [];
      for (let i = 0; i < level.length && !full(); i += 16) {
        const group = level.slice(i, i + 16);
        for (const h of group) seen.add(h);
        const found = await send(group);
        for (const data of found) {
          if (!data) continue;
          const obj = JSON.parse(new TextDecoder().decode(inflateRawSync(data, { maxOutputLength: MAX_OBJECT_BYTES })));
          if (obj?.type === "commit" || obj?.type === "changeset") {
            for (const p of parentsOf(obj)) if (typeof p === "string" && isHash(p) && !seen.has(p)) next.push(p);
          }
        }
      }
      level = [...new Set(next)].filter((h) => !seen.has(h));
    }
  }
  return new Response(Buffer.concat(parts), { headers: { "Content-Type": "application/octet-stream" } });
}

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

async function updateRef({ store: open, req, onPush }: Ctx) {
  const store = await open();
  const body = (await req.json()) as { branch?: string; commit?: string; expectedOldCommit?: string | null };
  const branch = branchParam(body.branch);
  const { commit } = body;
  if (!commit || !isHash(commit) || !(await store.has(commit))) {
    return badRequest(`Commit object ${commit} not found on server`);
  }
  const conflict = () =>
    Response.json({ error: `${branch} has new commits on the server; fetch them first` }, { status: 409 });

  // only fast-forwards: the server's commit must be in the pushed history, or its commits would be lost
  const current = await store.getRef(branch);
  if ((body.expectedOldCommit ?? null) !== current || !(await hasAncestor(store, commit, current))) return conflict();
  const changesets = await validateNewCommits(store, commit, current, store.isKnownCommit?.bind(store));
  // compare-and-swap: of two pushes racing from the same base, exactly one wins
  if (!(await store.casRef(branch, current, commit))) return conflict();
  await store.recordPush?.({ branch, from: current, to: commit, changesets });
  onPush?.({ branch, from: current, to: commit });
  return Response.json({ success: true, branch, commit });
}

/** GET /api/objects/<hash>: one object's uncompressed bytes. Mounts fetch file contents and trees with it. */
async function object({ store: open, path }: Ctx) {
  const store = await open();
  const hash = path.slice("/api/objects/".length);
  if (!isHash(hash)) return badRequest(`invalid object hash: ${hash}`);
  const raw = await store.getRaw(hash);
  if (!raw) return new Response("Not Found", { status: 404 });
  return new Response(raw, { headers: { "Cache-Control": "private, max-age=31536000, immutable" } });
}

// ------------------------------------------------------------------ server

/** Routes on one repository's stored history; served at `/api/*` and `/<owner>/<repo>/api/*`. */
const REPO_ROUTES: Record<string, Route> = {
  "/api/commits": { handle: commits },
  "/api/diff": { handle: guarded(diff) },
  "/api/diff-steps": { handle: guarded(diffSteps) },
  "/api/tree": { handle: guarded(tree) },
  "/api/refs": { handle: guarded(refs) },
  "/api/sync/ref": { handle: guarded(syncRef) },
  "/api/sync/check-objects": { method: "POST", handle: guarded(checkObjects) },
  "/api/sync/upload-objects": { method: "POST", handle: guarded(uploadObjects) },
  "/api/sync/update-ref": { method: "POST", handle: guarded(updateRef) },
  "/api/objects/batch": { method: "POST", readOnly: true, handle: guarded(objectsBatch) },
};

/** Routes on the legacy server's working copy; `/api/*` only, fs store only. */
const WORKING_COPY_ROUTES: Record<string, Route> = {
  "/api/status": { handle: status },
  "/api/init": { method: "POST", handle: guarded(init) },
  "/api/commit": { method: "POST", handle: guarded(commit) },
};

/** Owner and repository names: what the web lets users pick, and safe as folder / key names. */
const NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;

/** Prints one line per request; failed requests also get the error message the client received. */
async function logRequest(req: Request, url: URL, res: Response) {
  const shown = url.pathname.replace(/[0-9a-f]{48}/, "***");
  let line = `${req.method} ${shown}${url.search} -> ${res.status}`;
  if (res.status >= 400) line += `  ${await res.clone().text()}`;
  console.log(line);
}

export function createServer(
  cwd = process.cwd(),
  port = PORT,
  log = false,
  provider: StoreProvider = fsProvider(cwd, process.env.OVC_REPOS_DIR),
  /** Accounts, tokens and per-repo permissions. Without it every repository is open (local fs use). */
  auth?: Auth,
  /** CI. Needs `auth`: runs belong to repositories and their members. */
  actions?: Actions,
) {
  const server = Bun.serve({
    port,
    maxRequestBodySize: 128 * 1024 * 1024,
    async fetch(req) {
      const url = new URL(req.url);
      const res = await dispatch(req, url);
      if (log) await logRequest(req, url, res);
      return res;
    },
  });
  return server;

  async function dispatch(req: Request, url: URL): Promise<Response> {
    if (url.pathname === "/healthz") {
      return Response.json({ ok: true, apiVersion: API_VERSION, store: provider.kind });
    }

    // runners authenticate with their job's secret, not as a user
    if (actions) {
      const res = await runnerRoutes(actions, req, url);
      if (res) return res;
    }

    let principal: Promise<Principal | null> | undefined;
    const who = () => (principal ??= auth!.authenticate(req));
    if (auth) {
      const purge = provider.destroy && (async (id: string) => {
        await actions?.purge(id);
        await provider.destroy!(id);
      });
      const res = await authRoutes(auth, req, url, who, server, purge);
      if (res) return res;
    }

    // /<owner>/<repo>/api/... or the legacy /api/... (repository "default")
    let key = "default";
    let path = url.pathname;
    const m = /^\/([^/]+)\/([^/]+)(\/api\/.*)$/.exec(url.pathname);
    if (m && m[1] !== "api") {
      if (!NAME_RE.test(m[1]!) || !NAME_RE.test(m[2]!)) return badRequest("invalid repository name");
      key = `${m[1]}/${m[2]}`;
      path = m[3]!;
    }
    const notFound = () => new Response("Not Found", { status: 404 });
    const route = REPO_ROUTES[path] ?? (key === "default" && !auth && provider.kind === "fs" ? WORKING_COPY_ROUTES[path] : undefined);
    const ci = actions && auth && /^\/api\/actions(\/(run|log|enable|dispatch|cancel|rerun))?$/.test(path)
      && (req.method === "POST") === /\/(enable|dispatch|cancel|rerun)$/.test(path);
    const handle =
      ci ? null
      : route && (!route.method || route.method === req.method) ? route.handle
      : path.startsWith("/api/objects/") && req.method === "GET" ? guarded(object)
      : null;
    if (!handle && !ci) {
      if (url.pathname === "/") {
        // the UI is the Next.js app in web/ (the old HTML dashboard was removed)
        return Response.json({ service: "ovc-api", apiVersion: API_VERSION, health: "/healthz" });
      }
      return notFound();
    }

    let storeKey = key;
    let repoName = key;
    if (auth) {
      // with accounts on, every repository is private: /api/* (no owner) doesn't exist
      if (key === "default") return notFound();
      const [owner, name] = key.split("/") as [string, string];
      try {
        // every POST on a repository is part of a push, except the read-only ones
        // turning Actions on lets a repository run code on our machines: owners only
        const need = path === "/api/actions/enable" ? "owner" : req.method === "POST" && !route?.readOnly ? "write" : "read";
        const { repo } = await auth.authorize(await who(), owner, name, need);
        storeKey = repo._id.toHexString(); // objects and refs are keyed by id, so renames don't move data
        repoName = `${repo.owner}/${repo.name}`;
      } catch (e) {
        return errorResponse(e);
      }
    }
    let opened: Promise<RepoStore> | undefined;
    const store = () => (opened ??= provider.open(storeKey));
    const runContext = async (): Promise<RunContext> =>
      ({ repo: storeKey, repoName, store: await store(), actor: (await who())!.user.username });
    if (ci) {
      return actionsApi(actions!, await runContext(), req, url, path).catch((e) => badRequest((e as Error).message));
    }
    // never awaited: a problem in Actions must not fail or slow a push
    const onPush = actions && auth
      ? (push: { branch: string; from: string | null; to: string }) =>
          void runContext().then((c) => actions.onPush(c, push)).catch((e) => console.error("actions trigger failed:", e))
      : undefined;
    return handle!({ req, url, cwd, path, store, onPush });
  }
}

if (import.meta.main) {
  // usage: bun src/index.ts [<repo dir>]  (defaults to the current directory)
  // OVC_STORE=cloud keeps objects in S3/MinIO and refs in MongoDB (env: see store/cloud.ts)
  const repoDir = process.argv[2] ?? process.env.OVC_REPO_DIR ?? process.cwd();
  const cloud = process.env.OVC_STORE === "cloud";
  const provider = cloud ? await cloudProvider(cloudConfigFromEnv()) : fsProvider(repoDir, process.env.OVC_REPOS_DIR);
  // cloud = multi-user: accounts and permissions always on
  const auth = cloud
    ? await Auth.create((provider as Awaited<ReturnType<typeof cloudProvider>>).db, {
        signup: process.env.OVC_SIGNUP === "open" ? "open" : "closed",
        proxySecret: process.env.OVC_PROXY_SECRET || undefined,
        secretsKey: process.env.OVC_SECRETS_KEY || undefined,
      })
    : undefined;
  // CI is opt-in: it runs repository code, and needs a dispatcher holding the same secret
  const secret = process.env.OVC_ACTIONS_DISPATCH_SECRET;
  const actions = auth && secret
    ? await Actions.create(
        (provider as Awaited<ReturnType<typeof cloudProvider>>).db,
        provider,
        process.env.OVC_ACTIONS_URL || `http://host.docker.internal:${PORT}`,
        secret,
        process.env.OVC_SECRETS_KEY || undefined,
      )
    : undefined;
  const server = createServer(repoDir, PORT, true, provider, auth, actions);
  console.log(`🚀 OVC Server listening on http://localhost:${server.port} (store: ${provider.kind})`);
  if (!cloud) {
    console.log(`Serving repository at: ${repoDir}`);
    Repository.find(repoDir).catch(() =>
      console.log(`⚠️  ${repoDir} is not an ovc repository; requests will fail. Pass a repo folder: bun src/index.ts <repo>`),
    );
  }
}
