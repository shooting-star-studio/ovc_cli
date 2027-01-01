/**
 * Accounts, tokens and permissions against a real MongoDB + S3. Skipped unless OVC_TEST_MONGO_URL
 * is set; see tests/cloud.test.ts for starting the containers.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3Client } from "bun";
import { MongoClient, ObjectId } from "mongodb";
import { sha256 } from "@ovc/shared/core/hash.ts";
import { Repository } from "@ovc/shared/storage/repository.ts";
import { push } from "@ovc/shared/storage/sync.ts";
import { open } from "../src/auth/seal.ts";
import { Auth } from "../src/auth/service.ts";
import { createServer } from "../src/index.ts";
import { cloudProvider } from "../src/store/cloud.ts";

const MONGO = process.env.OVC_TEST_MONGO_URL;
const run = Date.now().toString(36);
const dbName = `ovc_authtest_${run}`;
const PROXY_SECRET = "proxy-secret-for-tests";
const SECRETS_KEY = "secrets-key-for-tests";
const s3cfg = {
  endpoint: process.env.OVC_TEST_S3_ENDPOINT ?? "http://127.0.0.1:9100",
  bucket: process.env.OVC_TEST_S3_BUCKET ?? "ovc-objects-test",
  accessKeyId: process.env.OVC_TEST_S3_KEY ?? "ovctest",
  secretAccessKey: process.env.OVC_TEST_S3_SECRET ?? "ovctest-secret",
};
const s3prefix = `authtest-${run}/`;

describe.skipIf(!MONGO)("auth", () => {
  let server: ReturnType<typeof createServer>;
  let provider: Awaited<ReturnType<typeof cloudProvider>>;
  let auth: Auth;
  let base: string;
  const tmp: string[] = [];

  /** Calls the api the way the Next.js proxy does (session) or the CLI does (token). */
  const api = async (method: string, path: string, opts: { sid?: string; token?: string; body?: unknown; proxy?: boolean } = {}) => {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (opts.sid) headers.Authorization = `Session ${opts.sid}`;
    if (opts.sid && opts.proxy !== false) headers["X-OVC-Proxy-Secret"] = PROXY_SECRET;
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(base + path, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) });
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { status: res.status, json };
  };

  /** `ovc push` with a token, as the CLI does it: OVC_TOKEN overrides the saved tokens. */
  const pushAs = async (token: string, repo: Repository, url: string, opts?: { batchBytes?: number }) => {
    process.env.OVC_TOKEN = token;
    try {
      return await push(repo, url, "main", opts);
    } finally {
      delete process.env.OVC_TOKEN;
    }
  };

  const newRepo = async (file: string, content: string) => {
    const d = await mkdtemp(join(tmpdir(), "ovc-auth-"));
    tmp.push(d);
    const r = await Repository.init(d);
    await Bun.write(join(d, file), content);
    await r.add(["."]);
    await r.commit(`add ${file}`);
    return r;
  };

  let alice: { sid: string };
  let bob: { sid: string };

  beforeAll(async () => {
    provider = await cloudProvider({
      mongoUrl: MONGO!,
      mongoDb: dbName,
      s3: s3cfg,
      prefix: s3prefix,
    });
    auth = await Auth.create(provider.db, { signup: "open", proxySecret: PROXY_SECRET, secretsKey: SECRETS_KEY });
    server = createServer(tmpdir(), 0, false, provider, auth);
    base = `http://localhost:${server.port}`;
  }, 30_000);
  afterAll(async () => {
    server.stop(true);
    const mongo = await new MongoClient(MONGO!).connect();
    await mongo.db(dbName).dropDatabase();
    await mongo.close();
    await provider.close?.();
    for (const d of tmp) await rm(d, { recursive: true, force: true });
  });

  test("sign up, log in, me; bad input and duplicates refused", async () => {
    const a = await api("POST", "/auth/signup", { body: { username: "Alice", email: "alice@example.com", password: "correct horse" } });
    expect(a.status).toBe(201);
    expect(a.json.user.username).toBe("alice");
    expect(a.json.user.passwordHash).toBeUndefined();
    alice = { sid: a.json.session.sid };

    expect((await api("POST", "/auth/signup", { body: { username: "alice", email: "x@example.com", password: "12345678" } })).status).toBe(409);
    expect((await api("POST", "/auth/signup", { body: { username: "api", email: "y@example.com", password: "12345678" } })).status).toBe(400);
    expect((await api("POST", "/auth/signup", { body: { username: "zed", email: "z@example.com", password: "short" } })).status).toBe(400);

    const b = await api("POST", "/auth/signup", { body: { username: "bob", email: "bob@example.com", password: "bob password" } });
    bob = { sid: b.json.session.sid };

    expect((await api("POST", "/auth/login", { body: { username: "alice", password: "wrong" } })).status).toBe(401);
    const login = await api("POST", "/auth/login", { body: { username: "alice@example.com", password: "correct horse" } });
    expect(login.status).toBe(200);
    expect(login.json.session.sid).toBeString();

    expect((await api("GET", "/auth/me")).status).toBe(401);
    const me = await api("GET", "/auth/me", { sid: alice.sid });
    expect(me.json).toMatchObject({ user: { username: "alice" }, via: "session" });
    // the session alone is useless without the web proxy's secret
    expect((await api("GET", "/auth/me", { sid: alice.sid, proxy: false })).status).toBe(401);
  });

  test("closed sign-up", async () => {
    const closed = new Auth(provider.db, { signup: "closed" });
    await expect(closed.signup({ username: "carol", email: "c@example.com", password: "12345678" })).rejects.toThrow("closed");
  });

  test("repeated failed logins lock the username out", async () => {
    await auth.createUser({ username: "mallory", email: "m@example.com", password: "mallory password" });
    for (let i = 0; i < 10; i++) await api("POST", "/auth/login", { body: { username: "mallory", password: "nope" } });
    // the IP limit is looser, so other users behind the same address can still log in
    expect((await api("POST", "/auth/login", { body: { username: "bob", password: "bob password" } })).status).toBe(200);
    const r = await api("POST", "/auth/login", { body: { username: "mallory", password: "mallory password" } });
    expect(r.status).toBe(429);
  });

  test("repos, tokens and the permission rules for push", async () => {
    expect((await api("POST", "/repos", { sid: alice.sid, body: { name: "demo" } })).status).toBe(201);
    expect((await api("POST", "/repos", { sid: alice.sid, body: { name: "other" } })).status).toBe(201);
    expect((await api("POST", "/repos", { sid: alice.sid, body: { name: "Demo" } })).status).toBe(409);
    expect((await api("POST", "/repos", { sid: alice.sid, body: { name: "../x" } })).status).toBe(400);

    const mk = async (sid: string, scopes: unknown, expiresInDays: number | null = 7) =>
      (await api("POST", "/tokens", { sid, body: { name: "laptop", expiresInDays, scopes } })).json;
    const write = await mk(alice.sid, [{ repo: "alice/demo", perm: "write" }]);
    expect(write.token).toStartWith("ovc_pat_");
    expect(write.scopes).toEqual([{ repo: "alice/demo", perm: "write" }]);
    const read = await mk(alice.sid, [{ repo: "alice/demo", perm: "read" }]);
    const otherOnly = await mk(alice.sid, [{ repo: "alice/other", perm: "write" }]);
    // the token is shown once: listing never includes it
    const listed = await api("GET", "/tokens", { sid: alice.sid });
    expect(listed.json.tokens).toHaveLength(3);
    expect(JSON.stringify(listed.json)).not.toContain(write.token);
    // a token can't mint tokens or manage members: those need the web session
    expect((await api("POST", "/tokens", { token: write.token, body: { name: "x", scopes: [{ repo: "*", perm: "write" }] } })).status).toBe(403);
    // scope to a repo you can't access is refused
    expect((await api("POST", "/tokens", { sid: bob.sid, body: { name: "x", scopes: [{ repo: "alice/demo", perm: "read" }] } })).status).toBe(400);

    const url = `${base}/alice/demo`;
    const work = await newRepo("a.txt", "hello");
    // anonymous -> 401, read token -> 403, token for another repo -> 404, write token -> ok
    expect((await fetch(`${url}/api/sync/ref`)).status).toBe(401);
    await expect(pushAs(read.token, work, url)).rejects.toThrow("403");
    await expect(pushAs(otherOnly.token, work, url)).rejects.toThrow("404");
    expect((await pushAs(write.token, work, url)).pushed).toBe(true);
    // the read token can read what was pushed
    const ref = await fetch(`${url}/api/sync/ref`, { headers: { Authorization: `Bearer ${read.token}` } });
    expect(((await ref.json()) as any).commit).toBe(await work.headCommit());

    // revoking takes effect immediately
    expect((await api("DELETE", `/tokens/${read.id}`, { sid: alice.sid })).status).toBe(200);
    expect((await api("GET", "/auth/me", { token: read.token })).status).toBe(401);

    // expired tokens are refused even before Mongo's TTL removes them
    await auth.c.tokens.updateOne({ _id: sha256(otherOnly.token) }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await api("GET", "/auth/me", { token: otherOnly.token })).status).toBe(401);

    // legacy /api/* has no repository when accounts are on
    expect((await fetch(`${base}/api/sync/ref`, { headers: { Authorization: `Bearer ${write.token}` } })).status).toBe(404);
  });

  test("members: outsiders get 404, an added writer can push, a token never exceeds the role", async () => {
    const url = `${base}/alice/demo`;
    const bobAll = (await api("POST", "/tokens", { sid: bob.sid, body: { name: "b", expiresInDays: null, scopes: [{ repo: "*", perm: "write" }] } })).json;
    expect((await api("GET", "/repos/alice/demo", { sid: bob.sid })).status).toBe(404);
    expect((await fetch(`${url}/api/sync/ref`, { headers: { Authorization: `Bearer ${bobAll.token}` } })).status).toBe(404);

    // only owners manage members
    expect((await api("POST", "/repos/alice/demo/members", { sid: bob.sid, body: { username: "bob", role: "owner" } })).status).toBe(404);
    expect((await api("POST", "/repos/alice/demo/members", { sid: alice.sid, body: { username: "bob", role: "read" } })).status).toBe(200);
    expect((await api("POST", "/repos/alice/demo/members", { sid: bob.sid, body: { username: "bob", role: "owner" } })).status).toBe(403);

    // bob's token says write, but bob is only a reader -> 403 on push
    const bobWork = await newRepo("b.txt", "from bob");
    const remoteHead = (await (await fetch(`${url}/api/sync/ref`, { headers: { Authorization: `Bearer ${bobAll.token}` } })).json()) as any;
    expect(remoteHead.commit).toBeString();
    await expect(pushAs(bobAll.token, bobWork, url)).rejects.toThrow("403");

    // promoted to writer, his push is checked like anyone's: unrelated history -> 409, not 403
    await api("POST", "/repos/alice/demo/members", { sid: alice.sid, body: { username: "bob", role: "write" } });
    await expect(pushAs(bobAll.token, bobWork, url)).rejects.toThrow("fetch them first");

    const repos = await api("GET", "/repos", { token: bobAll.token });
    expect(repos.json.repos).toEqual([expect.objectContaining({ fullName: "alice/demo", role: "write" })]);
    const members = await api("GET", "/repos/alice/demo/members", { sid: bob.sid });
    expect(members.json.members.map((m: any) => [m.username, m.role])).toEqual([["alice", "owner"], ["bob", "write"]]);

    // the last owner can't leave or be demoted
    expect((await api("DELETE", "/repos/alice/demo/members/alice", { sid: alice.sid })).status).toBe(400);
    expect((await api("DELETE", "/repos/alice/demo/members/bob", { sid: alice.sid })).status).toBe(200);
    expect((await api("GET", "/repos/alice/demo", { sid: bob.sid })).status).toBe(404);
  });

  test("a big push goes up in several batches; a token clone reads it back", async () => {
    await api("POST", "/repos", { sid: alice.sid, body: { name: "big" } });
    const t = (await api("POST", "/tokens", { sid: alice.sid, body: { name: "big", expiresInDays: 1, scopes: [{ repo: "alice/big", perm: "write" }] } })).json;
    const work = await newRepo("f0.bin", crypto.getRandomValues(new Uint8Array(40_000)).join(","));
    for (let i = 1; i < 6; i++) await Bun.write(join(work.root, `f${i}.bin`), crypto.getRandomValues(new Uint8Array(40_000)).join(","));
    await work.add(["."]);
    await work.commit("big files");
    const res = await pushAs(t.token, work, `${base}/alice/big`, { batchBytes: 100_000 });
    expect(res.pushed).toBe(true);
    expect(res.batches).toBeGreaterThan(2);

    process.env.OVC_TOKEN = t.token;
    try {
      const clone = await newRepo("x", "x"); // any repo to fetch into
      const { fetchHistory, fetchBlobs, fetchObject } = await import("@ovc/shared/storage/sync.ts");
      const head = await fetchHistory(clone, `${base}/alice/big`);
      expect(head).toBe((await work.headCommit())!);
      const { readCommit, readTree } = await import("@ovc/shared/storage/objects.ts");
      const entries = await readTree(clone.ovc, (await readCommit(clone.ovc, head)).treeHash);
      // the daemon's path: the repo prefix is kept and the token sent
      const blob = await fetchObject(`${base}/alice/big`, entries[0]!.hash);
      expect(blob.length).toBe(entries[0]!.size);
      expect(await fetchBlobs(clone, `${base}/alice/big`, entries.map((e) => e.hash))).toBe(entries.length);
    } finally {
      delete process.env.OVC_TOKEN;
    }
  });

  test("a new repository is empty until the first push; then it can be cloned", async () => {
    await api("POST", "/repos", { sid: alice.sid, body: { name: "fresh" } });
    expect((await api("GET", "/alice/fresh/api/sync/ref", { sid: alice.sid })).json.commit).toBeNull();
    const t = (await api("POST", "/tokens", { sid: alice.sid, body: { name: "f", expiresInDays: 1, scopes: [{ repo: "alice/fresh", perm: "write" }] } })).json;
    // what the empty-repository page tells the user to run
    const first = await newRepo("README.md", "# fresh\n");
    expect((await pushAs(t.token, first, `${base}/alice/fresh`)).pushed).toBe(true);
    process.env.OVC_TOKEN = t.token;
    try {
      const { fetchHistory } = await import("@ovc/shared/storage/sync.ts");
      const d = await mkdtemp(join(tmpdir(), "ovc-fresh-"));
      tmp.push(d);
      expect(await fetchHistory(await Repository.init(d), `${base}/alice/fresh`)).toBe((await first.headCommit())!);
    } finally {
      delete process.env.OVC_TOKEN;
    }
  });

  test("a repository pushed with only master is shown from master", async () => {
    await api("POST", "/repos", { sid: alice.sid, body: { name: "old" } });
    const shown = async () => (await api("GET", "/repos/alice/old", { sid: alice.sid })).json.defaultBranch;
    expect(await shown()).toBe("main"); // empty: where the first push should go
    const t = (await api("POST", "/tokens", { sid: alice.sid, body: { name: "o", expiresInDays: 1, scopes: [{ repo: "alice/old", perm: "write" }] } })).json;
    const repo = await newRepo("a.txt", "a");
    process.env.OVC_TOKEN = t.token;
    try {
      await push(repo, `${base}/alice/old`, "master");
    } finally {
      delete process.env.OVC_TOKEN;
    }
    expect(await shown()).toBe("master");
    const listed = (await api("GET", "/repos", { sid: alice.sid })).json.repos.find((r: any) => r.name === "old");
    expect(listed.defaultBranch).toBe("master");
    expect((await api("GET", "/alice/old/api/commits", { sid: alice.sid })).json.commits).toHaveLength(1);
  });

  test("secrets and variables: owners only, secret values encrypted and never returned", async () => {
    expect((await api("POST", "/repos", { sid: alice.sid, body: { name: "vault" } })).status).toBe(201);
    expect((await api("POST", "/repos/alice/vault/members", { sid: alice.sid, body: { username: "bob", role: "write" } })).status).toBe(200);
    const at = "/repos/alice/vault";
    const put = (path: string, value: unknown, sid = alice.sid) => api("PUT", `${at}/${path}`, { sid, body: { value } });

    expect((await put("secrets/api_key", "s3cr3t")).json).toEqual({ name: "api_key" });
    expect((await put("secrets/API_KEY", "s3cr3t-2")).status).toBe(200); // same name ignoring case, replaced
    const listed = (await api("GET", `${at}/secrets`, { sid: alice.sid })).json.secrets;
    expect(listed.map((s: any) => Object.keys(s).sort())).toEqual([["createdAt", "name", "updatedAt"]]);

    const doc = (await auth.c.secrets.findOne({ "_id.name": "API_KEY" }))!;
    expect(doc.sealed).not.toContain("s3cr3t");
    const context = `${doc._id.repo.toHexString()}/API_KEY`;
    expect(open(doc.sealed, SECRETS_KEY, context)).toBe("s3cr3t-2");
    expect(() => open(doc.sealed, SECRETS_KEY, `${context}X`)).toThrow();

    expect((await put("variables/region", "ap-1")).json).toEqual({ name: "region", value: "ap-1" });
    expect(listed[0].name).toBe("API_KEY"); // the latest spelling
    expect((await api("GET", `${at}/variables`, { sid: alice.sid })).json.variables[0].value).toBe("ap-1");

    for (const bad of ["1ST", "has-dash", "github_token"]) expect((await put(`secrets/${bad}`, "x")).status).toBe(400);
    expect((await put("variables/EMPTY", "")).status).toBe(400);
    expect((await put("variables/BIG", "x".repeat(48 * 1024 + 1))).status).toBe(400);

    // a writer can neither see nor change them, and neither can an owner's access token
    expect((await api("GET", `${at}/secrets`, { sid: bob.sid })).status).toBe(403);
    expect((await put("variables/REGION", "evil", bob.sid)).status).toBe(403);
    const t = await api("POST", "/tokens", { sid: alice.sid, body: { name: "cfg", scopes: [{ repo: "*", perm: "write" }] } });
    expect((await api("GET", `${at}/variables`, { token: t.json.token })).status).toBe(403);

    expect((await api("DELETE", `${at}/variables/region`, { sid: alice.sid })).status).toBe(200);
    expect((await api("DELETE", `${at}/variables/region`, { sid: alice.sid })).status).toBe(404);
    expect((await api("DELETE", at, { sid: alice.sid })).status).toBe(200);
    expect(await auth.c.secrets.countDocuments({ "_id.repo": doc._id.repo })).toBe(0);
  });

  test("deleting a repository: owners only, from a session; data purged and the name reusable", async () => {
    await api("POST", "/repos", { sid: alice.sid, body: { name: "doomed" } });
    await api("POST", "/repos/alice/doomed/members", { sid: alice.sid, body: { username: "bob", role: "write" } });
    const t = (await api("POST", "/tokens", { sid: alice.sid, body: { name: "d", expiresInDays: 1, scopes: [{ repo: "alice/doomed", perm: "write" }] } })).json;
    expect((await pushAs(t.token, await newRepo("a.txt", "a"), `${base}/alice/doomed`)).pushed).toBe(true);
    const id = (await api("GET", "/repos/alice/doomed", { sid: alice.sid })).json.id as string;
    const objectsOf = async () => (await new S3Client(s3cfg).list({ prefix: `${s3prefix}${id}/` })).contents?.length ?? 0;
    expect(await objectsOf()).toBeGreaterThan(0);

    expect((await api("DELETE", "/repos/alice/doomed", { sid: bob.sid })).status).toBe(403); // writer, not owner
    expect((await api("DELETE", "/repos/alice/doomed", { token: t.token })).status).toBe(403); // token, not session
    expect((await api("DELETE", "/repos/alice/doomed", { sid: alice.sid })).status).toBe(200);

    expect((await api("GET", "/repos/alice/doomed", { sid: alice.sid })).status).toBe(404);
    expect((await api("GET", "/repos/alice/doomed", { sid: bob.sid })).status).toBe(404);
    expect((await api("GET", "/alice/doomed/api/sync/ref", { token: t.token })).status).toBe(404);
    expect(await objectsOf()).toBe(0);
    expect(await provider.db.collection("refs").countDocuments({ "_id.r": id })).toBe(0);
    expect(await auth.c.members.countDocuments({ "_id.repo": new ObjectId(id) })).toBe(0);
    expect((await api("GET", "/tokens", { sid: alice.sid })).json.tokens.find((x: any) => x.name === "d").scopes).toEqual([]);

    // same name again: a new, empty repository
    expect((await api("POST", "/repos", { sid: alice.sid, body: { name: "doomed" } })).status).toBe(201);
    expect((await api("GET", "/alice/doomed/api/sync/ref", { sid: alice.sid })).json.commit).toBeNull();
  });

  test("organizations: names, roles, base role and repositories", async () => {
    const carol = (await api("POST", "/auth/signup", { body: { username: "carol", email: "carol@example.com", password: "carol password" } })).json.session;

    // names share the namespace with users
    expect((await api("POST", "/orgs", { sid: alice.sid, body: { name: "bob" } })).status).toBe(409);
    expect((await api("POST", "/orgs", { sid: alice.sid, body: { name: "new" } })).status).toBe(400);
    const made = await api("POST", "/orgs", { sid: alice.sid, body: { name: "Acme", displayName: "Acme Inc." } });
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({ name: "acme", displayName: "Acme Inc.", baseRole: "read", role: "owner" });
    expect((await api("POST", "/orgs", { sid: bob.sid, body: { name: "acme" } })).status).toBe(409);
    expect((await api("POST", "/auth/signup", { body: { username: "acme", email: "acme@example.com", password: "12345678" } })).status).toBe(409);

    // outsiders can't see it or create repositories in it
    expect((await api("GET", "/orgs/acme", { sid: bob.sid })).status).toBe(404);
    expect((await api("POST", "/repos", { sid: bob.sid, body: { owner: "acme", name: "site" } })).status).toBe(404);
    const repo = await api("POST", "/repos", { sid: alice.sid, body: { owner: "acme", name: "site" } });
    expect(repo.status).toBe(201);
    expect(repo.json).toMatchObject({ fullName: "acme/site", role: "owner" });

    // a member gets the base role on every repository; only owners manage the org
    expect((await api("POST", "/orgs/acme/members", { sid: alice.sid, body: { username: "bob", role: "member" } })).status).toBe(200);
    expect((await api("GET", "/repos/acme/site", { sid: bob.sid })).json.role).toBe("read");
    expect((await api("GET", "/repos", { sid: bob.sid })).json.repos.map((r: any) => r.fullName)).toContain("acme/site");
    expect((await api("POST", "/orgs/acme/members", { sid: bob.sid, body: { username: "carol", role: "member" } })).status).toBe(403);
    expect((await api("PATCH", "/orgs/acme", { sid: bob.sid, body: { baseRole: "write" } })).status).toBe(403);

    // a direct repository role raises the base role; base "none" leaves only direct roles
    await api("POST", "/repos/acme/site/members", { sid: alice.sid, body: { username: "bob", role: "write" } });
    expect((await api("GET", "/repos/acme/site", { sid: bob.sid })).json.role).toBe("write");
    expect((await api("PATCH", "/orgs/acme", { sid: alice.sid, body: { baseRole: "none" } })).json.baseRole).toBe("none");
    await api("DELETE", "/repos/acme/site/members/bob", { sid: alice.sid });
    expect((await api("GET", "/repos/acme/site", { sid: bob.sid })).status).toBe(404);
    // members can still create repositories, and own the ones they create
    expect((await api("POST", "/repos", { sid: bob.sid, body: { owner: "acme", name: "bobs" } })).status).toBe(201);
    expect((await api("GET", "/repos/acme/bobs", { sid: bob.sid })).json.role).toBe("owner");

    // org owners are owners of every org repository
    await api("POST", "/orgs/acme/members", { sid: alice.sid, body: { username: "carol", role: "owner" } });
    expect((await api("GET", "/repos/acme/site", { sid: carol.sid })).json.role).toBe("owner");
    expect((await api("GET", "/orgs/acme/members", { sid: bob.sid })).json.members.map((m: any) => [m.username, m.role]))
      .toEqual([["alice", "owner"], ["bob", "member"], ["carol", "owner"]]);
    expect((await api("GET", "/orgs", { sid: bob.sid })).json.orgs).toEqual([expect.objectContaining({ name: "acme", role: "member" })]);

    // the last owner stays; members may leave; an org with repositories can't be deleted
    await api("DELETE", "/orgs/acme/members/carol", { sid: alice.sid });
    expect((await api("DELETE", "/orgs/acme/members/alice", { sid: alice.sid })).status).toBe(400);
    expect((await api("POST", "/orgs/acme/members", { sid: alice.sid, body: { username: "alice", role: "member" } })).status).toBe(400);
    expect((await api("DELETE", "/orgs/acme/members/bob", { sid: bob.sid })).status).toBe(200);
    expect((await api("GET", "/repos/acme/bobs", { sid: bob.sid })).json.role).toBe("owner");
    expect((await api("DELETE", "/orgs/acme", { sid: alice.sid })).status).toBe(400);
    await api("DELETE", "/repos/acme/site", { sid: alice.sid });
    await api("DELETE", "/repos/acme/bobs", { sid: alice.sid });
    expect((await api("DELETE", "/orgs/acme", { sid: alice.sid })).status).toBe(200);
    expect((await api("GET", "/orgs/acme", { sid: alice.sid })).status).toBe(404);
  });

  test("logout ends the session", async () => {
    const s = (await api("POST", "/auth/login", { body: { username: "bob", password: "bob password" } })).json.session.sid;
    expect((await api("GET", "/auth/me", { sid: s })).status).toBe(200);
    await api("POST", "/auth/logout", { sid: s });
    expect((await api("GET", "/auth/me", { sid: s })).status).toBe(401);
  });
});
