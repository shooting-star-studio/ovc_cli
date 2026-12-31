// The job graph of a run and the Markdown report of a failed one.

/** Drops the runner's timestamps, terminal colour codes and group markers. */
export const plain = (log: string) =>
  log.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, "").replace(/\u001b\[[\d;]*m/g, "").replace(/^##\[endgroup\]\n/gm, "").replace(/^##\[\w+\]/gm, "");

/** Column = longest chain of `needs` before the job; row = order within the column. */
export function layout<J extends { key: string; needs?: string[] }>(jobs: J[]) {
  const depths = new Map<string, number>();
  const depth = (key: string): number => {
    let d = depths.get(key);
    if (d === undefined) {
      // the server refuses workflows whose `needs` form a cycle
      const needs = jobs.find((j) => j.key === key)?.needs ?? [];
      d = needs.length ? 1 + Math.max(...needs.map(depth)) : 0;
      depths.set(key, d);
    }
    return d;
  };
  const rows: number[] = [];
  return jobs.map((job) => {
    const col = depth(job.key);
    const row = rows[col] ?? 0;
    rows[col] = row + 1;
    return { job, col, row };
  });
}

/** Jobs of one column that need the same jobs and are needed by the same jobs share a box. */
export function groups<J extends { key: string; needs?: string[] }>(jobs: J[]) {
  const found = new Map<string, { col: number; jobs: J[] }>();
  for (const { job, col } of layout(jobs)) {
    const needed = jobs.filter((j) => j.needs?.includes(job.key)).map((j) => j.key);
    const id = JSON.stringify([col, [...(job.needs ?? [])].sort(), [...new Set(needed)].sort()]);
    const group = found.get(id) ?? { col, jobs: [] };
    group.jobs.push(job);
    found.set(id, group);
  }
  return [...found.values()];
}

/** A line that leaves to the right, turns just before its target and enters it from the left, with round corners. */
export function connector(x1: number, y1: number, x2: number, y2: number, bend: number) {
  const r = Math.min(bend, Math.abs(y2 - y1) / 2);
  const down = Math.sign(y2 - y1);
  if (!down) return `M${x1},${y1} H${x2}`;
  const x = x2 - bend;
  return `M${x1},${y1} H${x - r} Q${x},${y1} ${x},${y1 + down * r} V${y2 - down * r} Q${x},${y2} ${x + r},${y2} H${x2}`;
}

type ReportRun = {
  name: string; number: number; title?: string; event: string; branch: string; commit: string; actor: string; error: string | null;
};
type ReportJob = {
  id: string; name: string; conclusion: string | null; steps: { id: string; name: string; conclusion: string | null }[];
};

const TAIL = 40;
const MARK: Record<string, string> = { success: "✅", failure: "❌", cancelled: "⛔", skipped: "⏭️" };
// a log line that opens a fence would end the block early
const fence = (lines: string[]) => ["```", ...lines.map((l) => (/^ {0,3}```/.test(l) ? `    ${l}` : l)), "```"];

/** `logs` is by job id, then step id, as the runner sent them. */
export function failureReport(run: ReportRun, jobs: ReportJob[], logs: Record<string, Record<string, string>>) {
  const out = [
    `# ${run.name} #${run.number} failed`,
    "",
    `- Commit: \`${run.commit.slice(0, 7)}\` on \`${run.branch}\`${run.title ? `, ${run.title}` : ""}`,
    `- Trigger: ${run.event} by ${run.actor}`,
  ];
  if (run.error) out.push("", "## Workflow error", "", ...fence(run.error.split("\n")));
  if (jobs.length) out.push("", "## Jobs", "", ...jobs.map((j) => `- ${MARK[j.conclusion ?? ""] ?? "•"} ${j.name}: ${j.conclusion ?? "not finished"}`));
  for (const job of jobs.filter((j) => j.conclusion === "failure")) {
    const steps = logs[job.id] ?? {};
    const step = job.steps.find((s) => s.conclusion === "failure");
    const raw = (step ? (steps[step.id] ?? "") : Object.values(steps).join("")).trimEnd();
    const errors = raw.split("\n").filter((l) => l.includes("##[error]")).map((l) => plain(l));
    const lines = plain(raw).split("\n");
    out.push("", `## ${job.name}`, "", step ? `Failed step: **${step.name}**` : "No step reported the failure.");
    if (errors.length) out.push("", "### Errors", "", ...fence(errors));
    if (raw) out.push("", lines.length > TAIL ? `### Last ${TAIL} log lines` : "### Log", "", ...fence(lines.slice(-TAIL)));
  }
  return out.join("\n") + "\n";
}
