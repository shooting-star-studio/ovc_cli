/**
 * ovc Actions: workflow reading (always), and push -> jobs -> results through the real server,
 * playing the runner (skipped unless OVC_TEST_MONGO_URL is set; see tests/cloud.test.ts).
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { S3Client } from "bun";
import { MongoClient } from "mongodb";
import { Repository } from "@ovc/shared/storage/repository.ts";
import { push } from "@ovc/shared/storage/sync.ts";
import { Actions } from "../src/actions/service.ts";
import { condition, evaluate, expandMatrix, matchesPush, parseWorkflow, token } from "../src/actions/workflow.ts";
import { Auth } from "../src/auth/service.ts";
import { createServer } from "../src/index.ts";
import { cloudProvider } from "../src/store/cloud.ts";

describe("workflow files", () => {
  const wf = (on: string) => parseWorkflow(`on: ${on}\njobs:\n  a:\n    runs-on: ubuntu-latest\n    steps: [{ run: echo }]`);

  test("push filters", () => {
    expect(matchesPush(wf("push"), "main", [])).toBe(true);
    expect(matchesPush(wf("[workflow_dispatch]"), "main", [])).toBe(false);
    expect(matchesPush(wf("{ push: { branches: ['releases/**', '!releases/old'] } }"), "releases/1/x", [])).toBe(true);
    expect(matchesPush(wf("{ push: { branches: ['releases/**', '!releases/old'] } }"), "releases/old", [])).toBe(false);
    expect(matchesPush(wf("{ push: { paths: ['src/**'] } }"), "main", ["docs/x"])).toBe(false);
    expect(matchesPush(wf("{ push: { paths: ['**.ts'] } }"), "main", ["src/a.ts"])).toBe(true);
    expect(matchesPush(wf("{ push: { paths-ignore: ['docs/**'] } }"), "main", ["docs/x"])).toBe(false);
  });

  test("refuses what it cannot run like GitHub", () => {
    expect(() => parseWorkflow("on: push\njobs:\n  a:\n    runs-on: x\n    needs: b\n    steps: [{run: x}]")).toThrow("unknown job");
    expect(() => parseWorkflow("on: push\njobs:\n  a:\n    runs-on: x\n    needs: a\n    steps: [{run: x}]")).toThrow("cycle");
    expect(() => parseWorkflow("on: push\njobs:\n  a:\n    runs-on: x\n    services: {}\n    steps: [{run: x}]")).toThrow("not supported");
  });

  test("matrix include and exclude", () => {
    expect(expandMatrix({ os: ["a", "b"], v: [1, 2], exclude: [{ os: "b", v: 2 }], include: [{ v: 1, extra: true }, { os: "c" }] }))
      .toEqual([{ os: "a", v: 1, extra: true }, { os: "a", v: 2 }, { os: "b", v: 1, extra: true }, { os: "c" }]);
  });

  test("expressions", () => {
    expect(condition(undefined)).toBe("success()");
    expect(condition("${{ github.ref == 'x' }}")).toBe("success() && (github.ref == 'x')");
    expect(condition("always()")).toBe("always()");
    expect(evaluate("fromJSON(needs.a.outputs.list)", { needs: { a: { outputs: { list: "[1,2]" } } } })).toEqual([1, 2]);
    expect(token("v${{ matrix.n }}-{x}")).toEqual({ type: 3, expr: "format('v{0}-{{x}}', matrix.n)" });
  });
});

const MONGO = process.env.OVC_TEST_MONGO_URL;
const run = Date.now().toString(36);
const s3 = {
  endpoint: process.env.OVC_TEST_S3_ENDPOINT ?? "http://127.0.0.1:9100",
  bucket: process.env.OVC_TEST_S3_BUCKET ?? "ovc-objects-test",
  accessKeyId: process.env.OVC_TEST_S3_KEY ?? "ovctest",
  secretAccessKey: process.env.OVC_TEST_S3_SECRET ?? "ovctest-secret",
};

const WORKFLOW = `
on: [push, workflow_dispatch]
jobs:
  test:
    runs-on: ubuntu-latest
    strategy: { matrix: { n: [1, 2] } }
    outputs: { got: "\${{ steps.s.outputs.got }}" }
    steps:
      - uses: actions/checkout@v4
      - id: s
        run: echo "got=1" >> "$GITHUB_OUTPUT"
  build:
    needs: test
    runs-on: ubuntu-latest
    steps: [{ run: echo build }]
  on-failure:
    needs: build
    if: failure()
    runs-on: ubuntu-latest
    steps: [{ run: echo oops }]
`;

describe.skipIf(!MONGO)("actions server", () => {
  let provider: Awaited<ReturnType<typeof cloudProvider>>;
  let server: ReturnType<typeof createServer>;
  let actions: Actions;
  let base: string;
  let token_: string;
  let outsider: string;
  let owner: Record<string, string>;
  let dir: string;

  const api = async (path: string, opts: { token?: string; body?: unknown; headers?: Record<string, string> } = {}) => {
    const headers: Record<string, string> = { ...opts.headers };
    if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
    const res = await fetch(base + path, {
      method: opts.body === undefined ? "GET" : "POST", headers,
      body: opts.body === undefined ? undefined : JSON.stringify(opts.body),
    });
    const bytes = await res.bytes();
    let json: any = null;
    try {
      json = JSON.parse(new TextDecoder().decode(bytes));
    } catch {}
    return { status: res.status, json, bytes };
  };

  const claim = () => api("/_actions/claim", { body: {}, headers: { "x-ovc-dispatch-secret": "dispatch" } });
  /** Does one queued job the way a runner does. */
  const work = async (conclusion: "succeeded" | "failed", outputs = {}) => {
    const { json } = await claim();
    const at = `/_actions/${json.secret}`;
    const job = (await api(`${at}/acquirejob`, { body: {} })).json;
    await api(`${at}/completejob`, { body: { conclusion, outputs } });
    return { job, at };
  };

  beforeAll(async () => {
    provider = await cloudProvider({ mongoUrl: MONGO!, mongoDb: `ovc_actions_${run}`, s3, prefix: `actions-${run}/` });
    const auth = await Auth.create(provider.db, { signup: "open", proxySecret: "proxy", secretsKey: "seal-key" });
    actions = await Actions.create(provider.db, provider, "http://runner-host", "dispatch", "seal-key");
    server = createServer(process.cwd(), 0, false, provider, auth, actions);
    base = `http://localhost:${server.port}`;
    const make = async (username: string) => {
      const user = await auth.createUser({ username, email: `${username}@x.test`, password: "correct horse battery" });
      const p = { user, via: "session" as const };
      if (username.startsWith("ci")) {
        await auth.createRepo(p, { name: "app" });
        owner = { Authorization: `Session ${(await auth.startSession(user)).sid}`, "X-OVC-Proxy-Secret": "proxy" };
      }
      return (await auth.createToken(p, { name: "t", scopes: [{ repo: "*", perm: "write" }] })).token;
    };
    token_ = await make(`ci${run}`);
    outsider = await make(`no${run}`);
    dir = await mkdtemp(join(tmpdir(), "ovc-actions-"));
  });

  afterAll(async () => {
    server?.stop(true);
    await provider?.destroy?.("unused");
    await provider?.close?.();
    const mongo = new MongoClient(MONGO!);
    await mongo.db(`ovc_actions_${run}`).dropDatabase();
    await mongo.close();
    const client = new S3Client(s3);
    for (const o of (await client.list({ prefix: `actions-${run}/` })).contents ?? []) await client.delete(o.key);
    await rm(dir, { recursive: true, force: true });
  });

  test("push runs the matrix, then what needs it; checkout gets the pushed files", async () => {
    const repo = `/ci${run}/app`;
    expect((await api(`${repo}/api/actions/enable`, { token: outsider, body: { enabled: true } })).status).toBe(404);
    // a token may push, but turning on code execution takes the owner's web session
    expect((await api(`${repo}/api/actions/enable`, { token: token_, body: { enabled: true } })).status).toBe(403);
    expect((await api(`${repo}/api/actions/enable`, { headers: owner, body: { enabled: true } })).status).toBe(200);

    const r = await Repository.init(dir);
    await Bun.write(join(dir, ".ovc/workflows/ci.yml"), WORKFLOW);
    await Bun.write(join(dir, "hello.txt"), "hello");
    await r.add(["."]);
    await r.commit("ci");
    process.env.OVC_TOKEN = token_;
    await push(r, base + repo, "main").finally(() => delete process.env.OVC_TOKEN);

    for (let i = 0; i < 50 && !(await actions.jobs.countDocuments({ status: "queued" })); i++) await Bun.sleep(100);
    expect((await claim().then(() => api("/_actions/claim", { body: {} }))).status).toBe(404);
    await actions.jobs.updateMany({ status: "in_progress" }, { $set: { status: "queued" } });

    const first = await work("succeeded", { got: { value: "1" } });
    expect(first.job.steps.map((s: any) => s.contextName)).toEqual(["__step_1", "s"]);
    // the checkout step downloads this commit, and only through the job's own URL
    await actions.jobs.updateOne({ secret: first.at.split("/")[2] }, { $set: { status: "in_progress" } });
    const archive = await api(`${first.at}/source.tar.gz`);
    const tar = new TextDecoder().decode(Bun.gunzipSync(new Uint8Array(archive.bytes)));
    expect(tar).toContain("hello.txt");
    expect(tar).toContain(".ovc/workflows/ci.yml");
    await actions.jobs.updateOne({ secret: first.at.split("/")[2] }, { $set: { status: "completed" } });
    expect((await api(`${first.at}/source.tar.gz`)).status).toBe(404);
    expect((await claim()).json.jobId).toBeDefined(); // the second matrix job
    const second = await actions.jobs.findOne({ status: "in_progress" });
    await api(`/_actions/${second!.secret}/completejob`, { body: { conclusion: "succeeded" } });

    const build = await work("succeeded");
    expect(build.job.jobName).toBe("build");

    const list = (await api(`${repo}/api/actions`, { token: token_ })).json;
    expect(list.runs[0]).toMatchObject({ number: 1, title: "ci", status: "completed", conclusion: "success", event: "push" });
    const detail = (await api(`${repo}/api/actions/run?number=1`, { token: token_ })).json;
    expect(detail.jobs.map((j: any) => j.needs)).toEqual([[], [], ["test"], ["build"]]);
    expect(detail.jobs.map((j: any) => [j.name, j.conclusion])).toEqual(
      expect.arrayContaining([["test (1)", "success"], ["test (2)", "success"], ["build", "success"], ["on-failure", "skipped"]]),
    );
    expect((await api(`${repo}/api/actions`, { token: outsider })).status).toBe(404);
  });

  test("a failed matrix job cancels its siblings and runs failure()", async () => {
    const repo = `/ci${run}/app`;
    const started = await api(`${repo}/api/actions/dispatch`, { token: token_, body: { workflow: ".ovc/workflows/ci.yml" } });
    expect(started.status).toBe(201);
    await work("failed");
    const rescue = await work("succeeded");
    expect(rescue.job.jobName).toBe("on-failure");
    const detail = (await api(`${repo}/api/actions/run?number=2`, { token: token_ })).json;
    expect(detail.run.conclusion).toBe("failure");
    expect(detail.jobs.map((j: any) => j.conclusion).sort()).toEqual(["cancelled", "failure", "skipped", "success"]);
  });

  test("a job gets the repository's secrets and variables", async () => {
    const put = (path: string, value: string) =>
      fetch(`${base}/repos/ci${run}/app/${path}`, { method: "PUT", headers: owner, body: JSON.stringify({ value }) });
    expect((await put("secrets/Api_Key", "s3cret")).status).toBe(200);
    expect((await put("variables/REGION", "vn")).status).toBe(200);
    await api(`/ci${run}/app/api/actions/dispatch`, { token: token_, body: { workflow: ".ovc/workflows/ci.yml" } });
    const { job } = await work("succeeded");
    expect(job.variables.Api_Key).toEqual({ value: "s3cret", isSecret: true });
    expect(job.contextData.vars).toEqual({ t: 2, d: [{ k: "REGION", v: "vn" }] });
    // end this run so later tests start with an empty queue
    const last = (await api(`/ci${run}/app/api/actions`, { token: token_ })).json.runs[0].number;
    await api(`/ci${run}/app/api/actions/cancel`, { token: token_, body: { number: last } });
    await actions.jobs.updateMany({ status: "in_progress" }, { $set: { status: "completed" } });
  });

  test("cancel ends a run", async () => {
    const repo = `/ci${run}/app`;
    const { number } = (await api(`${repo}/api/actions/rerun`, { token: token_, body: { number: 2 } })).json;
    expect((await api(`${repo}/api/actions/cancel`, { token: token_, body: { number } })).status).toBe(200);
    const detail = (await api(`${repo}/api/actions/run?number=${number}`, { token: token_ })).json;
    expect(detail.run).toMatchObject({ status: "completed", conclusion: "cancelled" });
    expect((await claim()).status).toBe(204);
  });
});
