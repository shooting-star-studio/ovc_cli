// Server-side client for `ovc api`. Used by the /api proxy route, the auth route handlers and
// Server Components. Never import this from a "use client" file: it reads the session cookie and
// the proxy secret.

import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { apiInternalUrl, isMock, proxySecret, SESSION_COOKIE } from "./config";
import type {
  AccessToken,
  Changeset,
  FileDiff,
  ChangesetDiff,
  ChangesetList,
  CommitsReply,
  DiffReply,
  RefsReply,
  MeReply,
  Member,
  Org,
  OrgMember,
  Repo,
  Pull,
  PullComment,
  PullConflict,
  PullList,
  AiSettingsReply,
  PullAi,
  PullChecks,
  Secret,
  TreeEntry,
  TreeReply,
  TreeView,
  Variable,
  WireCommit,
  WireTreeNode,
} from "./types";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/**
 * One request to `ovc api` (or the in-memory mock when OVC_API_MOCK=1). With a session id it
 * sends `Authorization: Session <sid>`; it always sends `X-OVC-Proxy-Secret` when
 * OVC_PROXY_SECRET is set, which the API requires before it accepts a session.
 */
export async function callApi(path: string, init: RequestInit = {}, sid?: string | null): Promise<Response> {
  const headers = new Headers(init.headers);
  if (sid) headers.set("authorization", `Session ${sid}`);
  const secret = proxySecret();
  if (secret) headers.set("x-ovc-proxy-secret", secret);
  if (init.body && !headers.has("content-type")) headers.set("content-type", "application/json");
  const url = apiInternalUrl() + (path.startsWith("/") ? path : `/${path}`);

  if (isMock()) {
    const { handleMock } = await import("./mock");
    return handleMock(new Request(url, { ...init, headers }));
  }
  return fetch(url, { ...init, headers, cache: "no-store", redirect: "manual" });
}

/** The browser's address as Cloudflare / the ingress report it, for the API's login lockouts. */
export function clientIp(h: Headers): string | null {
  return h.get("cf-connecting-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null;
}

export async function sessionId(): Promise<string | null> {
  return (await cookies()).get(SESSION_COOKIE)?.value ?? null;
}

/** For public pages: true while the API still accepts the session cookie. Never redirects. */
export async function signedIn(): Promise<boolean> {
  const sid = await sessionId();
  if (!sid) return false;
  return callApi("/auth/me", {}, sid).then(
    (res) => res.ok,
    () => false,
  );
}

async function errorOf(res: Response): Promise<ApiError> {
  let message = res.statusText || `HTTP ${res.status}`;
  try {
    const body = (await res.json()) as { error?: string };
    if (body?.error) message = body.error;
  } catch {}
  return new ApiError(res.status, message);
}

/**
 * GET for Server Components: 401 → /login, 404 → the not-found page (the API also answers 404 for
 * "no access"), other errors throw (shown by error.tsx).
 */
async function apiFetch(path: string): Promise<Response> {
  const res = await callApi(path, {}, await sessionId());
  if (res.status === 401) redirect("/login");
  if (res.status === 404) notFound();
  if (!res.ok) throw await errorOf(res);
  return res;
}

export const apiGet = async <T>(path: string): Promise<T> => (await apiFetch(path)).json() as Promise<T>;

const seg = encodeURIComponent;
const repoPath = (owner: string, repo: string) => `${seg(owner)}/${seg(repo)}`;
const iso = (ms: number) => new Date(ms).toISOString();

function toFile(f: DiffReply["files"][number]): FileDiff {
  const binary = f.binary || f.hunks.some((h) => looksBinary(h.text));
  const shown = binary ? [] : f.hunks.slice(0, MAX_DIFF_LINES);
  return {
    path: f.path,
    status: f.status,
    additions: f.additions,
    deletions: f.deletions,
    binary,
    truncated: binary ? 0 : f.truncated + f.hunks.length - shown.length,
    hunks: shown.map((h) => ({ type: h.type === "same" ? "ctx" : h.type, text: h.text })),
  };
}

/** What one branch would bring into another, as the compare and pull request routes send it. */
interface WireComparison {
  commits: WireCommit[];
  files: DiffReply["files"];
  summary: DiffReply["summary"];
  conflicts: PullConflict[];
}

const toComparison = (r: WireComparison) => ({
  changesets: r.commits.map(toChangeset),
  files: r.files.map(toFile),
  summary: r.summary,
  conflicts: r.conflicts,
});

function toChangeset(c: WireCommit): Changeset {
  return {
    hash: c.hash,
    type: c.type,
    version: c.version,
    treeHash: c.treeHash,
    parents: c.parents,
    author: c.author,
    authorDate: iso(c.authorDate),
    committer: c.committer,
    commitDate: iso(c.commitDate),
    message: c.message,
    fileChanges: c.fileChanges,
  };
}

/** Lines of one file's diff shown at most; the rest is counted as truncated. */
const MAX_DIFF_LINES = 3000;
/** Files above this are not rendered in the file browser. */
const MAX_BLOB_BYTES = 1024 * 1024;

const looksBinary = (text: string) => text.includes("\u0000") || text.includes("�");

/** Walks the recursive tree from GET /api/tree to `path`. */
function findNode(root: WireTreeNode, path: string): WireTreeNode | null {
  let node: WireTreeNode | undefined = root;
  for (const part of path.split("/").filter(Boolean)) {
    node = node?.type === "tree" ? node.children?.find((c) => c.name === part) : undefined;
    if (!node) return null;
  }
  return node;
}

const treeSize = (n: WireTreeNode): number => (n.type === "blob" ? (n.size ?? 0) : (n.children ?? []).reduce((sum, c) => sum + treeSize(c), 0));

/**
 * For each name in directory `dir`, the newest changeset in `log` (newest first) that added,
 * changed, renamed or deleted it, or anything under it for a directory. Names no listed changeset
 * touched are left out: they changed further back, or in a v1 commit, which recorded no file changes.
 */
export function lastChanges(log: Changeset[], dir: string, names: string[]): Map<string, Changeset> {
  const prefix = dir ? `${dir}/` : "";
  const wanted = new Set(names);
  const out = new Map<string, Changeset>();
  for (const c of log) {
    for (const f of c.fileChanges ?? []) {
      for (const p of f.oldPath ? [f.path, f.oldPath] : [f.path]) {
        if (!p.startsWith(prefix)) continue;
        const name = p.slice(prefix.length).split("/")[0]!;
        if (wanted.has(name) && !out.has(name)) out.set(name, c);
      }
    }
    if (out.size === wanted.size) break;
  }
  return out;
}

/** True when changeset `c` added, changed, renamed or deleted `path`, or anything under it. */
export function touches(c: Changeset, path: string): boolean {
  const hit = (p: string) => p === path || p.startsWith(`${path}/`);
  return (c.fileChanges ?? []).some((f) => hit(f.path) || (f.oldPath !== undefined && hit(f.oldPath)));
}

/** Typed calls used by pages. Paths follow the contract in README.md. */
export const api = {
  me: () => apiGet<MeReply>("/auth/me").then((r) => r.user),
  repos: () => apiGet<{ repos: Repo[] }>("/repos").then((r) => r.repos),
  repo: (owner: string, repo: string) => apiGet<Repo>(`/repos/${repoPath(owner, repo)}`),
  members: (owner: string, repo: string) =>
    apiGet<{ members: Member[] }>(`/repos/${repoPath(owner, repo)}/members`).then((r) => r.members),
  secrets: (owner: string, repo: string) =>
    apiGet<{ secrets: Secret[] }>(`/repos/${repoPath(owner, repo)}/secrets`).then((r) => r.secrets),
  variables: (owner: string, repo: string) =>
    apiGet<{ variables: Variable[] }>(`/repos/${repoPath(owner, repo)}/variables`).then((r) => r.variables),
  pulls: (owner: string, repo: string, state: "open" | "closed") =>
    apiGet<PullList>(`/repos/${repoPath(owner, repo)}/pulls?state=${state}`),
  /** For the tab badge: 0 rather than a failed page on an API from before pull requests. */
  openPullCount: async (owner: string, repo: string) =>
    callApi(`/repos/${repoPath(owner, repo)}/pulls?state=open`, {}, await sessionId())
      .then(async (res) => (res.ok ? ((await res.json()) as PullList).counts.open : 0))
      .catch(() => 0),
  async compare(owner: string, repo: string, base: string, head: string) {
    const params = new URLSearchParams({ base, head });
    const r = await apiGet<WireComparison & { ahead: number }>(`/repos/${repoPath(owner, repo)}/compare?${params}`);
    return { ahead: r.ahead, ...toComparison(r) };
  },
  aiSettings: (owner: string, repo: string) => apiGet<AiSettingsReply>(`/repos/${repoPath(owner, repo)}/ovc-ai`),
  async pull(owner: string, repo: string, number: string) {
    if (!/^\d{1,9}$/.test(number)) notFound();
    const r = await apiGet<
      WireComparison & {
        pull: Pull;
        /** absent on an API from before ovc-ai */
        ai?: PullAi;
        checks?: PullChecks | null;
        /** absent on an API from before assignees */
        assignees?: string[];
        assignable?: string[];
        comments: PullComment[];
        headSha: string | null;
        mergeable: "clean" | "conflicts" | "empty" | "missing-branch" | null;
        canMerge: boolean;
        canClose: boolean;
      }
    >(`/repos/${repoPath(owner, repo)}/pulls/${number}`);
    const { pull, comments, headSha, mergeable, canMerge, canClose, ai, checks, assignees = [], assignable = [] } = r;
    return { pull, comments, headSha, mergeable, canMerge, canClose, ai, checks: checks ?? null, assignees, assignable, ...toComparison(r) };
  },
  tokens: () => apiGet<{ tokens: AccessToken[] }>("/tokens").then((r) => r.tokens),
  orgs: () => apiGet<{ orgs: Org[] }>("/orgs").then((r) => r.orgs),
  /** null when `name` is not an organization the caller belongs to (it may be a user). */
  async org(name: string): Promise<Org | null> {
    const res = await callApi(`/orgs/${seg(name)}`, {}, await sessionId());
    if (res.status === 401) redirect("/login");
    if (res.status === 404) return null;
    if (!res.ok) throw await errorOf(res);
    return res.json() as Promise<Org>;
  },
  orgMembers: (name: string) => apiGet<{ members: OrgMember[] }>(`/orgs/${seg(name)}/members`).then((r) => r.members),

  async changesets(owner: string, repo: string, q: { branch: string; limit: number; all?: boolean }): Promise<ChangesetList> {
    const params = new URLSearchParams({ branch: q.branch, limit: String(q.limit), ...(q.all && { all: "1" }) });
    const [r, refs] = await Promise.all([
      apiGet<CommitsReply>(`/${repoPath(owner, repo)}/api/commits?${params}`),
      // an API from before GET /api/refs answers 404; fall back to the names seen on the log
      callApi(`/${repoPath(owner, repo)}/api/refs`, {}, await sessionId())
        .then((res) => (res.ok ? (res.json() as Promise<RefsReply>) : null))
        .catch(() => null),
    ]);
    const branches = new Set<string>([q.branch]);
    for (const b of refs?.branches ?? []) branches.add(b.name);
    for (const c of r.commits) for (const b of c.branches) branches.add(b);
    return {
      branch: r.currentBranch ?? q.branch,
      head: r.commits.find((c) => c.isHead)?.hash ?? r.commits[0]?.hash ?? null,
      changesets: r.commits.map(toChangeset),
      branches: [...branches].sort(),
      heads: Object.fromEntries((refs?.branches ?? []).map((b) => [b.name, b.commit])),
      more: r.commits.length >= q.limit,
    };
  },

  /** A changeset's diff against its first parent. */
  async diff(owner: string, repo: string, rev: string): Promise<ChangesetDiff> {
    const r = await apiGet<DiffReply>(`/${repoPath(owner, repo)}/api/diff?commit=${seg(rev)}`);
    return {
      changeset: toChangeset(r.commit),
      summary: r.summary,
      files: r.files.map(toFile),
    };
  },

  /** One directory level, or one file's text, at `rev` (a branch or changeset hash). */
  async tree(owner: string, repo: string, rev: string, path: string): Promise<TreeView> {
    const r = await apiGet<TreeReply>(`/${repoPath(owner, repo)}/api/tree?rev=${seg(rev)}`);
    const node = findNode(r.tree, path);
    if (!node) notFound();
    if (node.type === "tree") {
      const entries: TreeEntry[] = (node.children ?? [])
        .map((c) => ({ name: c.name, type: c.type, hash: c.hash, size: c.type === "blob" ? c.size : undefined }))
        .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "tree" ? -1 : 1));
      return { rev, path, type: "tree", entries, size: treeSize(node) };
    }
    const size = node.size ?? 0;
    if (size > MAX_BLOB_BYTES) return { rev, path, type: "blob", blob: { hash: node.hash, size, binary: false, text: null } };
    const bytes = new Uint8Array(await (await apiFetch(`/${repoPath(owner, repo)}/api/objects/${seg(node.hash)}`)).arrayBuffer());
    const binary = bytes.subarray(0, 8000).includes(0);
    const text = binary ? null : new TextDecoder().decode(bytes);
    return { rev, path, type: "blob", blob: { hash: node.hash, size: bytes.length, binary: binary || looksBinary(text ?? ""), text } };
  },
};
