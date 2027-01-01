/**
 * Pull requests against a real MongoDB + S3. Skipped unless OVC_TEST_MONGO_URL is set; see
 * tests/cloud.test.ts for starting the containers.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import { Repository } from "@ovc/shared/storage/repository.ts";
import { push } from "@ovc/shared/storage/sync.ts";
import { Actions } from "../src/actions/service.ts";
import { Auth } from "../src/auth/service.ts";
import { createServer } from "../src/index.ts";
import { cloudProvider } from "../src/store/cloud.ts";

const MONGO = process.env.OVC_TEST_MONGO_URL;
const run = Date.now().toString(36);
const dbName = `ovc_pulltest_${run}`;
const s3cfg = {
  endpoint: process.env.OVC_TEST_S3_ENDPOINT ?? "http://127.0.0.1:9100",
  bucket: process.env.OVC_TEST_S3_BUCKET ?? "ovc-objects-test",
  accessKeyId: process.env.OVC_TEST_S3_KEY ?? "ovctest",
  secretAccessKey: process.env.OVC_TEST_S3_SECRET ?? "ovctest-secret",
};

describe.skipIf(!MONGO)("pull requests", () => {
  let server: ReturnType<typeof createServer>;
  let provider: Awaited<ReturnType<typeof cloudProvider>>;
  let base: string;
  let actions: Actions;
  let dir: string;
  let repo: Repository;
  let token: string;
  const branches = new Set(["main"]);
  const sid: Record<string, string> = {};

  const api = async (method: string, path: string, who = "alice", body?: unknown) => {
    const headers = { Authorization: `Session ${sid[who]}`, "Content-Type": "application/json" };
    const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    return { status: res.status, json: (await res.json().catch(() => null)) as any };
  };
  const at = "/repos/alice/demo";

  /** Commits `files` on `branch` (made from the current one if new) and pushes it. */
  const commit = async (branch: string, files: Record<string, string>, message: string) => {
    const known = branches.has(branch);
    branches.add(branch);
    if (await repo.headCommit()) await repo.checkout(branch, !known); // a new repository is already on main
    for (const [name, content] of Object.entries(files)) await Bun.write(join(dir, name), content);
    await repo.add(["."]);
    await repo.commit(message);
    process.env.OVC_TOKEN = token;
    try {
      await push(repo, `${base}/alice/demo`, branch);
    } finally {
      delete process.env.OVC_TOKEN;
    }
  };

  beforeAll(async () => {
    provider = await cloudProvider({ mongoUrl: MONGO!, mongoDb: dbName, s3: s3cfg, prefix: `pulltest-${run}/` });
    const auth = await Auth.create(provider.db, { signup: "open" });
    actions = await Actions.create(provider.db, provider, "http://unused", "dispatch");
    server = createServer(tmpdir(), 0, false, provider, auth, actions);
    base = `http://localhost:${server.port}`;
    for (const username of ["alice", "bob", "eve"]) {
      const res = await fetch(`${base}/auth/signup`, {
        method: "POST",
        body: JSON.stringify({ username, email: `${username}@example.com`, password: "password-123" }),
      });
      sid[username] = ((await res.json()) as any).session.sid;
    }
    await api("POST", "/repos", "alice", { name: "demo" });
    await api("POST", `${at}/members`, "alice", { username: "bob", role: "read" });
    token = (await api("POST", "/tokens", "alice", { name: "cli", scopes: [{ repo: "*", perm: "write" }] })).json.token;
    dir = await mkdtemp(join(tmpdir(), "ovc-pull-"));
    repo = await Repository.init(dir);
    await commit("main", { "a.txt": "one\ntwo\nthree\n" }, "first");
  }, 30_000);
  afterAll(async () => {
    server.stop(true);
    const mongo = await new MongoClient(MONGO!).connect();
    await mongo.db(dbName).dropDatabase();
    await mongo.close();
    await rm(dir, { recursive: true, force: true });
    await provider.close?.();
  });

  test("open, comment, merge: main gets a two-parent commit with both sides", async () => {
    await commit("feature", { "b.txt": "feature\n" }, "add b");
    await repo.checkout("main");
    await commit("main", { "c.txt": "main\n" }, "add c");

    const made = await api("POST", `${at}/pulls`, "bob", { title: "Add b", body: "please", base: "main", head: "feature" });
    expect(made.status).toBe(201);
    expect(made.json).toMatchObject({ number: 1, state: "open", author: "bob" });
    expect((await api("POST", `${at}/pulls`, "bob", { title: "again", base: "main", head: "feature" })).status).toBe(409);
    expect((await api("POST", `${at}/pulls/1/comments`, "bob", { body: "ready" })).status).toBe(201);
    expect((await api("PATCH", `${at}/pulls/1`, "bob", { body: "## why\n- b" })).status).toBe(200); // the author, a reader
    expect((await api("PATCH", `${at}/pulls/1`, "bob", { title: " " })).status).toBe(400);
    expect((await api("GET", `${at}/pulls/1`)).json.pull).toMatchObject({ title: "Add b", body: "## why\n- b", state: "open" });

    const seen = (await api("GET", `${at}/pulls/1`)).json;
    expect(seen.mergeable).toBe("clean");
    expect(seen.commits.map((c: any) => c.message)).toEqual(["add b"]);
    expect(seen.files.map((f: any) => f.path)).toEqual(["b.txt"]); // not main's c.txt
    expect(seen.comments.map((c: any) => c.body)).toEqual(["ready"]);

    expect((await api("POST", `${at}/pulls/1/merge`, "bob", { head: seen.headSha })).status).toBe(403); // reader
    expect((await api("POST", `${at}/pulls/1/merge`, "alice", { head: "0".repeat(64) })).status).toBe(409);
    const merged = await api("POST", `${at}/pulls/1/merge`, "alice", { head: seen.headSha });
    expect(merged.status).toBe(200);

    const log = (await api("GET", "/alice/demo/api/commits?branch=main")).json.commits;
    expect(log[0]).toMatchObject({ hash: merged.json.commit, message: "Merge pull request #1 from feature\n\nAdd b" });
    expect(log[0].parents).toHaveLength(2);
    const tree = (await api("GET", "/alice/demo/api/tree?rev=main")).json.tree;
    expect(tree.children.map((c: any) => c.name).sort()).toEqual(["a.txt", "b.txt", "c.txt"]);

    const after = (await api("GET", `${at}/pulls/1`)).json;
    expect(after.pull).toMatchObject({ state: "merged", mergedBy: "alice" });
    expect(after.files.map((f: any) => f.path)).toEqual(["b.txt"]); // frozen at the merge
    expect((await api("PATCH", `${at}/pulls/1`, "alice", { state: "open" })).status).toBe(400);
  });

  test("conflicts block the merge; close and reopen; outsiders see nothing", async () => {
    await repo.checkout("main");
    await commit("clash", { "a.txt": "one\nTHEIRS\nthree\n" }, "theirs");
    await repo.checkout("main");
    await commit("release", { "a.txt": "one\nOURS\nthree\n" }, "ours");

    const made = await api("POST", `${at}/pulls`, "alice", { title: "Clash", base: "release", head: "clash" });
    expect(made.json.number).toBe(2);
    const seen = (await api("GET", `${at}/pulls/2`)).json;
    expect(seen.mergeable).toBe("conflicts");
    expect(seen.conflicts).toEqual([{ path: "a.txt", kind: "content" }]);
    expect((await api("POST", `${at}/pulls/2/merge`, "alice", { head: seen.headSha })).status).toBe(409);

    expect((await api("PATCH", `${at}/pulls/2`, "bob", { state: "closed" })).status).toBe(403);
    expect((await api("PATCH", `${at}/pulls/2`, "alice", { state: "closed" })).status).toBe(200);
    expect((await api("GET", `${at}/pulls?state=closed`)).json.counts).toEqual({ open: 0, closed: 2 });
    expect((await api("PATCH", `${at}/pulls/2`, "alice", { state: "open" })).status).toBe(200);

    expect((await api("GET", `${at}/pulls`, "eve")).status).toBe(404);
    expect((await api("POST", `${at}/pulls`, "alice", { title: "none", base: "main", head: "feature" })).status).toBe(400);
  });

  test("writers assign people who have access", async () => {
    const made = (await api("GET", `${at}/pulls?state=closed`)).json.pulls[0];
    const path = `${at}/pulls/${made.number}`;
    expect((await api("PUT", `${path}/assignees`, "bob", { assignees: ["bob"] })).status).toBe(403);
    expect((await api("PUT", `${path}/assignees`, "alice", { assignees: ["eve"] })).status).toBe(400);
    expect((await api("PUT", `${path}/assignees`, "alice", { assignees: ["bob", "alice", "bob"] })).status).toBe(200);
    const got = (await api("GET", path)).json;
    expect(got.assignees).toEqual(["bob", "alice"]);
    expect(got.assignable).toEqual(["alice", "bob"]);
    expect((await api("GET", path, "bob")).json.assignable).toEqual([]);
  });

  test("merging waits for the CI of the head commit to be green", async () => {
    await actions.setEnabled(String((await provider.db.collection("repos").findOne({ name: "demo" }))!._id), true);
    const ci = "on: push\njobs:\n  test: { runs-on: ubuntu-latest, steps: [{ run: 'true' }] }\n";
    // a workflow that only runs by hand is not related to the pull request
    const manual = "on: workflow_dispatch\njobs:\n  ship: { runs-on: ubuntu-latest, steps: [{ run: 'true' }] }\n";
    await commit("gated", { ".ovc/workflows/ci.yml": ci, ".ovc/workflows/manual.yml": manual }, "add CI");
    const pull = (await api("POST", `${at}/pulls`, "alice", { title: "Gate", base: "main", head: "gated" })).json;
    const path = `${at}/pulls/${pull.number}`;
    for (let i = 0; i < 100 && !(await actions.jobs.countDocuments()); i++) await Bun.sleep(100);

    const seen = (await api("GET", path)).json;
    expect(seen.checks.blocked).toEqual(["ci.yml / test"]);
    const refused = await api("POST", `${path}/merge`, "alice", { head: seen.headSha });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toContain("checks have not passed");

    await actions.jobs.updateMany({}, { $set: { status: "completed", conclusion: "failure" } });
    expect((await api("POST", `${path}/merge`, "alice", { head: seen.headSha })).status).toBe(409);
    await actions.jobs.updateMany({}, { $set: { conclusion: "success" } });
    expect((await api("POST", `${path}/merge`, "alice", { head: seen.headSha })).status).toBe(200);
  }, 30_000);
});
