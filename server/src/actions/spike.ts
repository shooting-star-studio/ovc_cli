// Phase 0 spike: a fake GitHub that hands ONE hardcoded job to the official actions/runner.
// shortcut: no auth, no storage, one job; replaced by the real server in phase 1.
//   bun server/src/actions/spike.ts      then start the runner with the printed --jitconfig
import { generateKeyPairSync } from "node:crypto";

const PORT = Number(process.env.SPIKE_PORT ?? 4700);
const BASE = process.env.BASE_URL ?? `http://host.docker.internal:${PORT}`;
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
const jwt = `${b64({ alg: "none" })}.${b64({ exp: 4102444800, nbf: 0, scp: "Actions.Results:p:j" })}.c2ln`;

function jitConfig() {
  const k = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" });
  const std = (s?: string) => Buffer.from(s!, "base64url").toString("base64");
  return b64({
    ".runner": b64({
      agentId: 1, agentName: "spike", poolId: 1, ephemeral: true, disableUpdate: true, workFolder: "_work",
      serverUrl: BASE, serverUrlV2: BASE, useV2Flow: true, gitHubUrl: `${BASE}/o/r`,
    }),
    ".credentials": b64({ scheme: "OAuth", data: { clientId: crypto.randomUUID(), authorizationUrl: `${BASE}/token` } }),
    ".credentials_rsaparams": b64({
      d: std(k.d), dp: std(k.dp), dq: std(k.dq), exponent: std(k.e), inverseQ: std(k.qi),
      modulus: std(k.n), p: std(k.p), q: std(k.q),
    }),
  });
}

// runner's TemplateToken / PipelineContextData wire formats
const map = (o: Record<string, string>) => ({ type: 2, map: Object.entries(o).map(([Key, Value]) => ({ Key, Value })) });
const dict = (o: Record<string, unknown>) => ({ t: 2, d: Object.entries(o).map(([k, v]) => ({ k, v })) });

const script = (name: string, run: string) => ({
  type: "action", id: crypto.randomUUID(), name, contextName: name, condition: "success()",
  reference: { type: "script" }, inputs: map({ script: run }),
});

const ids = { plan: crypto.randomUUID(), job: crypto.randomUUID() };
const jobMessage = {
  messageType: "RunnerJobRequest",
  plan: { planId: ids.plan, scopeIdentifier: crypto.randomUUID(), planType: "actions" },
  timeline: { id: ids.plan },
  jobId: ids.job, jobName: "spike", jobDisplayName: "spike", requestId: 1,
  resources: {
    endpoints: [{
      name: "SystemVssConnection", url: `${BASE}/`, data: {},
      authorization: { scheme: "OAuth", parameters: { AccessToken: jwt } },
    }],
  },
  // without these two the runner neither uploads step logs nor resolves `uses:`
  variables: {
    "system.github.results_endpoint": { value: BASE },
    "system.github.launch_endpoint": { value: BASE },
  },
  contextData: {
    github: dict({ repository: "o/r", workflow: "spike", job: "spike", run_id: "1", server_url: BASE }),
    needs: dict({}), strategy: dict({}), matrix: null,
  },
  steps: [
    script("hello", 'echo "hello from ovc"; uname -sm'),
    {
      type: "action", id: crypto.randomUUID(), name: "setup", contextName: "setup", condition: "success()",
      reference: { type: "repository", repositoryType: "GitHub", name: "actions/setup-node", ref: "v4" },
      inputs: map({ "node-version": "22" }),
    },
    script("node", "node --version"),
  ],
  fileTable: [".github/workflows/spike.yml"],
  mask: [],
};

let delivered = false;

async function handle(req: Request): Promise<Response> {
  const { pathname } = new URL(req.url);
  const body = req.method === "GET" ? "" : await req.text();
  if (!pathname.startsWith("/logs/")) console.log(req.method, pathname, body.slice(0, 600));

  if (pathname === "/token") return Response.json({ access_token: jwt, token_type: "Bearer", expires_in: 3600 });
  if (pathname === "/session") {
    return Response.json({ sessionId: crypto.randomUUID(), ownerName: "spike", agent: { id: 1, name: "spike" } });
  }
  if (pathname === "/message") {
    if (delivered) {
      await Bun.sleep(30_000);
      return new Response(null, { status: 202 });
    }
    delivered = true;
    const ref = { id: ids.job, runner_request_id: ids.job, should_acknowledge: true, run_service_url: `${BASE}/` };
    return Response.json({ messageId: 1, messageType: "RunnerJobRequest", body: JSON.stringify(ref) });
  }
  if (pathname === "//acquirejob" || pathname === "/acquirejob") return Response.json(jobMessage);
  if (pathname.endsWith("/renewjob")) return Response.json({ lockedUntil: new Date(Date.now() + 600_000) });
  if (pathname.endsWith("/completejob")) {
    const done = JSON.parse(body);
    console.log("JOB FINISHED:", done.conclusion);
    return Response.json({});
  }
  if (pathname.endsWith("/runnerresolve/actions")) {
    const actions = Object.fromEntries(
      (JSON.parse(body).actions as { action: string; version: string }[]).map(({ action, version }) => [
        `${action}@${version}`,
        {
          name: action, resolved_name: action, version, resolved_sha: version,
          tar_url: `https://codeload.github.com/${action}/tar.gz/${version}`,
          zip_url: `https://codeload.github.com/${action}/zip/${version}`,
        },
      ]),
    );
    return Response.json({ actions });
  }
  // step and job logs: ask where to upload, then PUT the text there
  if (/\/Get(Step|Job)LogsSignedBlobURL$/.test(pathname)) {
    const step = JSON.parse(body).step_backend_id ?? "job";
    return Response.json({ logs_url: `${BASE}/logs/${step}`, blob_storage_type: "BLOB_STORAGE_TYPE_UNSPECIFIED" });
  }
  if (pathname.startsWith("/logs/")) {
    console.log(`--- LOG\n${body}--- END LOG`);
    return new Response(null, { status: 201 });
  }
  return Response.json({ ok: true });
}

if (import.meta.main) {
  Bun.serve({ port: PORT, idleTimeout: 60, fetch: handle });
  const file = process.env.JIT_FILE ?? "/tmp/ovc-jitconfig";
  await Bun.write(file, jitConfig());
  console.log(`listening on ${PORT}; jitconfig written to ${file}`);
}
