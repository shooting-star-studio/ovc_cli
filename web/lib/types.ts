// Shapes of `ovc api` (server/src/auth/routes.ts, server/src/index.ts), plus the view shapes the
// pages use. lib/api.ts turns the wire shapes into the view shapes; lib/mock.ts answers with the
// wire shapes. Keep this file and web/README.md ("API contract") in step with the server.

export type Role = "read" | "write" | "owner";
export type Perm = "read" | "write";

// ------------------------------------------------------------------ wire: accounts, tokens, repos

export interface User {
  id: string;
  username: string;
  email: string;
  createdAt: string;
}

/** POST /auth/login, POST /auth/signup. The sid is only ever seen by the Next.js server. */
export interface SessionReply {
  user: User;
  session: { sid: string; expiresAt: string };
}

/** GET /auth/me */
export interface MeReply {
  user: User;
  via: "session" | "token";
  token?: { name: string; expiresAt: string | null };
}

export interface TokenScope {
  /** "<owner>/<repo>", or "*" for every repo the user can access. */
  repo: string;
  perm: Perm;
}

/** An access token as GET /tokens lists it. */
export interface AccessToken {
  id: string;
  name: string;
  /** First characters of the secret, e.g. "ovc_pat_ab12". */
  hint: string;
  scopes: TokenScope[];
  expiresAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface CreateTokenRequest {
  name: string;
  /** The API takes 1–366 or null; the form offers 7, 30, 90 and null. */
  expiresInDays: number | null;
  scopes: TokenScope[];
}

/** POST /tokens: the token's listing plus `token`, the plaintext secret, returned once. */
export type CreateTokenReply = AccessToken & { token: string };

/** GET /repos items, GET /repos/:owner/:repo, POST /repos. `role` is the caller's. */
export interface Repo {
  id: string;
  owner: string;
  name: string;
  fullName: string;
  defaultBranch: string;
  createdAt: string;
  role: Role;
}

export interface Member {
  username: string;
  role: Role;
  addedAt: string;
}

/** GET /repos/:owner/:repo/secrets items. A secret's value is never sent back. */
export interface Secret {
  name: string;
  createdAt: string;
  updatedAt: string;
}

/** GET /repos/:owner/:repo/variables items. */
export interface Variable extends Secret {
  value: string;
}

export type PullState = "open" | "closed" | "merged";

/** A pull request: merge branch `head` into branch `base`. */
export interface Pull {
  number: number;
  title: string;
  body: string;
  base: string;
  head: string;
  state: PullState;
  author: string;
  createdAt: string;
  closedAt: string | null;
  mergedAt: string | null;
  mergedBy: string | null;
  mergeCommit: string | null;
}

export interface PullComment {
  id: string;
  author: string;
  /** written by ovc-ai */
  bot?: boolean;
  body: string;
  createdAt: string;
}

/** GET|PUT /repos/:owner/:repo/ovc-ai */
export interface AiSettingsReply {
  enabled: boolean;
  /** a model is set, the repository's own or the server's */
  configured: boolean;
  /** whose model reviews */
  source: "repo" | "server" | null;
  provider: AiProvider | null;
  model: string | null;
  /** unset = the model's default */
  effort: AiEffort | null;
  /** the repository's own base URL; null = the provider's own API */
  baseUrl: string | null;
  /** the repository has an API key saved (it is never sent back) */
  hasKey: boolean;
  /** the server's model, used when the repository has none */
  serverModel: { provider: AiProvider; model: string } | null;
  canManage: boolean;
}

export type AiProvider = "openai" | "anthropic" | "gemini";
export type AiEffort = "low" | "medium" | "high" | "xhigh" | "max";

/** `ai` on GET /repos/:owner/:repo/pulls/:number */
export interface PullAi {
  enabled: boolean;
  configured: boolean;
  canRun: boolean;
  review: { status: "running" | "done" | "error"; headSha: string; error: string | null } | null;
}

/** One CI job of a pull request's head commit; `run` is null for a job that has not run. */
export interface PullCheck {
  workflow: string;
  run: number | null;
  name: string;
  status: "waiting" | "expanding" | "queued" | "in_progress" | "completed" | "not_run";
  conclusion: "success" | "failure" | "cancelled" | "skipped" | null;
  startedAt: string | null;
  finishedAt: string | null;
}

export interface PullChecks {
  /** related jobs that are not green; while any is listed the server refuses the merge */
  blocked: string[];
  /** Actions is on for the repository */
  enabled: boolean;
  jobs: PullCheck[];
}

export interface PullConflict {
  path: string;
  kind: string;
}

/** GET /repos/:owner/:repo/pulls?state=open|closed (closed includes merged). */
export interface PullList {
  pulls: Pull[];
  counts: { open: number; closed: number };
}

export type OrgRole = "member" | "owner";
/** What every organization member gets on all of its repositories. */
export type BaseRole = "none" | "read" | "write";

/** GET /orgs items, GET|PATCH /orgs/:org, POST /orgs. `role` is the caller's. */
export interface Org {
  id: string;
  /** lowercase; the owner segment of its repositories' URLs */
  name: string;
  displayName: string;
  baseRole: BaseRole;
  createdAt: string;
  role: OrgRole;
}

export interface OrgMember {
  username: string;
  role: OrgRole;
  addedAt: string;
}

// ------------------------------------------------------------------ wire: history

export interface Person {
  name: string;
  email: string;
}

export type FileStatus = "A" | "M" | "D" | "R";

export interface FileChange {
  path: string;
  status: FileStatus;
  oldHash: string | null;
  newHash: string | null;
  mode: number | null;
  oldPath?: string;
}

/** A changeset as the API sends it. Dates are milliseconds since the epoch. */
export interface WireCommit {
  hash: string;
  type: "changeset";
  version: 2;
  treeHash: string;
  parents: string[];
  author: Person;
  authorDate: number;
  committer: Person;
  commitDate: number;
  message: string;
  /** null for commits made before changeset v2. */
  fileChanges: FileChange[] | null;
}

/** GET /:owner/:repo/api/commits?branch=&limit= (first-parent log, newest first). */
export interface CommitsReply {
  commits: (WireCommit & { branches: string[]; isHead: boolean })[];
  currentBranch: string | null;
}

/** GET /:owner/:repo/api/refs: every branch, sorted by name. */
export interface RefsReply {
  defaultBranch: string | null;
  branches: { name: string; commit: string }[];
}

export type DiffStatus = "ADDED" | "DELETED" | "MODIFIED" | "TYPE_CHANGED";

export interface WireFileDiff {
  path: string;
  status: DiffStatus;
  oldBlobHash: string | null;
  newBlobHash: string | null;
  additions: number;
  deletions: number;
  /** Binary or too large to line-diff: no hunks. */
  binary: boolean;
  /** Diff lines the server left out of `hunks`. */
  truncated: number;
  hunks: { type: "add" | "del" | "same"; text: string }[];
}

/** GET /:owner/:repo/api/diff?commit=<rev> (against the first parent). */
export interface DiffReply {
  commit: WireCommit;
  summary: { filesCount: number; additions: number; deletions: number };
  files: WireFileDiff[];
}

export interface WireTreeNode {
  name: string;
  type: "blob" | "tree";
  hash: string;
  size?: number;
  status?: string;
  oldHash?: string;
  children?: WireTreeNode[];
}

/** GET /:owner/:repo/api/tree?rev=<rev>: the whole tree, recursively. */
export interface TreeReply {
  rootHash: string;
  baseTreeHash: string | null;
  tree: WireTreeNode;
  summary: { modified: number; added: number; reused: number };
}

// ------------------------------------------------------------------ view shapes (pages)

/** A changeset with ISO dates. */
export interface Changeset extends Omit<WireCommit, "authorDate" | "commitDate"> {
  authorDate: string;
  commitDate: string;
}

export interface ChangesetList {
  branch: string;
  head: string | null;
  changesets: Changeset[];
  /** Every branch on the server (GET /api/refs), plus any seen on the listed changesets. */
  branches: string[];
  /** Commit each branch points at (from GET /api/refs); empty on an API without it. */
  heads: Record<string, string>;
  /** True when the API returned as many changesets as asked for: there may be more. */
  more: boolean;
}

export interface FileDiff {
  path: string;
  status: DiffStatus;
  additions: number;
  deletions: number;
  binary: boolean;
  /** Lines dropped from `hunks` to keep the page light. */
  truncated: number;
  hunks: { type: "add" | "del" | "ctx"; text: string }[];
}

export interface ChangesetDiff {
  changeset: Changeset;
  summary: { filesCount: number; additions: number; deletions: number };
  files: FileDiff[];
}

export interface TreeEntry {
  name: string;
  type: "tree" | "blob";
  hash: string;
  size?: number;
}

export type TreeView =
  | { rev: string; path: string; type: "tree"; entries: TreeEntry[]; size: number }
  | { rev: string; path: string; type: "blob"; blob: { hash: string; size: number; binary: boolean; text: string | null } };
