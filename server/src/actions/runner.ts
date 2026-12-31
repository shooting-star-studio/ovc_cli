/**
 * What the official actions/runner calls, playing GitHub for one job (docs/actions-protocol.md).
 * Every runner is single-use: its URLs carry the job's secret, which is all it may act on.
 */
import { generateKeyPairSync, timingSafeEqual } from "node:crypto";
import { ObjectId } from "mongodb";
import { type Actions, githubContext, type JobDoc, LOCK_MS, type RunDoc } from "./service.ts";
import { sourceArchive } from "./tar.ts";
import { condition, contextData, needsOf, parseWorkflow, type Status, type Step, token } from "./workflow.ts";

const MAX_LOG_CHUNK = 4 * 1024 * 1024;
const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
/** The runner only reads the claims; the secret in the path is what authorizes. */
const fakeJwt = (job: JobDoc) =>
  `${b64({ alg: "none" })}.${b64({ exp: 4102444800, nbf: 0, scp: `Actions.Results:${job.run}:${job._id}` })}.c2ln`;

export function jitConfig(actions: Actions, job: JobDoc) {
  const base = `${actions.url}/_actions/${job.secret}`;
  const k = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ format: "jwk" });
  const std = (s?: string) => Buffer.from(s!, "base64url").toString("base64");
  return b64({
    ".runner": b64({
      agentId: 1, agentName: `ovc-${job._id}`, poolId: 1, ephemeral: true, disableUpdate: true, workFolder: "_work",
      serverUrl: `${base}/`, serverUrlV2: `${base}/`, useV2Flow: true, gitHubUrl: `${actions.url}/o/r`,
    }),
    ".credentials": b64({ scheme: "OAuth", data: { clientId: crypto.randomUUID(), authorizationUrl: `${base}/token` } }),
    ".credentials_rsaparams": b64({
      d: std(k.d), dp: std(k.dp), dq: std(k.dq), exponent: std(k.e), inverseQ: std(k.qi),
      modulus: std(k.n), p: std(k.p), q: std(k.q),
    }),
  });
}

/** The job's id as the runner knows it; a cancellation must name the same one. */
const runnerJobId = (job: JobDoc) =>
  job.secret.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");

/** Replaces `actions/checkout`, which needs a git server: unpack the commit with the job's own URL. */
function checkoutScript(actions: Actions, job: JobDoc, step: Step) {
  const dir = String(step.with?.path ?? ".").replace(/'/g, "");
  const other = Object.keys(step.with ?? {}).filter((k) => k !== "path");
  return [
    other.length ? `echo "::warning::ovc checkout ignores: ${other.join(", ").replace(/[^\w, -]/g, "")}"` : "",
    `mkdir -p "$GITHUB_WORKSPACE"/'${dir}'`,
    `curl -fsSL '${actions.url}/_actions/${job.secret}/source.tar.gz' | tar -xz -C "$GITHUB_WORKSPACE"/'${dir}'`,
  ].filter(Boolean).join("\n");
}

function stepMessage(actions: Actions, job: JobDoc, step: Step, contextName: string) {
  const uses = step.uses;
  const checkout = !!uses && /^actions\/checkout@/i.test(uses);
  let reference: object = { type: "script" };
  let inputs: Record<string, unknown> = {};
  if (uses?.startsWith("./")) {
    reference = { type: "repository", repositoryType: "self", path: uses };
    inputs = step.with ?? {};
  } else if (uses && !checkout) {
    const [target = "", ref] = uses.split("@");
    const [owner, repo, ...path] = target.split("/");
    if (!owner || !repo || !ref) throw new Error(`invalid \`uses: ${uses}\``);
    reference = { type: "repository", repositoryType: "GitHub", name: `${owner}/${repo}`, ref, path: path.join("/") };
    inputs = step.with ?? {};
  } else {
    inputs = {
      script: checkout ? checkoutScript(actions, job, step) : step.run,
      ...(step.shell && { shell: step.shell }),
      ...(step["working-directory"] && { workingDirectory: step["working-directory"] }),
    };
  }
  return {
    type: "action",
    id: crypto.randomUUID(),
    name: contextName,
    contextName,
    ...((step.name || checkout) && { displayNameToken: token(step.name ?? `Run ${uses}`) }),
    condition: condition(step.if),
    reference,
    inputs: token(inputs),
    ...(step.env && { environment: token(step.env) }),
    ...(step["continue-on-error"] !== undefined && { continueOnError: scalar(step["continue-on-error"]) }),
    ...(step["timeout-minutes"] !== undefined && { timeoutInMinutes: scalar(step["timeout-minutes"]) }),
  };
}

/** A boolean or number as written; an expression stays one. */
const scalar = (v: unknown) => (typeof v === "string" ? token(v) : v);

export async function jobMessage(actions: Actions, job: JobDoc, run: RunDoc) {
  const wf = parseWorkflow(run.source);
  const def = wf.jobs[job.key]!;
  const all = await actions.jobs.find({ run: run._id }).toArray();
  const needs = Object.fromEntries(
    needsOf(def).map((n) => {
      const of = all.filter((j) => j.key === n);
      const result = of.some((j) => j.conclusion === "failure") ? "failure"
        : of.some((j) => j.conclusion === "cancelled") ? "cancelled"
        : of.every((j) => j.conclusion === "skipped") ? "skipped" : "success";
      return [n, { result, outputs: Object.assign({}, ...of.map((j) => j.outputs)) }];
    }),
  );
  const base = `${actions.url}/_actions/${job.secret}`;
  const siblings = all.filter((j) => j.key === job.key);
  const defaults = [wf.defaults?.run, def.defaults?.run].filter(Boolean);
  const used = new Set<string>();
  const secrets = await actions.secrets(run.repo);
  return {
    messageType: "RunnerJobRequest",
    // the runner puts the plan id in the action-resolve URL, the one call that drops the base path
    plan: { planId: runnerJobId(job), scopeIdentifier: crypto.randomUUID(), planType: "actions" },
    timeline: { id: crypto.randomUUID() },
    jobId: runnerJobId(job),
    jobName: job.key,
    jobDisplayName: job.name,
    requestId: 1,
    resources: {
      endpoints: [{
        name: "SystemVssConnection", url: `${base}/`, data: {},
        authorization: { scheme: "OAuth", parameters: { AccessToken: fakeJwt(job) } },
      }],
    },
    // the runner makes `secrets.*` out of the secret variables, and masks their values in logs
    variables: {
      ...Object.fromEntries(Object.entries(secrets).map(([name, value]) => [name, { value, isSecret: true }])),
      "system.github.results_endpoint": { value: `${base}/` },
      "system.github.launch_endpoint": { value: `${base}/` },
    },
    contextData: {
      github: contextData(githubContext(run, actions.url, job.key)),
      inputs: contextData(run.inputs),
      vars: contextData(await actions.variables(run.repo)),
      needs: contextData(needs),
      matrix: contextData(job.matrix),
      strategy: contextData({
        "fail-fast": def.strategy?.["fail-fast"] !== false,
        "job-index": Math.max(0, siblings.findIndex((j) => j._id.equals(job._id))),
        "job-total": siblings.length,
      }),
    },
    environmentVariables: [wf.env, def.env].filter(Boolean).map(token),
    defaults: defaults.map((run) => token({ run })),
    ...(def.outputs && { jobOutputs: token(def.outputs) }),
    steps: def.steps.map((step, i) => {
      let name = step.id ?? `__step_${i + 1}`;
      while (used.has(name)) name += "_";
      used.add(name);
      return stepMessage(actions, job, step, name);
    }),
    fileTable: [run.workflow],
    mask: [],
  };
}

const conclusions: Record<string, Status> = { succeeded: "success", failed: "failure", canceled: "cancelled", skipped: "skipped" };
const stepStatus: Record<number, string> = { 3: "in_progress", 5: "queued", 6: "completed" };
const stepConclusion: Record<number, string> = { 2: "success", 3: "failure", 4: "cancelled", 7: "skipped" };

const json = (body: unknown, status = 200) => Response.json(body, { status });
const gone = () => new Response("Not Found", { status: 404 });

function sameSecret(a: string, b: string) {
  return a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));
}

/** Null for paths that are not the runner's or the dispatcher's. */
export async function runnerRoutes(actions: Actions, req: Request, url: URL): Promise<Response | null> {
  if (url.pathname === "/_actions/claim") {
    const given = req.headers.get("x-ovc-dispatch-secret") ?? "";
    if (req.method !== "POST" || !sameSecret(given, actions.dispatchSecret)) return gone();
    const job = await actions.claim();
    return job ? json({ jobId: job._id.toHexString(), secret: job.secret, jitconfig: jitConfig(actions, job) })
      : new Response(null, { status: 204 });
  }

  const resolve = /^\/actions\/build\/([0-9a-f-]{36})\/jobs\/[^/]+\/runnerresolve\/actions$/.exec(url.pathname);
  const own = /^\/_actions\/([0-9a-f]{48})\/(.*)$/.exec(url.pathname);
  if (!resolve && !own) return null;
  // the plan id is the first 128 bits of the secret, written as the GUID the runner insists on
  const prefix = resolve?.[1]!.replace(/-/g, "");
  const job = await actions.jobs.findOne({ secret: own ? own[1]! : { $gte: prefix!, $lt: `${prefix}g` } });
  if (!job) return gone();
  const path = resolve ? "resolve" : own![2]!.replace(/^\/+/, "");

  if (path === "token") return json({ access_token: fakeJwt(job), token_type: "Bearer", expires_in: 3600 });
  if (path === "session") return json({ sessionId: crypto.randomUUID(), ownerName: "ovc", agent: { id: 1, name: "ovc" } });
  if (path === "message") return message(actions, job);
  if (path === "acknowledge") return json({});
  // the dispatcher always reports the exit; after a normal finish there is nothing to do
  if (path === "abandon" && job.status === "completed") return json({});
  if (job.status !== "in_progress") return gone();

  if (path === "abandon") {
    await actions.complete(job, job.cancelRequested ? "cancelled" : "failure");
    return json({});
  }
  if (path === "source.tar.gz") {
    const run = await actions.runs.findOne({ _id: job.run });
    if (!run) return gone();
    const archive = await sourceArchive(await actions.provider.open(run.repo), run.commit);
    return new Response(archive, { headers: { "Content-Type": "application/gzip" } });
  }
  if (path.startsWith("logs/") && req.method === "PUT") {
    const step = path.slice("logs/".length);
    const text = await req.text();
    if (text.length > MAX_LOG_CHUNK) return new Response("log chunk too large", { status: 413 });
    if (text) await actions.logs.insertOne({ _id: new ObjectId(), job: job._id, step, text });
    return new Response(null, { status: 201 });
  }

  const body = (await req.json().catch(() => ({}))) as any;
  if (path === "acquirejob") {
    const run = await actions.runs.findOne({ _id: job.run });
    if (!run) return gone();
    try {
      return json(await jobMessage(actions, job, run));
    } catch (e) {
      await actions.logs.insertOne({ _id: new ObjectId(), job: job._id, step: "job", text: `${(e as Error).message}\n` });
      await actions.complete(job, "failure");
      return gone();
    }
  }
  if (path === "renewjob") {
    const lockedUntil = new Date(Date.now() + LOCK_MS);
    await actions.jobs.updateOne({ _id: job._id }, { $set: { lockedUntil } });
    return json({ lockedUntil });
  }
  if (path === "completejob") {
    const outputs = Object.fromEntries(Object.entries<any>(body.outputs ?? {}).map(([k, v]) => [k, String(v?.value ?? "")]));
    await actions.complete(job, conclusions[String(body.conclusion).toLowerCase()] ?? "failure", outputs);
    return json({});
  }
  if (path === "resolve") {
    const found = Object.fromEntries(
      ((body.actions ?? []) as { action: string; version: string }[]).map(({ action, version }) => [
        `${action}@${version}`,
        {
          name: action, resolved_name: action, version, resolved_sha: version,
          tar_url: `https://codeload.github.com/${action}/tar.gz/${version}`,
          zip_url: `https://codeload.github.com/${action}/zip/${version}`,
        },
      ]),
    );
    return json({ actions: found });
  }
  if (path.endsWith("/WorkflowStepsUpdate")) {
    for (const s of (body.steps ?? []) as any[]) {
      const state = {
        id: String(s.external_id), name: String(s.name), number: Number(s.number),
        status: stepStatus[s.status] ?? "queued", conclusion: stepConclusion[s.conclusion] ?? null,
      };
      const updated = await actions.jobs.updateOne({ _id: job._id, "steps.id": state.id }, { $set: { "steps.$": state } });
      if (!updated.matchedCount) await actions.jobs.updateOne({ _id: job._id }, { $push: { steps: state } });
    }
    return json({ ok: true });
  }
  if (/\/Get(Step|Job)LogsSignedBlobURL$/.test(path)) {
    // the job log repeats every step's log, so it is accepted and dropped
    const step = path.endsWith("/GetJobLogsSignedBlobURL") ? null : String(body.step_backend_id).replace(/[^\w-]/g, "");
    const logs_url = step ? `${actions.url}/_actions/${job.secret}/logs/${step}?v=1` : `${actions.url}/_actions/${job.secret}/discard?v=1`;
    return json({ logs_url, blob_storage_type: "BLOB_STORAGE_TYPE_UNSPECIFIED" });
  }
  if (path === "discard") return new Response(null, { status: 201 });
  return json({ ok: true });
}

/** The runner's long poll: it only ever carries the job offer, then maybe its cancellation. */
async function message(actions: Actions, job: JobDoc) {
  const offered = await actions.jobs.findOneAndUpdate(
    { _id: job._id, status: "in_progress", offered: { $ne: true } } as object,
    { $set: { offered: true } } as object,
  );
  if (offered) {
    const ref = { id: job._id.toHexString(), runner_request_id: job._id.toHexString(), should_acknowledge: true, run_service_url: `${actions.url}/_actions/${job.secret}/` };
    return json({ messageId: 1, messageType: "RunnerJobRequest", body: JSON.stringify(ref) });
  }
  // under Bun.serve's 10 s idle timeout
  for (let i = 0; i < 8; i++) {
    const now = await actions.jobs.findOne({ _id: job._id });
    if (!now || now.status !== "in_progress") break;
    if (now.cancelRequested) {
      const cancel = { jobId: runnerJobId(job), timeout: "00:05:00" };
      return json({ messageId: 2, messageType: "JobCancellation", body: JSON.stringify(cancel) });
    }
    await Bun.sleep(1000);
  }
  return new Response(null, { status: 202 });
}
