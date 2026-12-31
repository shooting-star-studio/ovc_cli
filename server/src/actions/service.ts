/** Runs, jobs and logs in MongoDB, and the scheduling between them. */
import { randomBytes } from "node:crypto";
import { ObjectId, type Db } from "mongodb";
import { diffTrees } from "@ovc/shared/core/diff.ts";
import { readCommit, treeLoader } from "../store/history.ts";
import type { RepoStore, StoreProvider } from "../store/types.ts";
import { collections } from "../auth/model.ts";
import { open } from "../auth/seal.ts";
import {
  condition, evaluate, expandMatrix, interpolate, matchesPush, needsOf, parseWorkflow, type Status, type Workflow,
} from "./workflow.ts";

export const WORKFLOW_DIR = ".ovc/workflows";
/** A job whose runner has not renewed for this long is lost. */
export const LOCK_MS = 10 * 60_000;

export type RunDoc = {
  /** First line of the commit message; runs made before it was recorded have none. */
  title?: string;
  _id: ObjectId; repo: string; repoName: string; number: number; name: string; workflow: string; source: string;
  event: "push" | "workflow_dispatch"; branch: string; commit: string; before: string | null; actor: string;
  inputs: Record<string, unknown>; status: "in_progress" | "completed"; conclusion: Status | null;
  error: string | null; createdAt: Date; finishedAt: Date | null;
};
export type StepState = { id: string; name: string; number: number; status: string; conclusion: string | null };
export type JobDoc = {
  _id: ObjectId; run: ObjectId; repo: string; key: string; name: string; matrix: Record<string, unknown> | null;
  status: "waiting" | "expanding" | "queued" | "in_progress" | "completed"; conclusion: Status | null;
  outputs: Record<string, string>; steps: StepState[];
  /** capability for the one runner doing this job: it is in every URL that runner calls */
  secret: string;
  cancelRequested: boolean; lockedUntil: Date | null; startedAt: Date | null; finishedAt: Date | null;
};
export type LogDoc = { _id: ObjectId; job: ObjectId; step: string; text: string };

export type Check = {
  workflow: string; run: number | null; name: string; status: JobDoc["status"] | "not_run";
  conclusion: Status | null; startedAt: Date | null; finishedAt: Date | null;
};

export type RunContext = { repo: string; repoName: string; store: RepoStore; actor: string };

const newJob = (run: RunDoc, key: string, name: string, matrix: JobDoc["matrix"]): JobDoc => ({
  _id: new ObjectId(), run: run._id, repo: run.repo, key, name, matrix, status: "waiting", conclusion: null,
  outputs: {}, steps: [], secret: randomBytes(24).toString("hex"), cancelRequested: false, lockedUntil: null,
  startedAt: null, finishedAt: null,
});

/** The `github` context, for server-side expressions and the runner's job message. */
export function githubContext(run: RunDoc, serverUrl: string, job?: string) {
  return {
    repository: run.repoName,
    repository_owner: run.repoName.split("/")[0],
    workflow: run.name,
    job: job ?? "",
    run_id: run._id.toHexString(),
    run_number: String(run.number),
    run_attempt: "1",
    sha: run.commit,
    ref: `refs/heads/${run.branch}`,
    ref_name: run.branch,
    ref_type: "branch",
    event_name: run.event,
    event: { ref: `refs/heads/${run.branch}`, before: run.before, after: run.commit, inputs: run.inputs },
    actor: run.actor,
    server_url: serverUrl,
  };
}

export class Actions {
  private constructor(
    private readonly db: Db,
    readonly provider: StoreProvider,
    /** the server as a job container reaches it */
    readonly url: string,
    /** shared with the dispatcher, which is the only one allowed to claim jobs */
    readonly dispatchSecret: string,
    /** opens repository secrets for the jobs that use them */
    private readonly secretsKey?: string,
  ) {}

  static async create(db: Db, provider: StoreProvider, url: string, dispatchSecret: string, secretsKey?: string) {
    const a = new Actions(db, provider, url.replace(/\/+$/, ""), dispatchSecret, secretsKey);
    await Promise.all([
      a.runs.createIndex({ repo: 1, number: -1 }, { unique: true }),
      a.jobs.createIndex({ run: 1 }),
      a.jobs.createIndex({ status: 1, _id: 1 }),
      a.jobs.createIndex({ secret: 1 }),
      a.logs.createIndex({ job: 1, _id: 1 }),
    ]);
    return a;
  }

  get runs() { return this.db.collection<RunDoc>("action_runs"); }
  get jobs() { return this.db.collection<JobDoc>("action_jobs"); }
  get logs() { return this.db.collection<LogDoc>("action_logs"); }
  private get settings() { return this.db.collection<{ _id: string; enabled: boolean; counter: number }>("action_repos"); }

  /** The repository's `vars` context. */
  async variables(repo: string): Promise<Record<string, string>> {
    if (!ObjectId.isValid(repo)) return {};
    const docs = await collections(this.db).variables.find({ "_id.repo": new ObjectId(repo) }).toArray();
    return Object.fromEntries(docs.map((d) => [d.label ?? d._id.name, d.value]));
  }

  /** The repository's secrets in clear, for a job about to run. */
  async secrets(repo: string): Promise<Record<string, string>> {
    if (!ObjectId.isValid(repo)) return {};
    const docs = await collections(this.db).secrets.find({ "_id.repo": new ObjectId(repo) }).toArray();
    if (docs.length && !this.secretsKey) throw new Error("this server has no OVC_SECRETS_KEY to open the repository's secrets");
    return Object.fromEntries(
      docs.map((d) => [d.label ?? d._id.name, open(d.sealed, this.secretsKey!, `${repo}/${d._id.name}`)]),
    );
  }

  async enabled(repo: string) {
    return !!(await this.settings.findOne({ _id: repo }))?.enabled;
  }
  async setEnabled(repo: string, enabled: boolean) {
    await this.settings.updateOne({ _id: repo }, { $set: { enabled } }, { upsert: true });
  }

  /** Workflow files of a commit: `[path, text]`. */
  async workflowsAt(store: RepoStore, commit: string): Promise<[string, string][]> {
    const load = treeLoader(store);
    let tree = (await readCommit(store, commit)).treeHash;
    for (const part of WORKFLOW_DIR.split("/")) {
      const next = (await load(tree)).find((e) => e.name === part && e.type === "tree");
      if (!next) return [];
      tree = next.hash;
    }
    const files = (await load(tree)).filter((e) => e.type === "blob" && /\.ya?ml$/.test(e.name));
    return Promise.all(
      files.map(async (f): Promise<[string, string]> => [
        `${WORKFLOW_DIR}/${f.name}`,
        new TextDecoder().decode((await store.getRaw(f.hash)) ?? new Uint8Array()),
      ]),
    );
  }

  /**
   * The CI jobs of a pull request's head commit: the latest run of each workflow, and the jobs of
   * workflows that a push of `paths` to `branch` starts but that have not run for it. `blocked` names
   * those that are not green yet, so the pull request can't be merged.
   */
  async checks(repo: string, store: RepoStore, commit: string, branch: string, paths: string[]) {
    const jobs: Check[] = [];
    const ran = new Set<string>();
    for (const run of await this.runs.find({ repo, commit }).sort({ number: -1 }).toArray()) {
      if (ran.has(run.workflow)) continue;
      ran.add(run.workflow);
      const of = { workflow: run.name, run: run.number };
      if (run.error) {
        jobs.push({ ...of, name: run.error, status: "completed", conclusion: "failure", startedAt: null, finishedAt: null });
        continue;
      }
      const order = Object.keys(parseWorkflow(run.source).jobs);
      const found = await this.jobs.find({ run: run._id }).sort({ _id: 1 }).toArray();
      for (const j of found.sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))) {
        jobs.push({ ...of, name: j.name, status: j.status, conclusion: j.conclusion, startedAt: j.startedAt, finishedAt: j.finishedAt });
      }
    }
    for (const [path, source] of await this.workflowsAt(store, commit)) {
      if (ran.has(path)) continue;
      try {
        const wf = parseWorkflow(source);
        if (!matchesPush(wf, branch, paths)) continue;
        for (const [key, def] of Object.entries(wf.jobs)) {
          jobs.push({ workflow: wf.name ?? path.split("/").pop()!, run: null, name: def.name ?? key, status: "not_run", conclusion: null, startedAt: null, finishedAt: null });
        }
      } catch {} // a broken file gets a failed run when it is pushed
    }
    const enabled = await this.enabled(repo);
    const green = (c: Check) => c.conclusion === "success" || c.conclusion === "skipped";
    // with Actions off nothing can turn green, so nothing blocks
    return { enabled, jobs, blocked: enabled ? jobs.filter((c) => !green(c)).map((c) => `${c.workflow} / ${c.name}`) : [] };
  }

  async onPush(ctx: RunContext, push: { branch: string; from: string | null; to: string }) {
    if (!(await this.enabled(ctx.repo))) return;
    const load = treeLoader(ctx.store);
    const treeOf = async (c: string) => (await readCommit(ctx.store, c)).treeHash;
    const paths = (await diffTrees(push.from && (await treeOf(push.from)), await treeOf(push.to), load)).map((c) => c.path);
    for (const [path, source] of await this.workflowsAt(ctx.store, push.to)) {
      try {
        if (!matchesPush(parseWorkflow(source), push.branch, paths)) continue;
      } catch (e) {
        // a broken file shows up as a failed run that says why
        await this.createRun(ctx, path, source, "push", push.branch, push.to, push.from, {}, (e as Error).message);
        continue;
      }
      await this.createRun(ctx, path, source, "push", push.branch, push.to, push.from, {});
    }
  }

  /** Run one workflow of a branch by hand. Unlike GitHub, it need not declare `workflow_dispatch`. */
  async dispatch(ctx: RunContext, path: string, branch: string, inputs: Record<string, unknown>) {
    const commit = await ctx.store.getRef(branch);
    if (!commit) throw new Error(`no such branch: ${branch}`);
    const source = (await this.workflowsAt(ctx.store, commit)).find(([p]) => p === path)?.[1];
    if (source === undefined) throw new Error(`no such workflow on ${branch}: ${path}`);
    const wf = parseWorkflow(source);
    const declared: Record<string, any> = wf.on.workflow_dispatch?.inputs ?? {};
    const values: Record<string, unknown> = {};
    for (const [name, spec] of Object.entries(declared)) {
      const value = inputs[name] ?? spec?.default ?? (spec?.type === "boolean" ? false : "");
      if (spec?.required && value === "") throw new Error(`input "${name}" is required`);
      values[name] = spec?.type === "boolean" ? String(value) === "true" : String(value);
    }
    return this.createRun(ctx, path, source, "workflow_dispatch", branch, commit, null, values);
  }

  async createRun(
    ctx: RunContext, path: string, source: string, event: RunDoc["event"], branch: string, commit: string,
    before: string | null, inputs: Record<string, unknown>, error: string | null = null,
  ) {
    const counter = await this.settings.findOneAndUpdate(
      { _id: ctx.repo }, { $inc: { counter: 1 } }, { upsert: true, returnDocument: "after" },
    );
    let wf: Workflow | null = null;
    if (!error) wf = parseWorkflow(source);
    const run: RunDoc = {
      _id: new ObjectId(), repo: ctx.repo, repoName: ctx.repoName, number: counter!.counter,
      name: wf?.name ?? path.split("/").pop()!, workflow: path, source, event, branch, commit, before,
      title: (await readCommit(ctx.store, commit)).message.split("\n")[0]!,
      actor: ctx.actor, inputs, status: error ? "completed" : "in_progress", conclusion: error ? "failure" : null,
      error, createdAt: new Date(), finishedAt: error ? new Date() : null,
    };
    await this.runs.insertOne(run);
    if (wf) {
      await this.jobs.insertMany(Object.entries(wf.jobs).map(([key, def]) => newJob(run, key, def.name ?? key, null)));
      await this.advance(run._id);
    }
    return run;
  }

  /** Starts, skips or expands every job whose `needs` have finished, then closes the run if all did. */
  async advance(runId: ObjectId) {
    const run = await this.runs.findOne({ _id: runId });
    if (!run || run.error) return;
    const wf = parseWorkflow(run.source);
    const vars = await this.variables(run.repo);
    for (let changed = true; changed; ) {
      changed = false;
      const jobs = await this.jobs.find({ run: runId }).toArray();
      for (const job of jobs.filter((j) => j.status === "waiting")) {
        const def = wf.jobs[job.key]!;
        const needs = needsOf(def);
        const of = (key: string) => jobs.filter((j) => j.key === key);
        if (!needs.every((n) => of(n).every((j) => j.status === "completed"))) continue;
        // two pods may see the same job become ready: only the one that claims it goes on
        const claim = await this.jobs.updateOne({ _id: job._id, status: "waiting" }, { $set: { status: "expanding" } });
        if (!claim.modifiedCount) continue;
        changed = true;

        const result = (key: string): Status => {
          const all = of(key);
          if (all.some((j) => j.conclusion === "failure") && !wf.jobs[key]!["continue-on-error"]) return "failure";
          if (all.some((j) => j.conclusion === "cancelled")) return "cancelled";
          return all.every((j) => j.conclusion === "skipped") ? "skipped" : "success";
        };
        const ancestors = new Set<string>();
        const walk = (key: string) => needsOf(wf.jobs[key]!).forEach((n) => (ancestors.add(n), walk(n)));
        walk(job.key);
        const context = {
          github: githubContext(run, this.url, job.key),
          inputs: run.inputs,
          vars,
          needs: Object.fromEntries(
            needs.map((n) => [n, { result: result(n), outputs: Object.assign({}, ...of(n).map((j) => j.outputs)) }]),
          ),
        };
        try {
          const runIt = evaluate(condition(def.if), context, {
            failed: [...ancestors].some((n) => result(n) === "failure"),
            cancelled: [...ancestors].some((n) => result(n) === "cancelled"),
            blocked: needs.some((n) => result(n) === "skipped"),
          });
          if (!runIt) {
            await this.finishJob(job._id, "skipped");
            continue;
          }
          const matrix = def.strategy?.matrix === undefined ? null : expandMatrix(interpolate(def.strategy.matrix, context));
          const ready = (matrix ?? [null]).map((values) => {
            const c = { ...context, matrix: values };
            const label = def.name ?? job.key;
            const name = !values ? String(interpolate(label, c))
              : def.name?.includes("${{") ? String(interpolate(def.name, c))
              : `${label} (${Object.values(values).join(", ")})`;
            const runsOn = JSON.stringify(interpolate(def["runs-on"], c));
            const next = { ...newJob(run, job.key, name, values), status: "queued" as const };
            // only Linux runners exist
            if (/windows|macos/i.test(runsOn)) {
              return { ...next, status: "completed" as const, conclusion: "failure" as const, name: `${name}: ${runsOn} is not available` };
            }
            return next;
          });
          // insert before removing the placeholder, so dependents never see the key with no jobs
          await this.jobs.insertMany(ready);
          await this.jobs.deleteOne({ _id: job._id });
        } catch (e) {
          await this.jobs.updateOne({ _id: job._id }, { $set: { name: `${job.name}: ${(e as Error).message}` } });
          await this.finishJob(job._id, "failure");
        }
      }
    }
    const jobs = await this.jobs.find({ run: runId }).toArray();
    if (jobs.some((j) => j.status !== "completed")) return;
    const failed = jobs.some((j) => j.conclusion === "failure" && !wf.jobs[j.key]!["continue-on-error"]);
    const conclusion: Status = failed ? "failure" : jobs.some((j) => j.conclusion === "cancelled") ? "cancelled" : "success";
    await this.runs.updateOne(
      { _id: runId, status: "in_progress" },
      { $set: { status: "completed", conclusion, finishedAt: new Date() } },
    );
  }

  private finishJob(id: ObjectId, conclusion: Status, outputs: Record<string, string> = {}) {
    return this.jobs.updateOne(
      { _id: id, status: { $ne: "completed" } },
      { $set: { status: "completed", conclusion, outputs, finishedAt: new Date(), lockedUntil: null } },
    );
  }

  /** A runner (or its dispatcher) reports a job over. A second report changes nothing. */
  async complete(job: JobDoc, conclusion: Status, outputs: Record<string, string> = {}) {
    if (!(await this.finishJob(job._id, conclusion, outputs)).modifiedCount) return;
    const run = await this.runs.findOne({ _id: job.run });
    if (!run) return;
    if (conclusion === "failure" && parseWorkflow(run.source).jobs[job.key]?.strategy?.["fail-fast"] !== false && job.matrix) {
      await this.stop({ run: job.run, key: job.key });
    }
    await this.advance(job.run);
  }

  /** Cancels the matching jobs: queued ones now, running ones when their runner reads the message. */
  private async stop(filter: { run: ObjectId; key?: string }) {
    await this.jobs.updateMany(
      { ...filter, status: { $in: ["waiting", "queued"] } },
      { $set: { status: "completed", conclusion: "cancelled", finishedAt: new Date() } },
    );
    await this.jobs.updateMany({ ...filter, status: "in_progress" }, { $set: { cancelRequested: true } });
  }

  async cancel(run: RunDoc) {
    await this.stop({ run: run._id });
    await this.advance(run._id);
  }

  async rerun(ctx: RunContext, run: RunDoc) {
    return this.createRun(ctx, run.workflow, run.source, run.event, run.branch, run.commit, run.before, run.inputs);
  }

  /** Oldest queued job, now owned by the caller. Jobs whose runner vanished are failed first. */
  async claim(): Promise<JobDoc | null> {
    for (const lost of await this.jobs.find({ status: "in_progress", lockedUntil: { $lt: new Date() } }).toArray()) {
      await this.complete(lost, "failure");
    }
    return this.jobs.findOneAndUpdate(
      { status: "queued" },
      { $set: { status: "in_progress", startedAt: new Date(), lockedUntil: new Date(Date.now() + LOCK_MS) } },
      { sort: { _id: 1 }, returnDocument: "after" },
    );
  }

  /** Forgets a deleted repository. */
  async purge(repo: string) {
    const jobs = await this.jobs.find({ repo }, { projection: { _id: 1 } }).toArray();
    await this.logs.deleteMany({ job: { $in: jobs.map((j) => j._id) } });
    await Promise.all([this.jobs.deleteMany({ repo }), this.runs.deleteMany({ repo }), this.settings.deleteOne({ _id: repo })]);
  }

}
