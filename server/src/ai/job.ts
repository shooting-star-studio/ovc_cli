// Runs ovc-ai on a pull request in the background and posts what it finds as a comment.

import { MongoServerError, ObjectId } from "mongodb";
import { fileDiffs } from "../store/diff.ts";
import { readCommit } from "../store/history.ts";
import { mergeBase } from "@ovc/shared/core/merge.ts";
import type { PullDoc, RepoDoc } from "../auth/model.ts";
import { open as unseal } from "../auth/seal.ts";
import type { Auth } from "../auth/service.ts";
import type { StoreProvider } from "../store/types.ts";
import { checkPublicUrl, type AiConfig } from "./providers.ts";
import { review, type Review } from "./reviewer.ts";

/** Comments by ovc-ai carry no user: this id stands in for one. */
const BOT_ID = new ObjectId("000000000000000000000000");
/** A running review writes `beatAt` this often... */
const BEAT_MS = 30_000;
/** ...so one silent for this long was lost with its process (a restart, a crash) and is started again. */
const STALE_MS = 2 * 60_000;
/** How often to look for lost reviews. */
const SWEEP_MS = 60_000;
const MAX_PARALLEL = 2;

const ORDER = { high: 0, medium: 1, low: 2 };
const LABEL = { high: "High", medium: "Medium", low: "Low" };

export function commentBody(r: Review, headSha: string, model: string): string {
  const findings = [...r.findings].sort((a, b) => ORDER[a.severity] - ORDER[b.severity]);
  const list = findings.map(
    (f) => `### ${LABEL[f.severity]}: \`${f.file}${f.line ? `:${f.line}` : ""}\`\n\n${f.problem}${f.suggestion ? `\n\n**Fix:** ${f.suggestion}` : ""}`,
  );
  return [
    "## ovc-ai review",
    r.summary,
    ...(list.length ? list : ["**No problems found.**"]),
    ...(r.truncated ? ["Part of the diff was too large to include."] : []),
    `Commit \`${headSha.slice(0, 7)}\`, model \`${model}\`. AI reviews can be wrong: check before acting.`,
  ].join("\n\n");
}

export class AiReviewer {
  private running = 0;
  private queue: (() => void)[] = [];

  constructor(
    private auth: Auth,
    private provider: StoreProvider,
    /** the server's model (OVC_AI_*), used by repositories without their own */
    readonly config: AiConfig | null,
  ) {
    const sweep = () => void this.sweep().catch((e) => console.error("ovc-ai sweep failed:", e));
    // soon after a restart: reviews lost with the old process go stale while it was down
    setTimeout(sweep, 5_000).unref();
    setInterval(sweep, SWEEP_MS).unref();
  }

  /** Filter for a "running" review nobody is working on any more. */
  private static stale = () => {
    const cutoff = new Date(Date.now() - STALE_MS);
    return { $or: [{ beatAt: { $lt: cutoff } }, { beatAt: { $exists: false }, startedAt: { $lt: cutoff } }] };
  };

  /** Starts again each lost review whose pull request is still open at the same head; marks the rest failed. */
  async sweep(): Promise<void> {
    const lost = await this.auth.c.reviews.find({ status: "running", ...AiReviewer.stale() }).limit(50).toArray();
    for (const r of lost) {
      const pull = await this.auth.c.pulls.findOne({ _id: r.pull, state: "open" });
      const repo = pull && (await this.auth.c.repos.findOne({ _id: pull.repo }));
      const head = repo && (await (await this.provider.open(repo._id.toHexString())).getRef(pull.head));
      if (repo?.aiReview && head === r.headSha && (await this.start(repo, pull))) continue;
      await this.auth.c.reviews.updateOne(
        { _id: r._id, status: "running", ...AiReviewer.stale() },
        { $set: { status: "error", error: "the review was interrupted", finishedAt: new Date() } },
      );
    }
  }

  /** Where a repository's API key is sealed: a sealed key copied to another repository won't open. */
  static keyContext = (repo: RepoDoc) => `${repo._id.toHexString()}/ovc-ai`;

  /** The repository's own model when it has one, else the server's; null = no model. */
  configFor(repo: RepoDoc): AiConfig | null {
    const own = repo.ai;
    if (!own) return this.config;
    let apiKey: string | undefined;
    if (own.keySealed) {
      const secret = this.auth.opts.secretsKey;
      if (!secret) throw new Error("the server can't read this repository's API key (OVC_SECRETS_KEY is not set)");
      apiKey = unseal(own.keySealed, secret, AiReviewer.keyContext(repo));
    }
    return { provider: own.provider, model: own.model, effort: own.effort, baseUrl: own.baseUrl, apiKey };
  }

  /** Reviews were just turned on: every open pull request without a review of its head gets one. */
  async onEnabled(repo: RepoDoc): Promise<void> {
    if (!repo.aiReview || !this.configFor(repo)) return;
    const pulls = await this.auth.c.pulls.find({ repo: repo._id, state: "open" }).sort({ number: -1 }).limit(20).toArray();
    for (const pull of pulls) {
      const store = await this.provider.open(repo._id.toHexString());
      const head = await store.getRef(pull.head);
      if (head && !(await this.auth.c.reviews.findOne({ pull: pull._id, headSha: head, status: "done" }))) await this.start(repo, pull);
    }
  }

  /** A push to `branch`: reviews again every open pull request that has it as its head. */
  async onPush(repoId: string, branch: string): Promise<void> {
    const repo = await this.auth.c.repos.findOne({ _id: new ObjectId(repoId) });
    if (!repo?.aiReview || !this.configFor(repo)) return;
    const pulls = await this.auth.c.pulls.find({ repo: repo._id, head: branch, state: "open" }).toArray();
    for (const pull of pulls) await this.start(repo, pull);
  }

  /** Claims the review of `pull` at its current head; false when one is already running. */
  async start(repo: RepoDoc, pull: PullDoc): Promise<boolean> {
    const config = this.configFor(repo);
    if (!config) return false;
    const store = await this.provider.open(repo._id.toHexString());
    const [base, head] = [await store.getRef(pull.base), await store.getRef(pull.head)];
    if (!base || !head) return false;
    const key = { pull: pull._id, headSha: head };
    try {
      await this.auth.c.reviews.updateOne(
        { ...key, $or: [{ status: { $ne: "running" } }, AiReviewer.stale()] },
        { $set: { status: "running", startedAt: new Date(), beatAt: new Date(), repo: repo._id }, $unset: { error: "" } },
        { upsert: true },
      );
    } catch (e) {
      if (e instanceof MongoServerError && e.code === 11000) return false; // already running
      throw e;
    }

    // waiting for a slot counts as alive too
    const beat = setInterval(() => void this.auth.c.reviews.updateOne({ ...key, status: "running" }, { $set: { beatAt: new Date() } }).catch(() => {}), BEAT_MS);
    void this.slot(async () => {
      await this.auth.c.reviews.updateOne(key, { $set: { startedAt: new Date(), beatAt: new Date() } });
      const load = (h: string) => readCommit(store, h);
      const ancestor = await mergeBase(base, head, load);
      const treeHash = (await load(head)).treeHash;
      const { files } = await fileDiffs(store, ancestor && (await load(ancestor)).treeHash, treeHash);
      if (!files.length) throw new Error("there are no changes to review");
      if (repo.ai) await checkPublicUrl(config.baseUrl);
      const result = await review(config, { title: pull.title, body: pull.body, files, store, treeHash });
      // the repository or pull request may be gone by now
      if (!(await this.auth.c.pulls.findOne({ _id: pull._id }))) return;
      await this.auth.c.comments.insertOne({
        _id: new ObjectId(),
        repo: repo._id,
        pull: pull._id,
        author: BOT_ID,
        bot: true,
        body: commentBody(result, head, config.model),
        createdAt: new Date(),
      });
      const { inputTokens, outputTokens } = result;
      await this.auth.c.reviews.updateOne(key, { $set: { status: "done", finishedAt: new Date(), inputTokens, outputTokens } });
    }).catch(async (e) => {
      console.error(`ovc-ai review of ${repo.owner}/${repo.name}#${pull.number} failed:`, e);
      const error = String((e as Error).message ?? e).slice(0, 500);
      await this.auth.c.reviews.updateOne(key, { $set: { status: "error", error, finishedAt: new Date() } }).catch(() => {});
    }).finally(() => clearInterval(beat));
    return true;
  }

  private async slot(work: () => Promise<void>) {
    while (this.running >= MAX_PARALLEL) await new Promise<void>((r) => this.queue.push(r));
    this.running++;
    try {
      await work();
    } finally {
      this.running--;
      this.queue.shift()?.();
    }
  }
}
