/**
 * ovc-ai against a fake model speaking both wire formats. The pull request part needs a real
 * MongoDB + S3 and is skipped unless OVC_TEST_MONGO_URL is set.
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { MongoClient } from "mongodb";
import { Repository } from "@ovc/shared/storage/repository.ts";
import { push } from "@ovc/shared/storage/sync.ts";
import { checkPublicUrl, cleanBaseUrl, defaultBaseUrl, listModels, readAiConfig } from "../src/ai/providers.ts";
import { renderDiff } from "../src/ai/reviewer.ts";
import { isSensitive } from "../src/ai/tools.ts";
import { Auth } from "../src/auth/service.ts";
import { createServer } from "../src/index.ts";
import { cloudProvider } from "../src/store/cloud.ts";

test("off until a model and a key or base URL are set", () => {
  expect(readAiConfig({})).toBeNull();
  expect(readAiConfig({ OVC_AI_API_KEY: "k" })).toBeNull();
  expect(readAiConfig({ OVC_AI_MODEL: "m" })).toBeNull();
  expect(readAiConfig({ OVC_AI_PROVIDER: "nope", OVC_AI_MODEL: "m", OVC_AI_API_KEY: "k" })).toBeNull();
  expect(readAiConfig({ OVC_AI_MODEL: "qwen3:8b", OVC_AI_BASE_URL: "http://localhost:11434/v1/" })).toEqual({
    provider: "openai",
    model: "qwen3:8b",
    baseUrl: "http://localhost:11434/v1",
    apiKey: undefined,
  });
  expect(readAiConfig({ OVC_AI_PROVIDER: "anthropic", OVC_AI_API_KEY: "k" })?.model).toBe("claude-opus-5-6");
});

test("credential files are withheld; unchanged stretches are skipped", () => {
  for (const p of [".env", "a/.env.local", "key.pem", "x/id_rsa", "credentials.json"]) expect(isSensitive(p)).toBe(true);
  for (const p of ["env.ts", "src/keys.ts", "README.md"]) expect(isSensitive(p)).toBe(false);
  const same = Array.from({ length: 20 }, (_, i) => ({ type: "same" as const, text: `l${i + 1}` }));
  const { text } = renderDiff([
    { path: "a.ts", status: "MODIFIED", binary: false, truncated: 0, hunks: [...same, { type: "add", text: "new" }] },
    { path: ".env", status: "ADDED", binary: false, truncated: 0, hunks: [{ type: "add", text: "SECRET=hunter2" }] },
  ]);
  expect(text).toContain("+   21 new");
  expect(text).not.toContain("l10\n");
  expect(text).not.toContain("hunter2");
});

test("base URLs typed by owners are checked", async () => {
  expect(cleanBaseUrl("")).toBeUndefined();
  expect(cleanBaseUrl("https://openrouter.ai/api/v1/")).toBe("https://openrouter.ai/api/v1");
  expect(() => cleanBaseUrl("file:///etc/passwd")).toThrow("http");
  expect(() => cleanBaseUrl("https://u:p@example.com")).toThrow("API key");
  for (const url of ["http://127.0.0.1:11434/v1", "http://10.0.0.5", "http://169.254.169.254", "http://[::1]:8080", "http://localhost"]) {
    expect(checkPublicUrl(url, {})).rejects.toThrow("private");
  }
  await checkPublicUrl("http://localhost", { OVC_AI_ALLOW_PRIVATE_URLS: "1" });
  await checkPublicUrl("http://8.8.8.8", {});
});

/** Asks to read a file first, then submits one finding. */
const seen: { path: string; body: any }[] = [];
let failing = false;
const model = Bun.serve({
  port: 0,
  async fetch(req) {
    const path = new URL(req.url).pathname;
    if (req.method === "GET" && path.endsWith("/models")) {
      seen.push({ path, body: { auth: req.headers.get("authorization") ?? req.headers.get("x-api-key") } });
      if (path.startsWith("/v1beta/")) return Response.json({ object: "list", data: [{ id: "models/gemini-x" }] });
      return Response.json({ data: [{ id: "model-b" }, { id: "model-a" }] });
    }
    const body = (await req.json()) as any;
    seen.push({ path, body: { ...body, auth: req.headers.get("authorization") ?? req.headers.get("x-api-key") } });
    if (failing) return new Response("bad key", { status: 401 });
    const second = body.messages.some((m: any) => m.role === "tool" || (Array.isArray(m.content) && m.content.some((c: any) => c.type === "tool_result")));
    const [name, input] = second
      ? ["submit_review", { summary: "Adds b.", findings: [{ severity: "high", file: "b.txt", line: 1, problem: "It breaks.", suggestion: "Fix it." }] }]
      : ["read_file", { path: "a.txt" }];
    if (path.endsWith("/chat/completions")) {
      return Response.json({
        choices: [{ finish_reason: "tool_calls", message: { role: "assistant", content: null, tool_calls: [{ id: "c1", type: "function", function: { name, arguments: JSON.stringify(input) } }] } }],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    }
    return Response.json({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: body.model,
      content: [{ type: "tool_use", id: "c1", name, input }],
      stop_reason: "tool_use",
      usage: { input_tokens: 10, output_tokens: 5 },
    });
  },
});
afterAll(() => model.stop(true));

test("gemini is OpenAI's format at Google's URL", () => {
  expect(readAiConfig({ OVC_AI_PROVIDER: "gemini", OVC_AI_MODEL: "gemini-3.5-flash", OVC_AI_API_KEY: "k" })).toMatchObject({ provider: "gemini" });
  expect(defaultBaseUrl("gemini")).toBe("https://generativelanguage.googleapis.com/v1beta/openai");
});

test("lists a provider's models in both formats, with the key", async () => {
  process.env.OVC_AI_ALLOW_PRIVATE_URLS = "1";
  try {
    seen.length = 0;
    expect(await listModels({ provider: "openai", baseUrl: `http://localhost:${model.port}/v1`, apiKey: "k1" })).toEqual(["model-a", "model-b"]);
    expect(await listModels({ provider: "anthropic", baseUrl: `http://localhost:${model.port}`, apiKey: "k2" })).toEqual(["model-a", "model-b"]);
    expect(await listModels({ provider: "gemini", baseUrl: `http://localhost:${model.port}/v1beta/openai`, apiKey: "k3" })).toEqual(["gemini-x"]);
    expect(seen.map((x) => [x.path, x.body.auth])).toEqual([["/v1/models", "Bearer k1"], ["/v1/models", "k2"], ["/v1beta/openai/models", "Bearer k3"]]);
  } finally {
    delete process.env.OVC_AI_ALLOW_PRIVATE_URLS;
  }
});

const MONGO = process.env.OVC_TEST_MONGO_URL;
const run = Date.now().toString(36);
const dbName = `ovc_aitest_${run}`;
const s3cfg = {
  endpoint: process.env.OVC_TEST_S3_ENDPOINT ?? "http://127.0.0.1:9100",
  bucket: process.env.OVC_TEST_S3_BUCKET ?? "ovc-objects-test",
  accessKeyId: process.env.OVC_TEST_S3_KEY ?? "ovctest",
  secretAccessKey: process.env.OVC_TEST_S3_SECRET ?? "ovctest-secret",
};

for (const provider of ["openai", "anthropic", "gemini"] as const) {
  describe.skipIf(!MONGO)(`ovc-ai on pull requests (${provider} format)`, () => {
    let server: ReturnType<typeof createServer>;
    let store: Awaited<ReturnType<typeof cloudProvider>>;
    let base: string;
    let dir: string;
    const sid: Record<string, string> = {};
    const at = "/repos/alice/demo";
    let pushToken = "";
    const reviewer = () => server.reviewer!;

    const api = async (method: string, path: string, who = "alice", body?: unknown) => {
      const headers = { Authorization: `Session ${sid[who]}`, "Content-Type": "application/json" };
      const res = await fetch(base + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: (await res.json().catch(() => null)) as any };
    };
    const reviewed2 = async (status: string) => {
      for (let i = 0; i < 100; i++) {
        const r = (await api("GET", `${at}/pulls/2`)).json;
        if (r.ai.review?.status === status) return r;
        await Bun.sleep(50);
      }
      throw new Error(`no review of #2 with status ${status}`);
    };
    const reviewed = async (status: string) => {
      for (let i = 0; i < 100; i++) {
        const r = (await api("GET", `${at}/pulls/1`)).json;
        if (r.ai.review?.status === status) return r;
        await Bun.sleep(50);
      }
      throw new Error(`no review with status ${status}`);
    };

    beforeAll(async () => {
      store = await cloudProvider({ mongoUrl: MONGO!, mongoDb: `${dbName}_${provider}`, s3: s3cfg, prefix: `aitest-${run}-${provider}/` });
      process.env.OVC_AI_ALLOW_PRIVATE_URLS = "1";
      const auth = await Auth.create(store.db, { signup: "open", secretsKey: "test-secrets-key" });
      server = createServer(tmpdir(), 0, false, store, auth, undefined, {
        provider,
        model: "fake-model",
        apiKey: "test-key",
        baseUrl: `http://localhost:${model.port}${provider === "anthropic" ? "" : "/v1"}`,
      });
      base = `http://localhost:${server.port}`;
      for (const username of ["alice", "bob"]) {
        const res = await fetch(`${base}/auth/signup`, {
          method: "POST",
          body: JSON.stringify({ username, email: `${username}@example.com`, password: "password-123" }),
        });
        sid[username] = ((await res.json()) as any).session.sid;
      }
      await api("POST", "/repos", "alice", { name: "demo" });
      await api("POST", `${at}/members`, "alice", { username: "bob", role: "write" });
      const token = (await api("POST", "/tokens", "alice", { name: "cli", scopes: [{ repo: "*", perm: "write" }] })).json.token;
      pushToken = token;

      dir = await mkdtemp(join(tmpdir(), "ovc-ai-"));
      const repo = await Repository.init(dir);
      process.env.OVC_TOKEN = token;
      try {
        await Bun.write(join(dir, "a.txt"), "one\n");
        await repo.add(["."]);
        await repo.commit("first");
        await push(repo, `${base}/alice/demo`, "main");
        await repo.checkout("feature", true);
        await Bun.write(join(dir, "b.txt"), "two\n");
        await repo.add(["."]);
        await repo.commit("add b");
        await push(repo, `${base}/alice/demo`, "feature");
      } finally {
        delete process.env.OVC_TOKEN;
      }
    }, 30_000);

    afterAll(async () => {
      delete process.env.OVC_AI_ALLOW_PRIVATE_URLS;
      server.stop(true);
      const mongo = await new MongoClient(MONGO!).connect();
      await mongo.db(`${dbName}_${provider}`).dropDatabase();
      await mongo.close();
      await rm(dir, { recursive: true, force: true });
      await store.close?.();
    });

    test("off by default: nothing is sent; only an owner can turn it on", async () => {
      seen.length = 0;
      failing = false;
      expect((await api("POST", `${at}/pulls`, "alice", { title: "Add b", base: "main", head: "feature" })).status).toBe(201);
      await Bun.sleep(200);
      expect(seen).toHaveLength(0);
      expect((await api("POST", `${at}/pulls/1/review`)).status).toBe(400);
      expect((await api("GET", `${at}/ovc-ai`)).json).toMatchObject({ enabled: false, source: null, model: null, serverModel: { model: "fake-model" } });
      expect((await api("PUT", `${at}/ovc-ai`, "bob", { model: "server" })).status).toBe(403);
      expect((await api("PUT", `${at}/ovc-ai`, "alice", { model: "server" })).json).toMatchObject({ enabled: true, source: "server", model: "fake-model" });
    });

    test("turning it on reviews the open pull request: it reads a file, then comments as ovc-ai", async () => {
      // started by the PUT above, no request needed
      const r = await reviewed("done");
      expect(r.comments).toHaveLength(1);
      expect(r.comments[0]).toMatchObject({ author: "ovc-ai", bot: true });
      expect(r.comments[0].body).toContain("`b.txt:1`");
      expect(seen).toHaveLength(2);
      expect(JSON.stringify(seen[1]!.body.messages)).toContain("1: one");
    });

    test("an owner sets the repository's own model; the key is sealed and never returned", async () => {
      const own = { provider, baseUrl: `http://localhost:${model.port}${provider === "anthropic" ? "" : "/v1"}`, model: "own-model", apiKey: "repo-key" };
      expect((await api("PUT", `${at}/ovc-ai`, "bob", { model: own })).status).toBe(403);
      expect((await api("POST", `${at}/ovc-ai/models`, "bob", own)).status).toBe(403);
      expect((await api("POST", `${at}/ovc-ai/models`, "alice", own)).json.models).toEqual(["model-a", "model-b"]);
      expect((await api("PUT", `${at}/ovc-ai`, "alice", { model: { ...own, effort: "turbo" } })).status).toBe(400);
      if (provider !== "anthropic") expect((await api("PUT", `${at}/ovc-ai`, "alice", { model: { ...own, effort: "max" } })).status).toBe(400);
      const set = await api("PUT", `${at}/ovc-ai`, "alice", { model: { ...own, effort: "high" } });
      expect(set.json.effort).toBe("high");
      expect(set.json).toMatchObject({ source: "repo", model: "own-model", hasKey: true, serverModel: { model: "fake-model" } });
      expect(JSON.stringify(set.json)).not.toContain("repo-key");
      // a changed URL drops the saved key: it is never sent to another host
      const moved = await api("PUT", `${at}/ovc-ai`, "alice", { model: { ...own, apiKey: undefined, baseUrl: `${own.baseUrl}/x` } });
      expect(moved.json.hasKey).toBe(false);
      await api("PUT", `${at}/ovc-ai`, "alice", { model: { ...own, effort: "high" } });

      seen.length = 0;
      expect((await api("POST", `${at}/pulls/1/review`, "bob")).status).toBe(202);
      for (let i = 0; i < 100 && (await api("GET", `${at}/pulls/1`)).json.comments.length < 2; i++) await Bun.sleep(50);
      expect(seen[0]!.body.model).toBe("own-model");
      if (provider === "anthropic") expect(seen[0]!.body.output_config).toEqual({ effort: "high" });
      else expect(seen[0]!.body.reasoning_effort).toBe("high");
      expect(seen[0]!.body.auth).toContain("repo-key");
      const pull = await api("GET", `${at}/pulls/1`);
      expect(pull.json.ai).toMatchObject({ source: "repo", model: "own-model" });
      expect(pull.json.comments.at(-1).body).toContain("model `own-model`");
      expect((await api("PUT", `${at}/ovc-ai`, "alice", { model: "server" })).json).toMatchObject({ enabled: true, source: "server", model: "fake-model", hasKey: false });
    });

    test("a provider error is shown, and the pull request still opens", async () => {
      failing = true;
      await api("PATCH", `${at}/pulls/1`, "alice", { state: "closed" });
      expect((await api("POST", `${at}/pulls`, "alice", { title: "Again", base: "main", head: "feature" })).status).toBe(201);
      let r: any;
      for (let i = 0; i < 100 && r?.ai.review?.status !== "error"; i++) {
        await Bun.sleep(50);
        r = (await api("GET", `${at}/pulls/2`)).json;
      }
      expect(r.ai.review.error).toContain("401");
      expect(r.comments).toHaveLength(0);
    });

    test("turning reviews on and pushing to a pull request's branch review it without a request", async () => {
      failing = false;
      await api("PUT", `${at}/ovc-ai`, "alice", { model: null });
      seen.length = 0;
      // on: the open pull request without a review of its head gets one
      await api("PUT", `${at}/ovc-ai`, "alice", { model: "server" });
      const first = await reviewed2("done");
      const before = first.comments.length;
      expect(before).toBeGreaterThan(0);

      // a push to the head branch: reviewed again at the new commit
      const repo = await Repository.find(dir);
      await Bun.write(join(dir, "c.txt"), "three\n");
      await repo.add(["."]);
      await repo.commit("add c");
      process.env.OVC_TOKEN = pushToken;
      try {
        await push(repo, `${base}/alice/demo`, "feature");
      } finally {
        delete process.env.OVC_TOKEN;
      }
      const head = await repo.headCommit();
      let r: any;
      for (let i = 0; i < 100; i++) {
        r = (await api("GET", `${at}/pulls/2`)).json;
        if (r.ai.review?.headSha === head && r.ai.review.status === "done") break;
        await Bun.sleep(50);
      }
      expect(r.ai.review).toMatchObject({ headSha: head, status: "done" });
      expect(r.comments.length).toBe(before + 1);
    });

    test("a review lost with its process is started again", async () => {
      failing = false;
      const pull = await store.db.collection("pull_requests").findOne({ number: 2, state: "open" });
      const head = (await api("GET", `${at}/pulls/2`)).json.headSha;
      // as a crash leaves it: running, no beat for 10 minutes
      const old = new Date(Date.now() - 10 * 60_000);
      await store.db.collection("pull_reviews").updateOne({ pull: pull!._id, headSha: head }, { $set: { status: "running", startedAt: old, beatAt: old } });
      const before = (await api("GET", `${at}/pulls/2`)).json.comments.length;
      await reviewer().sweep();
      let r: any;
      for (let i = 0; i < 100; i++) {
        r = (await api("GET", `${at}/pulls/2`)).json;
        if (r.ai.review?.status === "done" && r.comments.length > before) break;
        await Bun.sleep(50);
      }
      expect(r.ai.review).toMatchObject({ status: "done", headSha: head });
      expect(r.comments.length).toBe(before + 1);
    });

    test("null stops reviews and forgets the repository's model", async () => {
      failing = false;
      expect((await api("PUT", `${at}/ovc-ai`, "alice", { model: null })).json).toMatchObject({ enabled: false, source: null, hasKey: false });
      expect((await api("POST", `${at}/pulls/2/review`, "bob")).status).toBe(400);
    });
  });
}
