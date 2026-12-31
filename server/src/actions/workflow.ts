/** Reading workflow files: validation, `on:` filters, matrix and `${{ }}` as the server needs them. */
import { data, Evaluator, Lexer, Parser, wellKnownFunctions } from "@actions/expressions";

export type Step = {
  id?: string; name?: string; uses?: string; run?: string; if?: unknown; with?: Record<string, unknown>;
  env?: Record<string, unknown>; shell?: string; "working-directory"?: string;
  "continue-on-error"?: unknown; "timeout-minutes"?: unknown;
};
export type JobDef = {
  name?: string; "runs-on": unknown; needs?: string | string[]; if?: unknown; steps: Step[];
  env?: Record<string, unknown>; outputs?: Record<string, unknown>; defaults?: { run?: Record<string, unknown> };
  strategy?: { matrix?: unknown; "fail-fast"?: boolean }; "continue-on-error"?: unknown; "timeout-minutes"?: unknown;
};
export type Workflow = {
  name?: string; on: Record<string, any>; env?: Record<string, unknown>;
  defaults?: { run?: Record<string, unknown> }; jobs: Record<string, JobDef>;
};

export const needsOf = (job: JobDef) => (job.needs === undefined ? [] : [job.needs].flat());

const isObject = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);

/** Parses and checks a workflow. Throws with a message meant for the user. */
export function parseWorkflow(text: string): Workflow {
  const doc = Bun.YAML.parse(text) as any;
  if (!isObject(doc)) throw new Error("the workflow must be a YAML mapping");
  const on = typeof doc.on === "string" ? { [doc.on]: null }
    : Array.isArray(doc.on) ? Object.fromEntries(doc.on.map((e: string) => [e, null])) : doc.on;
  if (!isObject(on)) throw new Error("`on:` is missing");
  if (!isObject(doc.jobs) || !Object.keys(doc.jobs).length) throw new Error("`jobs:` is missing");

  for (const [id, job] of Object.entries<any>(doc.jobs)) {
    const fail = (why: string) => { throw new Error(`job "${id}": ${why}`); };
    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(id)) fail("invalid job id");
    if (!isObject(job)) fail("must be a mapping");
    // refuse what would silently behave differently from GitHub
    for (const key of ["uses", "container", "services", "environment", "concurrency"]) {
      if (job[key] !== undefined) fail(`\`${key}\` is not supported yet`);
    }
    if (job["runs-on"] === undefined) fail("`runs-on` is missing");
    if (!Array.isArray(job.steps) || !job.steps.length) fail("`steps` is missing");
    for (const step of job.steps) {
      if (!isObject(step) || (step.run === undefined) === (step.uses === undefined)) fail("each step needs `run` or `uses`");
      if (String(step.uses ?? "").startsWith("docker://")) fail("docker:// steps are not supported yet");
    }
    for (const n of needsOf(job)) if (!(n in doc.jobs)) fail(`needs unknown job "${n}"`);
  }
  if (doc.concurrency !== undefined) throw new Error("`concurrency` is not supported yet");

  const done = new Set<string>();
  const visit = (id: string, path: Set<string>) => {
    if (done.has(id)) return;
    if (path.has(id)) throw new Error(`\`needs\` has a cycle through "${id}"`);
    path.add(id);
    needsOf(doc.jobs[id]).forEach((n) => visit(n, path));
    path.delete(id);
    done.add(id);
  };
  Object.keys(doc.jobs).forEach((id) => visit(id, new Set()));
  return { ...(doc as Workflow), on };
}

/** GitHub's filter patterns: `*` stops at `/`, `**` does not; later `!` patterns take matches back. */
export function matchFilter(patterns: string[], value: string) {
  let matched = false;
  for (const raw of patterns) {
    const negated = raw.startsWith("!");
    const source = (negated ? raw.slice(1) : raw)
      .replace(/[.^${}()|\\]/g, "\\$&")
      .replace(/\*\*\/|\*\*|\*/g, (m) => (m === "**/" ? "(?:.*/)?" : m === "**" ? ".*" : "[^/]*"));
    if (new RegExp(`^${source}$`).test(value)) matched = !negated;
  }
  return matched;
}

export function matchesPush(wf: Workflow, branch: string, paths: string[]) {
  if (!("push" in wf.on)) return false;
  const f = wf.on.push ?? {};
  // only tag filters: GitHub does not run it for branches
  if (!f.branches && !f["branches-ignore"] && (f.tags || f["tags-ignore"])) return false;
  if (f.branches && !matchFilter(f.branches, branch)) return false;
  if (f["branches-ignore"] && matchFilter(f["branches-ignore"], branch)) return false;
  if (f.paths && !paths.some((p) => matchFilter(f.paths, p))) return false;
  if (f["paths-ignore"] && paths.every((p) => matchFilter(f["paths-ignore"], p))) return false;
  return true;
}

export type Status = "success" | "failure" | "cancelled" | "skipped";

/** Evaluates one expression (without `${{ }}`). `needs` results drive the status functions. */
export function evaluate(expr: string, context: object, status: { failed?: boolean; blocked?: boolean; cancelled?: boolean } = {}): any {
  const fn = (name: string, value: () => boolean) =>
    ({ name, minArgs: 0, maxArgs: 0, call: () => new data.BooleanData(value()) });
  const functions = [
    fn("success", () => !status.failed && !status.blocked && !status.cancelled),
    fn("failure", () => !!status.failed),
    fn("cancelled", () => !!status.cancelled),
    fn("always", () => true),
  ];
  const ctx = JSON.parse(JSON.stringify(context), data.reviver) as data.Dictionary;
  const tree = new Parser(new Lexer(expr).lex().tokens, Object.keys(context), functions).parse();
  const map = new Map([...functions, ...Object.values(wellKnownFunctions)].map((f) => [f.name, f]));
  return JSON.parse(JSON.stringify(new Evaluator(tree, ctx, map).evaluate(), data.replacer));
}

const EXPR = /\$\{\{([\s\S]*?)\}\}/g;
const whole = (s: string) => /^\s*\$\{\{((?:(?!\}\})[\s\S])*)\}\}\s*$/.exec(s)?.[1]?.trim();

/** Replaces `${{ }}` in a value. A value that is one expression keeps its type. */
export function interpolate(value: unknown, context: object): any {
  if (Array.isArray(value)) return value.map((v) => interpolate(v, context));
  if (isObject(value)) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, interpolate(v, context)]));
  if (typeof value !== "string") return value;
  const one = whole(value);
  if (one !== undefined) return evaluate(one, context);
  return value.replace(EXPR, (_, e) => {
    const out = evaluate(e.trim(), context);
    return out === null ? "" : typeof out === "object" ? JSON.stringify(out) : String(out);
  });
}

/** An `if:` as written, with GitHub's implicit `success() &&`. */
export function condition(raw: unknown): string {
  const text = raw === undefined || raw === null ? "" : String(raw).trim();
  const expr = (whole(text) ?? text).trim();
  if (!expr) return "success()";
  return /\b(success|failure|cancelled|always)\s*\(/.test(expr) ? expr : `success() && (${expr})`;
}

/** The runner's TemplateToken for a YAML value; `${{ }}` is left for the runner to evaluate. */
export function token(value: unknown): unknown {
  if (Array.isArray(value)) return { type: 1, seq: value.map(token) };
  if (isObject(value)) {
    return { type: 2, map: Object.entries(value).map(([k, v]) => ({ Key: k, Value: token(v) })) };
  }
  const s = value === null || value === undefined ? "" : String(value);
  if (!s.includes("${{")) return s;
  const one = whole(s);
  if (one !== undefined) return { type: 3, expr: one };
  const args: string[] = [];
  const quote = (t: string) => t.replace(/'/g, "''").replace(/[{}]/g, "$&$&");
  let format = "";
  let last = 0;
  for (const m of s.matchAll(EXPR)) {
    format += `${quote(s.slice(last, m.index))}{${args.length}}`;
    args.push(m[1]!.trim());
    last = m.index + m[0].length;
  }
  return { type: 3, expr: `format('${format}${quote(s.slice(last))}', ${args.join(", ")})` };
}

/** The runner's PipelineContextData for a JSON value. */
export function contextData(value: unknown): unknown {
  if (Array.isArray(value)) return { t: 1, a: value.map(contextData) };
  if (isObject(value)) return { t: 2, d: Object.entries(value).map(([k, v]) => ({ k, v: contextData(v) })) };
  return value ?? null;
}

export const MAX_MATRIX_JOBS = 256;

/** `strategy.matrix` into one value set per job, following GitHub's include/exclude rules. */
export function expandMatrix(matrix: unknown): Record<string, unknown>[] {
  if (!isObject(matrix)) throw new Error("`strategy.matrix` must be a mapping");
  const { include = [], exclude = [], ...axes } = matrix;
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  let combos: Record<string, unknown>[] = Object.keys(axes).length ? [{}] : [];
  for (const [key, values] of Object.entries(axes)) {
    if (!Array.isArray(values)) throw new Error(`matrix.${key} must be a list`);
    combos = combos.flatMap((c) => values.map((v) => ({ ...c, [key]: v })));
    if (combos.length > MAX_MATRIX_JOBS) throw new Error(`a matrix may produce at most ${MAX_MATRIX_JOBS} jobs`);
  }
  combos = combos.filter((c) => !exclude.some((x: any) => Object.entries(x).every(([k, v]) => same(c[k], v))));
  const original = combos.length;
  for (const extra of include as Record<string, unknown>[]) {
    let added = false;
    for (let i = 0; i < original; i++) {
      if (Object.entries(extra).every(([k, v]) => !(k in axes) || same(combos[i]![k], v))) {
        Object.assign(combos[i]!, extra);
        added = true;
      }
    }
    if (!added) combos.push({ ...extra });
  }
  if (!combos.length || combos.length > MAX_MATRIX_JOBS) {
    throw new Error(`a matrix must produce 1 to ${MAX_MATRIX_JOBS} jobs`);
  }
  return combos;
}
