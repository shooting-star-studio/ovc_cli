import Link from "next/link";
import type { PullCheck, PullChecks } from "@/lib/types";

/** A job's state in one word, as its icon and the summary use it. */
const stateOf = (c: PullCheck) =>
  c.conclusion ?? (c.status === "in_progress" ? "in_progress" : c.status === "not_run" ? "not_run" : "queued");

const WORDS: Record<string, string> = {
  success: "successful",
  failure: "failing",
  cancelled: "cancelled",
  skipped: "skipped",
  in_progress: "in progress",
  queued: "queued",
  not_run: "not run",
};
const MARKS: Record<string, string> = { success: "✓", failure: "✕", cancelled: "⊘", skipped: "⊘" };

export const checksRunning = (checks: PullChecks | null) =>
  checks?.jobs.some((c) => c.status !== "completed" && c.status !== "not_run") ?? false;

function took(c: PullCheck) {
  if (!c.startedAt || !c.finishedAt) return "";
  const s = Math.max(0, Math.round((Date.parse(c.finishedAt) - Date.parse(c.startedAt)) / 1000));
  return s < 60 ? ` in ${s}s` : ` in ${Math.floor(s / 60)}m ${s % 60}s`;
}

/** The CI jobs of the head commit, inside the merge box. */
export function Checks({ root, checks }: { root: string; checks: PullChecks }) {
  const count = new Map<string, number>();
  for (const c of checks.jobs) count.set(stateOf(c), (count.get(stateOf(c)) ?? 0) + 1);
  const title = count.has("failure")
    ? "Some checks were not successful"
    : checksRunning(checks)
      ? "Some checks haven't completed yet"
      : count.has("not_run") || count.has("cancelled")
        ? "Some checks have not run"
        : "All checks have passed";
  if (!checks.jobs.length) {
    return (
      <section>
        <b>No checks</b>
        <small>This commit has no workflow in .ovc/workflows.</small>
      </section>
    );
  }
  return (
    <section>
      <b style={{ color: count.has("failure") ? "var(--r)" : undefined }}>{title}</b>
      <small>
        {[...count].map(([state, n]) => `${n} ${WORDS[state]}`).join(", ")}
        {!checks.enabled && ". Actions is off for this repository."}
      </small>
      <ul className="checks">
        {checks.jobs.map((c, i) => {
          const state = stateOf(c);
          return (
            <li key={i}>
              <span className={`ri ${state}`} role="img" aria-label={WORDS[state]}>
                {MARKS[state] ?? ""}
              </span>
              <span className="name">
                <b>
                  {c.workflow} / {c.name}
                </b>
                <span className="dim">
                  {WORDS[state]}
                  {took(c)}
                </span>
              </span>
              {c.run !== null && (
                <Link className="link" href={`${root}/actions?run=${c.run}`}>
                  Details
                </Link>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
