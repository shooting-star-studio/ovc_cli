// Pull requests: a request to merge one branch of a repository into another, with its discussion.
// Merging happens here, with the same three-way merge `ovc merge` uses.

import { MongoServerError, ObjectId } from "mongodb";
import { deflateRawSync } from "node:zlib";
import { EMPTY_HASH, sha256 } from "@ovc/shared/core/hash.ts";
import { ancestors, mergeBase, mergeTrees } from "@ovc/shared/core/merge.ts";
import type { Actions } from "./actions/service.ts";
import { AiReviewer } from "./ai/job.ts";
import { AI_PROVIDERS, EFFORTS, checkPublicUrl, cleanBaseUrl, listModels, type AiProvider } from "./ai/providers.ts";
import { computeFileChanges } from "@ovc/shared/storage/changes.ts";
import type { ChangesetV2, Commit } from "@ovc/shared/storage/objects.ts";
import type { PullDoc, PullState, RepoAiDoc, RepoDoc } from "./auth/model.ts";
import { seal } from "./auth/seal.ts";
import { errorResponse } from "./auth/routes.ts";
import { HttpError, type Auth, type Principal } from "./auth/service.ts";
import { fileDiffs } from "./store/diff.ts";
import { hasAncestor, readCommit, treeLoader } from "./store/history.ts";
import type { RepoStore, StoreProvider } from "./store/types.ts";

const MAX_TITLE = 200;
const MAX_ASSIGNEES = 10;
const MAX_BODY = 64 * 1024;
/** Commits listed on a pull request at most, newest first. */
const MAX_COMMITS = 250;

const json = (body: unknown, status = 200) => Response.json(body, { status });

function text(value: unknown, field: string, max: number, required: boolean): string {
  const s = typeof value === "string" ? value.trim() : "";
  if (required && !s) throw new HttpError(400, `${field}: required`);
  if (Buffer.byteLength(s) > max) throw new HttpError(400, `${field}: at most ${max} bytes`);
  return s;
}

async function branchHead(store: RepoStore, branch: string): Promise<string> {
  const head = await store.getRef(branch);
  if (!head) throw new HttpError(404, `no such branch: ${branch}`);
  return head;
}

/** What `head` would bring into `base`: its commits, their diff, and whether they merge cleanly. */
async function compare(store: RepoStore, base: string, head: string) {
  const commitCache = new Map<string, Promise<Commit>>();
  const load = (h: string) => {
    let p = commitCache.get(h);
    if (!p) commitCache.set(h, (p = readCommit(store, h)));
    return p;
  };
  // shortcut: walks both whole histories; keep a commit graph if repositories grow to many thousands
  const inBase = await ancestors(base, load);
  const commits: (Commit & { hash: string })[] = [];
  const seen = new Set<string>();
  for (const queue = [head]; queue.length; ) {
    const h = queue.pop()!;
    if (seen.has(h) || inBase.has(h)) continue;
    seen.add(h);
    const c = await load(h);
    commits.push({ hash: h, ...c });
    queue.push(...c.parents);
  }
  commits.sort((a, b) => b.commitDate - a.commitDate);

  const ancestor = await mergeBase(base, head, load);
  const tree = async (h: string) => (await load(h)).treeHash;
  const diff = await fileDiffs(store, ancestor && (await tree(ancestor)), await tree(head));
  return { ancestor, ahead: commits.length, commits: commits.slice(0, MAX_COMMITS), ...diff };
}

/** The merged tree of `head` into `base`, held in memory: nothing is stored. */
async function mergePreview(store: RepoStore, base: { name: string; commit: string }, head: { name: string; commit: string }) {
  const ancestor = await mergeBase(base.commit, head.commit, (h) => readCommit(store, h));
  if (!ancestor) throw new HttpError(400, "the branches have unrelated histories");
  const load = treeLoader(store);
  const blobs = new Map<string, Uint8Array>();
  const tree = async (h: string) => (await readCommit(store, h)).treeHash;
  const merged = await mergeTrees(
    await tree(ancestor),
    await tree(base.commit),
    await tree(head.commit),
    {
      load,
      readBlob: async (h) => {
        const bytes = blobs.get(h) ?? (h === EMPTY_HASH ? new Uint8Array() : await store.getRaw(h));
        if (!bytes) throw new Error(`object not found: ${h}`);
        return bytes;
      },
      writeBlob: async (bytes) => {
        const h = sha256(bytes);
        blobs.set(h, bytes);
        return h;
      },
    },
    { ours: base.name, theirs: head.name },
  );
  return { ...merged, blobs, load };
}

const conflictList = (conflicts: { path: string; kind: string }[]) => conflicts.map(({ path, kind }) => ({ path, kind }));

/** Makes the merge commit and moves `base` to it. */
async function mergeBranches(
  store: RepoStore,
  base: { name: string; commit: string },
  head: { name: string; commit: string },
  author: { name: string; email: string },
  message: string,
): Promise<string> {
  const m = await mergePreview(store, base, head);
  if (m.conflicts.length) throw new HttpError(409, `merge conflicts in ${m.conflicts.map((c) => c.path).join(", ")}`);

  const put = (hash: string, bytes: Uint8Array) => store.putCompressed(hash, new Uint8Array(deflateRawSync(bytes)));
  const encode = (value: unknown) => new TextEncoder().encode(JSON.stringify(value));
  for (const [hash, bytes] of m.blobs) await put(hash, bytes);
  for (const [hash, entries] of m.trees) await put(hash, encode({ type: "tree", entries }));

  const now = Date.now();
  const baseTree = (await readCommit(store, base.commit)).treeHash;
  const commit: ChangesetV2 = {
    type: "changeset",
    version: 2,
    treeHash: m.tree,
    parents: [base.commit, head.commit],
    author,
    authorDate: now,
    committer: author,
    commitDate: now,
    message,
    fileChanges: await computeFileChanges(baseTree, m.tree, m.load),
  };
  const bytes = encode(commit);
  const hash = sha256(bytes);
  await put(hash, bytes);
  if (!(await store.casRef(base.name, base.commit, hash))) {
    throw new HttpError(409, `${base.name} has new commits; reload and merge again`);
  }
  await store.recordPush?.({ branch: base.name, from: base.commit, to: hash, changesets: [[hash, commit]] });
  return hash;
}

async function latestReview(auth: Auth, pull: ObjectId) {
  const [r] = await auth.c.reviews.find({ pull }).sort({ startedAt: -1 }).limit(1).toArray();
  return r ? { status: r.status, headSha: r.headSha, error: r.error ?? null } : null;
}

/** Everyone with access to `repo`, who can therefore be assigned: its members and its organization's. */
async function assignable(auth: Auth, repo: RepoDoc) {
  const members = await auth.c.members.find({ "_id.repo": repo._id }).toArray();
  const org = await auth.c.orgs.findOne({ name: repo.owner });
  const orgMembers = org ? await auth.c.orgMembers.find({ "_id.org": org._id }).toArray() : [];
  const ids = [...members, ...orgMembers].map((m) => m._id.user);
  const users = await auth.c.users.find({ _id: { $in: ids } }).sort({ username: 1 }).toArray();
  const roles = await Promise.all(users.map((u) => auth.roleOf(u._id, repo)));
  return users.filter((_, i) => roles[i]);
}

async function usernames(auth: Auth, ids: ObjectId[]) {
  const users = await auth.c.users.find({ _id: { $in: ids } }).toArray();
  const byId = new Map(users.map((u) => [u._id.toHexString(), u.username]));
  return (id: ObjectId) => byId.get(id.toHexString()) ?? "(deleted)";
}

async function describe(auth: Auth, docs: PullDoc[]) {
  const name = await usernames(auth, docs.flatMap((d) => (d.mergedBy ? [d.author, d.mergedBy] : [d.author])));
  return docs.map((d) => ({
    number: d.number,
    title: d.title,
    body: d.body,
    base: d.base,
    head: d.head,
    state: d.state,
    author: name(d.author),
    createdAt: d.createdAt,
    closedAt: d.closedAt ?? null,
    mergedAt: d.mergedAt ?? null,
    mergedBy: d.mergedBy ? name(d.mergedBy) : null,
    mergeCommit: d.mergeCommit ?? null,
  }));
}

function aiProvider(value: unknown): AiProvider {
  if (!AI_PROVIDERS.includes(value as AiProvider)) throw new HttpError(400, `provider: one of ${AI_PROVIDERS.join(", ")}`);
  return value as AiProvider;
}

function parseBaseUrl(value: unknown): string | undefined {
  try {
    return cleanBaseUrl(value);
  } catch (e) {
    throw new HttpError(400, (e as Error).message);
  }
}

/**
 * `model` of PUT ovc-ai: {provider, model, effort?, baseUrl?, apiKey?}. apiKey: a string replaces the key,
 * null removes it, and leaving it out keeps the saved one, unless the provider or URL changed:
 * a key is never sent to a host it wasn't typed for.
 */
function aiModelInput(value: unknown, repo: RepoDoc, secretsKey: string | undefined): RepoAiDoc {
  if (!value || typeof value !== "object") throw new HttpError(400, 'model: {provider, model, baseUrl?, apiKey?}, "server" or null');
  const b = value as Record<string, unknown>;
  const provider = aiProvider(b.provider);
  const model = typeof b.model === "string" ? b.model.trim() : "";
  if (!model || model.length > 200) throw new HttpError(400, "model.model: the model's name, at most 200 characters");
  const baseUrl = parseBaseUrl(b.baseUrl);
  const effort = b.effort === undefined || b.effort === null || b.effort === "" ? undefined : b.effort;
  if (effort !== undefined && !EFFORTS[provider].includes(effort as never)) {
    throw new HttpError(400, `model.effort: one of ${EFFORTS[provider].join(", ")} for ${provider}, or leave it out`);
  }
  const doc: RepoAiDoc = { provider, model, ...(effort ? { effort: effort as RepoAiDoc["effort"] } : {}), ...(baseUrl ? { baseUrl } : {}) };
  if (typeof b.apiKey === "string" && b.apiKey) {
    if (b.apiKey.length > 1000) throw new HttpError(400, "model.apiKey: at most 1000 characters");
    if (!secretsKey) throw new HttpError(503, "API keys can't be saved: this server has no OVC_SECRETS_KEY");
    doc.keySealed = seal(b.apiKey, secretsKey, AiReviewer.keyContext(repo));
  } else if (b.apiKey === undefined && repo.ai?.keySealed && repo.ai.provider === provider && repo.ai.baseUrl === baseUrl) {
    doc.keySealed = repo.ai.keySealed;
  } else if (b.apiKey !== undefined && b.apiKey !== null && b.apiKey !== "") {
    throw new HttpError(400, "model.apiKey: a string, or null to remove it");
  }
  if (!doc.keySealed && !baseUrl) throw new HttpError(400, "the provider's own API needs an API key");
  return doc;
}

/**
 * Pull request routes; null for other paths. Anyone who can read the repository may look, open one
 * and comment; merging needs write; editing, closing and reopening need write or being the
 * author. Changes
 * need a web session.
 *
 *   GET /repos/:owner/:repo/compare?base=&head=
 *   GET|POST /repos/:owner/:repo/pulls         GET|PATCH /repos/:owner/:repo/pulls/:number
 *   POST /repos/:owner/:repo/pulls/:number/comments|merge|review
 *   PUT /repos/:owner/:repo/pulls/:number/assignees  (PUT {assignees: [username]}: writers)
 *   GET|PUT /repos/:owner/:repo/ovc-ai            (PUT {model}: owners only; a model turns reviews on, null off,
 *                                                  "server" uses the server's model)
 *   POST /repos/:owner/:repo/ovc-ai/models        ({provider, baseUrl?, apiKey?}: owners only)
 */
export async function pullRoutes(
  auth: Auth,
  provider: StoreProvider,
  req: Request,
  url: URL,
  principal: () => Promise<Principal | null>,
  ai: AiReviewer,
  actions?: Actions,
): Promise<Response | null> {
  const m = /^\/repos\/([^/]+)\/([^/]+)\/(compare|pulls|ovc-ai(?:\/models)?)(?:\/(\d{1,9})(?:\/(comments|merge|review|assignees))?)?$/.exec(url.pathname);
  if (!m) return null;
  const [, rawOwner, rawName, kind, number, action] = m;
  const route = `${req.method} ${kind}${number ? "/:" : ""}${action ? `/${action}` : ""}`;
  try {
    const p = await principal();
    const { repo, role } = await auth.authorize(p, decodeURIComponent(rawOwner!), decodeURIComponent(rawName!), "read");
    const canWrite = role !== "read";
    const open = () => provider.open(repo._id.toHexString());
    const input = async () => {
      auth.requireSession(p);
      const b = await req.json().catch(() => null);
      if (!b || typeof b !== "object") throw new HttpError(400, "expected a JSON object body");
      return b as Record<string, unknown>;
    };
    const find = async () => {
      const pull = await auth.c.pulls.findOne({ repo: repo._id, number: Number(number) });
      if (!pull) throw new HttpError(404, `no such pull request: #${number}`);
      return pull;
    };

    const aiSettings = (r: RepoDoc) => {
      const own = r.ai;
      const enabled = r.aiReview === true && (own !== undefined || ai.config !== null);
      // the server's model only counts once an owner chose it
      const used = own ?? (enabled ? ai.config : null);
      return {
        enabled,
        configured: used !== null,
        /** whose model reviews: the repository's own, the server's, or none (off) */
        source: own ? ("repo" as const) : enabled ? ("server" as const) : null,
        provider: used?.provider ?? null,
        model: used?.model ?? null,
        effort: used?.effort ?? null,
        baseUrl: own ? (own.baseUrl ?? null) : null,
        hasKey: own ? own.keySealed !== undefined : false,
        serverModel: ai.config ? { provider: ai.config.provider, model: ai.config.model } : null,
      };
    };
    const requireOwner = () => {
      if (role !== "owner") throw new HttpError(403, "only an owner can change ovc-ai");
    };

    switch (route) {
      case "GET ovc-ai":
        return json({ ...aiSettings(repo), canManage: role === "owner" });

      case "PUT ovc-ai": {
        const b = await input();
        requireOwner();
        if (b.model === null) {
          await auth.c.repos.updateOne({ _id: repo._id }, { $set: { aiReview: false }, $unset: { ai: "" } });
        } else if (b.model === "server") {
          if (!ai.config) throw new HttpError(400, "the server has no model of its own");
          await auth.c.repos.updateOne({ _id: repo._id }, { $set: { aiReview: true }, $unset: { ai: "" } });
        } else {
          const own = aiModelInput(b.model, repo, auth.opts.secretsKey);
          await checkPublicUrl(own.baseUrl).catch((e) => {
            throw new HttpError(400, `baseUrl: ${(e as Error).message}`);
          });
          await auth.c.repos.updateOne({ _id: repo._id }, { $set: { aiReview: true, ai: own } });
        }
        const updated = (await auth.c.repos.findOne({ _id: repo._id }))!;
        // never awaited: saving the settings must not wait for, or fail with, the model
        if (updated.aiReview && !repo.aiReview) void ai.onEnabled(updated).catch((e) => console.error("ovc-ai could not start:", e));
        return json({ ...aiSettings(updated), canManage: true });
      }

      case "POST ovc-ai/models": {
        const b = await input();
        requireOwner();
        const provider = aiProvider(b.provider);
        const baseUrl = parseBaseUrl(b.baseUrl);
        let apiKey = typeof b.apiKey === "string" && b.apiKey ? b.apiKey : undefined;
        // no key typed: the saved one, if it was saved for this same provider and URL
        if (!apiKey && repo.ai?.keySealed && repo.ai.provider === provider && repo.ai.baseUrl === baseUrl) {
          apiKey = ai.configFor(repo)?.apiKey;
        }
        try {
          return json({ models: await listModels({ provider, baseUrl, apiKey }) });
        } catch (e) {
          throw new HttpError(502, `could not list models: ${(e as Error).message}`);
        }
      }

      case "PUT pulls/:/assignees": {
        const b = await input();
        if (!canWrite) throw new HttpError(403, "write access required to assign");
        const pull = await find();
        const names = b.assignees;
        if (!Array.isArray(names) || names.length > MAX_ASSIGNEES) throw new HttpError(400, `assignees: at most ${MAX_ASSIGNEES} usernames`);
        const byName = new Map((await assignable(auth, repo)).map((u) => [u.username, u._id]));
        const ids = [...new Set(names)].map((n) => {
          const id = byName.get(String(n));
          if (!id) throw new HttpError(400, `${n} has no access to this repository`);
          return id;
        });
        await auth.c.pulls.updateOne({ _id: pull._id }, { $set: { assignees: ids } });
        return json({ ok: true });
      }

      case "POST pulls/:/review": {
        auth.requireSession(p);
        if (!canWrite) throw new HttpError(403, "write access required to start a review");
        const pull = await find();
        if (pull.state !== "open") throw new HttpError(400, `the pull request is ${pull.state}`);
        if (!repo.aiReview) throw new HttpError(400, "ovc-ai is off for this repository: an owner can choose a model in Settings");
        if (!repo.ai && !ai.config) throw new HttpError(400, "no AI model is set: an owner can choose one in Settings");
        if (!(await ai.start(repo, pull))) throw new HttpError(409, "a review is already running, or a branch is missing");
        return json({ ok: true }, 202);
      }

      case "GET compare": {
        const base = url.searchParams.get("base") ?? "";
        const head = url.searchParams.get("head") ?? "";
        const store = await open();
        const [b, h] = [await branchHead(store, base), await branchHead(store, head)];
        const c = await compare(store, b, h);
        const merged = c.ahead && c.ancestor ? await mergePreview(store, { name: base, commit: b }, { name: head, commit: h }) : null;
        return json({ ...c, conflicts: conflictList(merged?.conflicts ?? []) });
      }

      case "GET pulls": {
        const state = url.searchParams.get("state") === "closed" ? "closed" : "open";
        const states: PullState[] = state === "open" ? ["open"] : ["closed", "merged"];
        const [docs, openCount, closedCount] = await Promise.all([
          auth.c.pulls.find({ repo: repo._id, state: { $in: states } }).sort({ number: -1 }).limit(200).toArray(),
          auth.c.pulls.countDocuments({ repo: repo._id, state: "open" }),
          auth.c.pulls.countDocuments({ repo: repo._id, state: { $ne: "open" } }),
        ]);
        return json({ pulls: await describe(auth, docs), counts: { open: openCount, closed: closedCount } });
      }

      case "POST pulls": {
        const b = await input();
        const title = text(b.title, "title", MAX_TITLE, true);
        const body = text(b.body, "body", MAX_BODY, false);
        const base = text(b.base, "base", 200, true);
        const head = text(b.head, "head", 200, true);
        if (base === head) throw new HttpError(400, "choose two different branches");
        const store = await open();
        const [baseSha, headSha] = [await branchHead(store, base), await branchHead(store, head)];
        if (await hasAncestor(store, baseSha, headSha)) throw new HttpError(400, `${head} has nothing that ${base} lacks`);
        const duplicate = () => new HttpError(409, `a pull request from ${head} into ${base} is already open`);
        // asked first so a refused request doesn't use up a number; the unique index settles races
        if (await auth.c.pulls.findOne({ repo: repo._id, base, head, state: "open" })) throw duplicate();
        const counter = await auth.c.counters.findOneAndUpdate(
          { _id: repo._id },
          { $inc: { seq: 1 } },
          { upsert: true, returnDocument: "after" },
        );
        const now = new Date();
        const doc: PullDoc = {
          _id: new ObjectId(),
          repo: repo._id,
          number: counter!.seq,
          title,
          body,
          base,
          head,
          state: "open",
          author: p!.user._id,
          createdAt: now,
        };
        try {
          await auth.c.pulls.insertOne(doc);
        } catch (e) {
          if (e instanceof MongoServerError && e.code === 11000) {
            throw duplicate();
          }
          throw e;
        }
        // never awaited: opening a pull request must not wait for, or fail with, the model
        if (repo.aiReview) void ai.start(repo, doc).catch((e) => console.error("ovc-ai could not start:", e));
        return json((await describe(auth, [doc]))[0], 201);
      }

      case "GET pulls/:": {
        const pull = await find();
        const store = await open();
        // an open pull request follows its branches; a finished one keeps the commits it ended with
        const baseSha = pull.state === "open" ? await store.getRef(pull.base) : pull.baseSha!;
        const headSha = pull.state === "open" ? await store.getRef(pull.head) : pull.headSha!;
        // before the comments: the job posts its comment first, so "done" never arrives without it
        const review = await latestReview(auth, pull._id);
        const comments = await auth.c.comments.find({ pull: pull._id }).sort({ createdAt: 1 }).toArray();
        const name = await usernames(auth, [...comments.map((c) => c.author), ...(pull.assignees ?? [])]);
        const c = baseSha && headSha ? await compare(store, baseSha, headSha) : null;

        let mergeable: "clean" | "conflicts" | "empty" | "missing-branch" | null = null;
        let conflicts: { path: string; kind: string }[] = [];
        if (pull.state === "open") {
          if (!c) mergeable = "missing-branch";
          else if (!c.ahead || !c.ancestor) mergeable = "empty";
          else {
            const preview = await mergePreview(store, { name: pull.base, commit: baseSha! }, { name: pull.head, commit: headSha! });
            conflicts = conflictList(preview.conflicts);
            mergeable = conflicts.length ? "conflicts" : "clean";
          }
        }
        // the pull request still opens if CI's records can't be read
        const checks = actions && headSha
          ? await actions.checks(repo._id.toHexString(), store, headSha, pull.head, c?.files.map((f) => f.path) ?? []).catch((e) => (console.error("reading checks failed:", e), null))
          : null;
        return json({
          assignees: (pull.assignees ?? []).map(name),
          assignable: canWrite ? (await assignable(auth, repo)).map((u) => u.username) : [],
          checks,
          pull: (await describe(auth, [pull]))[0],
          comments: comments.map((x) => ({
            id: x._id.toHexString(),
            author: x.bot ? "ovc-ai" : name(x.author),
            bot: x.bot === true,
            body: x.body,
            createdAt: x.createdAt,
          })),
          ai: {
            ...aiSettings(repo),
            canRun: canWrite,
            review,
          },
          headSha,
          mergeable,
          conflicts,
          commits: c?.commits ?? [],
          files: c?.files ?? [],
          summary: c?.summary ?? { filesCount: 0, additions: 0, deletions: 0 },
          canMerge: canWrite,
          canClose: canWrite || pull.author.equals(p!.user._id),
        });
      }

      case "PATCH pulls/:": {
        const b = await input();
        const pull = await find();
        if (!canWrite && !pull.author.equals(p!.user._id)) throw new HttpError(403, "only the author or a writer can do that");
        const edit: Partial<PullDoc> = {};
        if (b.title !== undefined) edit.title = text(b.title, "title", MAX_TITLE, true);
        if (b.body !== undefined) edit.body = text(b.body, "body", MAX_BODY, false);
        const edited = Object.keys(edit).length > 0;
        if (edited) await auth.c.pulls.updateOne({ _id: pull._id }, { $set: edit });
        if (edited && b.state === undefined) return json({ ok: true });
        if (pull.state === "merged") throw new HttpError(400, "the pull request is already merged");
        if (b.state !== "open" && b.state !== "closed") throw new HttpError(400, 'state must be "open" or "closed"');
        if (b.state === pull.state) return json({ ok: true });
        const store = await open();
        try {
          if (b.state === "closed") {
            // remember what was compared, so the page stays the same after the branches move
            const baseSha = (await store.getRef(pull.base)) ?? undefined;
            const headSha = (await store.getRef(pull.head)) ?? undefined;
            await auth.c.pulls.updateOne({ _id: pull._id, state: "open" }, { $set: { state: "closed", closedAt: new Date(), baseSha, headSha } });
          } else {
            await branchHead(store, pull.base);
            await branchHead(store, pull.head);
            await auth.c.pulls.updateOne({ _id: pull._id, state: "closed" }, { $set: { state: "open" }, $unset: { closedAt: "", baseSha: "", headSha: "" } });
          }
        } catch (e) {
          if (e instanceof MongoServerError && e.code === 11000) throw new HttpError(409, "another pull request for these branches is open");
          throw e;
        }
        return json({ ok: true });
      }

      case "POST pulls/:/comments": {
        const b = await input();
        const pull = await find();
        const doc = { _id: new ObjectId(), repo: repo._id, pull: pull._id, author: p!.user._id, body: text(b.body, "comment", MAX_BODY, true), createdAt: new Date() };
        await auth.c.comments.insertOne(doc);
        return json({ id: doc._id.toHexString() }, 201);
      }

      case "POST pulls/:/merge": {
        const b = await input();
        if (!canWrite) throw new HttpError(403, "write access required to merge");
        const pull = await find();
        if (pull.state !== "open") throw new HttpError(400, `the pull request is ${pull.state}`);
        const store = await open();
        const [baseSha, headSha] = [await branchHead(store, pull.base), await branchHead(store, pull.head)];
        // never merge commits the person didn't see
        if (b.head !== headSha) throw new HttpError(409, `${pull.head} has new commits; review them and merge again`);
        if (await hasAncestor(store, baseSha, headSha)) throw new HttpError(400, `${pull.base} already has every commit of ${pull.head}`);
        // unlike the page, this does not carry on when CI's records can't be read
        if (actions) {
          const paths = (await compare(store, baseSha, headSha)).files.map((f) => f.path);
          const { blocked } = await actions.checks(repo._id.toHexString(), store, headSha, pull.head, paths);
          if (blocked.length) throw new HttpError(409, `checks have not passed: ${blocked.join(", ")}`);
        }
        const mergeCommit = await mergeBranches(
          store,
          { name: pull.base, commit: baseSha },
          { name: pull.head, commit: headSha },
          { name: p!.user.username, email: p!.user.email },
          `Merge pull request #${pull.number} from ${pull.head}\n\n${pull.title}`,
        );
        await auth.c.pulls.updateOne(
          { _id: pull._id },
          { $set: { state: "merged", mergedAt: new Date(), mergedBy: p!.user._id, mergeCommit, baseSha, headSha } },
        );
        return json({ commit: mergeCommit });
      }
    }
    return new Response("Not Found", { status: 404 });
  } catch (e) {
    return errorResponse(e);
  }
}
