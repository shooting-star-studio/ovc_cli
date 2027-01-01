import type { Progress } from "@ovc/shared/storage/sync.ts";

const LABELS: Record<Progress["phase"], string> = {
  count: "Counting objects",
  check: "Checking server",
  upload: "Uploading objects",
  commits: "Receiving commits",
  trees: "Receiving trees",
  files: "Receiving files",
};

const mb = (n: number) => (n / 1024 / 1024).toFixed(1);

/** One phase's line, e.g. "Uploading objects:  43% (80/186), 34.2/79.5 MB | 4.1 MB/s". */
export function formatProgress(p: Progress, secs: number, finished: boolean): string {
  const label = LABELS[p.phase];
  if (p.phase === "count") return `${label}: ${p.done}, done.`;
  if (p.phase === "check") return `${label}: ${p.done} missing.`;
  const end = finished ? ", done." : "";
  if (p.total === undefined || p.phase === "commits" || p.phase === "trees") return `${label}: ${p.done}${end}`;
  const pct = p.total ? Math.floor((p.done / p.total) * 100) : 100;
  let line = `${label}: ${String(pct).padStart(3)}% (${p.done}/${p.total})`;
  if (p.bytes !== undefined) {
    line += p.totalBytes !== undefined ? `, ${mb(p.bytes)}/${mb(p.totalBytes)} MB` : `, ${mb(p.bytes)} MB`;
    if (secs > 0.5) line += ` | ${mb(p.bytes / secs)} MB/s`;
  }
  return line + end;
}

/**
 * Draws progress on stderr. In a terminal the current phase's line is redrawn in place; elsewhere
 * (a pipe, CI) only each phase's final line is printed, so logs stay short.
 */
export function progressPrinter(out: NodeJS.WriteStream = process.stderr) {
  const tty = !!out.isTTY;
  let last: Progress | null = null;
  let started = 0;
  let drawn = 0; // ms of the last redraw: at most ~10 a second

  const finish = () => {
    if (!last) return;
    const line = formatProgress(last, (Date.now() - started) / 1000, true);
    out.write(tty ? `\r\x1b[K${line}\n` : `${line}\n`);
    last = null;
  };

  return {
    update(p: Progress) {
      if (last && last.phase !== p.phase) finish();
      if (!last) started = Date.now();
      last = p;
      // count and check are complete the moment they arrive
      if (p.phase === "count" || p.phase === "check") return finish();
      const now = Date.now();
      if (!tty || now - drawn < 100) return;
      drawn = now;
      out.write(`\r\x1b[K${formatProgress(p, (now - started) / 1000, false)}`);
    },
    /** Ends the current line: with ", done." after success, as it stands after a failure. */
    end(ok: boolean) {
      if (!last) return;
      if (ok) return finish();
      if (tty) out.write(`\r\x1b[K${formatProgress(last, (Date.now() - started) / 1000, false)}\n`);
      last = null;
    },
  };
}
