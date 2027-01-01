import type { Db, ObjectId } from "mongodb";

export type Role = "read" | "write" | "owner";
export type Perm = "read" | "write";
export const ROLE_RANK: Record<Role, number> = { read: 1, write: 2, owner: 3 };
export const isRole = (x: unknown): x is Role => x === "read" || x === "write" || x === "owner";
export const isPerm = (x: unknown): x is Perm => x === "read" || x === "write";

export type UserDoc = {
  _id: ObjectId;
  /** lowercase; also the owner segment of repo URLs */
  username: string;
  email: string;
  passwordHash: string;
  createdAt: Date;
};

/** `_id` is sha256 of the session id the web keeps in its cookie; the id itself is never stored. */
export type SessionDoc = { _id: string; userId: ObjectId; expiresAt: Date; createdAt: Date };

/** `repo` is a repository id, or "*" for every repository the user can access. */
export type TokenScope = { repo: string; perm: Perm };

/** `_id` is sha256 of the token; `id` is the public handle used to list and revoke it. */
export type TokenDoc = {
  _id: string;
  id: string;
  userId: ObjectId;
  name: string;
  /** first characters of the token, shown so users can tell tokens apart */
  hint: string;
  scopes: TokenScope[];
  expiresAt: Date | null;
  lastUsedAt: Date | null;
  createdAt: Date;
};

export type OrgRole = "member" | "owner";
export const isOrgRole = (x: unknown): x is OrgRole => x === "member" || x === "owner";
/** What every org member gets on the org's repositories, on top of their own repository role. */
export type BaseRole = "none" | "read" | "write";
export const isBaseRole = (x: unknown): x is BaseRole => x === "none" || x === "read" || x === "write";

/** An organization. Its name shares the URL namespace with usernames: it is the owner of its repositories. */
export type OrgDoc = {
  _id: ObjectId;
  /** lowercase, unique across users and organizations */
  name: string;
  displayName: string;
  baseRole: BaseRole;
  createdAt: Date;
};

export type OrgMemberDoc = { _id: { org: ObjectId; user: ObjectId }; role: OrgRole; addedAt: Date };

export type RepoDoc = {
  _id: ObjectId;
  /** owner's username, or the organization's name */
  owner: string;
  name: string;
  /** lowercase name, unique per owner */
  nameKey: string;
  defaultBranch: string;
  createdAt: Date;
  /** ovc-ai reviews this repository's pull requests; true once an owner chose a model */
  aiReview?: boolean;
  /** the repository's own model for ovc-ai; unset with aiReview = the server's (OVC_AI_*) */
  ai?: RepoAiDoc;
};

/** `keySealed` is the API key encrypted with OVC_SECRETS_KEY (see seal.ts); it is never returned. */
export type RepoAiDoc = {
  provider: "openai" | "anthropic" | "gemini";
  model: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  baseUrl?: string;
  keySealed?: string;
};

export type MemberDoc = { _id: { repo: ObjectId; user: ObjectId }; role: Role; addedAt: Date };

/**
 * Actions configuration of a repository. `_id.name` is upper-cased, so names are unique ignoring case;
 * `label` is the name as typed. Field order in `_id` matters.
 */
export type ConfigId = { repo: ObjectId; name: string };
/** `sealed` is the encrypted value (see seal.ts); the plain value is never stored or returned. */
export type SecretDoc = { _id: ConfigId; label?: string; sealed: string; createdAt: Date; updatedAt: Date };
export type VariableDoc = { _id: ConfigId; label?: string; value: string; createdAt: Date; updatedAt: Date };

export type PullState = "open" | "closed" | "merged";
/** A request to merge branch `head` into branch `base`. `number` counts per repository. */
export type PullDoc = {
  _id: ObjectId;
  repo: ObjectId;
  number: number;
  title: string;
  body: string;
  base: string;
  head: string;
  state: PullState;
  author: ObjectId;
  assignees?: ObjectId[];
  createdAt: Date;
  closedAt?: Date;
  mergedAt?: Date;
  mergedBy?: ObjectId;
  mergeCommit?: string;
  /** the commits compared when it was closed or merged */
  baseSha?: string;
  headSha?: string;
};
export type CommentDoc = { _id: ObjectId; repo: ObjectId; pull: ObjectId; author: ObjectId; body: string; createdAt: Date; bot?: boolean };
/** One ovc-ai review of a pull request at one head commit. */
export type ReviewDoc = {
  _id?: ObjectId;
  repo: ObjectId;
  pull: ObjectId;
  headSha: string;
  status: "running" | "done" | "error";
  startedAt: Date;
  /** written every 30 s while running; a review whose beat stops was lost with its process */
  beatAt?: Date;
  finishedAt?: Date;
  error?: string;
  inputTokens?: number;
  outputTokens?: number;
};
/** Last pull request number given out in repository `_id`. */
export type CounterDoc = { _id: ObjectId; seq: number };

/** Failed logins per key (`u:<username>` or `ip:<address>`), expiring at `resetAt`. */
export type AttemptDoc = { _id: string; count: number; resetAt: Date };

export const collections = (db: Db) => ({
  users: db.collection<UserDoc>("users"),
  sessions: db.collection<SessionDoc>("sessions"),
  tokens: db.collection<TokenDoc>("tokens"),
  repos: db.collection<RepoDoc>("repos"),
  members: db.collection<MemberDoc>("members"),
  orgs: db.collection<OrgDoc>("orgs"),
  orgMembers: db.collection<OrgMemberDoc>("org_members"),
  attempts: db.collection<AttemptDoc>("login_attempts"),
  secrets: db.collection<SecretDoc>("repo_secrets"),
  variables: db.collection<VariableDoc>("repo_variables"),
  pulls: db.collection<PullDoc>("pull_requests"),
  comments: db.collection<CommentDoc>("pull_comments"),
  counters: db.collection<CounterDoc>("pull_counters"),
  reviews: db.collection<ReviewDoc>("pull_reviews"),
});
export type Collections = ReturnType<typeof collections>;

export async function ensureIndexes(db: Db) {
  const c = collections(db);
  await Promise.all([
    c.users.createIndex({ username: 1 }, { unique: true }),
    c.users.createIndex({ email: 1 }, { unique: true }),
    c.sessions.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.tokens.createIndex({ id: 1 }, { unique: true }),
    c.tokens.createIndex({ userId: 1 }),
    c.tokens.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 }),
    c.repos.createIndex({ owner: 1, nameKey: 1 }, { unique: true }),
    c.members.createIndex({ "_id.user": 1 }),
    c.orgs.createIndex({ name: 1 }, { unique: true }),
    c.orgMembers.createIndex({ "_id.user": 1 }),
    c.attempts.createIndex({ resetAt: 1 }, { expireAfterSeconds: 0 }),
    c.secrets.createIndex({ "_id.repo": 1 }),
    c.variables.createIndex({ "_id.repo": 1 }),
    c.pulls.createIndex({ repo: 1, number: 1 }, { unique: true }),
    // one open pull request per pair of branches
    c.pulls.createIndex({ repo: 1, base: 1, head: 1 }, { unique: true, partialFilterExpression: { state: "open" } }),
    c.comments.createIndex({ pull: 1, createdAt: 1 }),
    c.comments.createIndex({ repo: 1 }),
    c.reviews.createIndex({ pull: 1, headSha: 1 }, { unique: true }),
    c.reviews.createIndex({ repo: 1 }),
    c.reviews.createIndex({ status: 1, beatAt: 1 }),
  ]);
}
