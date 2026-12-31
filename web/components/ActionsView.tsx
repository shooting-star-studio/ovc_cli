"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { ClientError, request } from "@/lib/client";
import { Note } from "./app/bits";
import { When } from "./ui";

type Conclusion = "success" | "failure" | "cancelled" | "skipped" | null;
type Run = {
  number: number; name: string; event: string; branch: string; commit: string; actor: string;
  status: string; conclusion: Conclusion; error: string | null; createdAt: string;
};
type Workflow = {
  path: string; name: string; on: string[]; error: string | null;
  inputs: Record<string, { description?: string; default?: unknown; required?: boolean }>;
};
type Step = { id: string; name: string; status: string; conclusion: Conclusion };
type Job = { id: string; name: string; status: string; conclusion: Conclusion; steps: Step[] };
type Overview = { enabled: boolean; workflows: Workflow[]; runs: Run[] };

const POLL_MS = 3000;

const SAMPLE = `# .github/workflows/ci.yml
name: CI
on: push
jobs:
  hello:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - run: echo "hello from ovc"`;

function State({ status, conclusion }: { status: string; conclusion: Conclusion }) {
  const color = conclusion === "success" ? "g" : conclusion === "failure" ? "r" : status === "in_progress" ? "y" : "";
  return <span className={`chip ${color}`}>{conclusion ?? status.replace("_", " ")}</span>;
}

/** Calls `load` now and every few seconds, rendering only when the answer changes; `error` holds the last failure. */
function usePolled<T>(load: () => Promise<T>, active: (data: T) => boolean) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [round, setRound] = useState(0);
  const last = useRef("");
  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      let next: T | null = null;
      try {
        next = await load();
        if (stopped) return;
        const text = JSON.stringify(next);
        if (text !== last.current) {
          last.current = text;
          setData(next);
        }
        setError("");
      } catch (e) {
        if (stopped) return;
        setError((e as ClientError).message);
      }
      if (!next || active(next)) timer = setTimeout(tick, POLL_MS);
    };
    void tick();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
    // `active` only reads the data it is given
  }, [load, round]); // eslint-disable-line react-hooks/exhaustive-deps
  return { data, error, reload: useCallback(() => setRound((n) => n + 1), []) };
}

export function ActionsView({ base, role }: { base: string; role: string }) {
  const [open, setOpen] = useState<number | null>(null);
  const load = useCallback(() => request<Overview>("GET", base), [base]);
  // a push can start a run at any time, so the list keeps polling
  const { data, error, reload } = usePolled(load, () => true);
  const [actionError, setActionError] = useState("");
  const canWrite = role !== "read";

  async function act(path: string, body: unknown, then?: (result: any) => void) {
    setActionError("");
    try {
      const result = await request("POST", `${base}/${path}`, body);
      then?.(result);
      reload();
    } catch (e) {
      setActionError((e as Error).message);
    }
  }

  if (!data) return error ? <Note>{error}</Note> : <Note>Loading…</Note>;
  return (
    <div className="stack-y">
      {(actionError || error) && <p className="err" role="alert">{actionError || error}</p>}
      {!data.enabled && (
        <Card>
          <CardContent className="pad">
            <p>Actions is off for this repository. Turning it on lets the workflows in <code>.github/workflows</code> run code on the server&apos;s runners.</p>
            {role === "owner" ? (
              <Button variant="fill" onClick={() => act("enable", { enabled: true })}>Enable Actions</Button>
            ) : (
              <p className="dim">Only an owner can turn it on.</p>
            )}
          </CardContent>
        </Card>
      )}
      {data.enabled && role === "owner" && open === null && (
        <div className="sh">
          <span className="dim sm">Workflows run on every push. Secrets and variables are under Settings.</span>
          <Button size="sm" onClick={() => confirm("Turn Actions off for this repository?") && act("enable", { enabled: false })}>
            Turn off
          </Button>
        </div>
      )}
      {open !== null ? (
        <RunDetail key={open} base={base} number={open} canWrite={canWrite} act={act} open={setOpen} />
      ) : (
        <>
          {data.workflows.length === 0 && (
            <Card>
              <CardContent className="joblog">
                <p className="pad">No workflows yet. Add this file to the repository and push it:</p>
                <pre>{SAMPLE}</pre>
              </CardContent>
            </Card>
          )}
          {data.workflows.map((w) => (
            <Card key={w.path}>
              <CardContent className="pad">
                <b>{w.name}</b> <span className="dim sm">{w.path}{w.on.length > 0 && ` · on ${w.on.join(", ")}`}</span>
                {w.error ? (
                  <p className="err">{w.error}</p>
                ) : (
                  <form
                    className="newtok"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const inputs = Object.fromEntries(new FormData(e.currentTarget));
                      void act("dispatch", { workflow: w.path, inputs }, (run: Run) => setOpen(run.number));
                    }}
                  >
                    {Object.entries(w.inputs).map(([name, spec]) => (
                      <label key={name} className="grow">
                        {spec?.description ?? name}
                        <Input name={name} required={spec?.required} defaultValue={String(spec?.default ?? "")} />
                      </label>
                    ))}
                    <Button type="submit" disabled={!data.enabled || !canWrite}>Run workflow</Button>
                  </form>
                )}
              </CardContent>
            </Card>
          ))}
          {data.runs.length === 0 ? (
            data.enabled && data.workflows.length > 0 && <Note>No runs yet. Push, or press Run workflow.</Note>
          ) : (
            <Card>
              <CardContent className="runs">
                {data.runs.map((r) => (
                  <button key={r.number} type="button" onClick={() => setOpen(r.number)}>
                    <State status={r.status} conclusion={r.conclusion} />
                    <span className="nm">{r.name} <span className="dim">#{r.number}</span></span>
                    <span className="msg">{r.event} · {r.branch} · {r.commit.slice(0, 7)} · {r.actor}</span>
                    <span className="when"><When iso={r.createdAt} /></span>
                  </button>
                ))}
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
}

function RunDetail({ base, number, canWrite, act, open }: {
  base: string; number: number; canWrite: boolean; open: (n: number | null) => void;
  act: (path: string, body: unknown, then?: (result: any) => void) => Promise<void>;
}) {
  const load = useCallback(() => request<{ run: Run; jobs: Job[] }>("GET", `${base}/run?number=${number}`), [base, number]);
  const { data, error, reload } = usePolled(load, (d) => d.run.status !== "completed");
  const [jobId, setJobId] = useState<string | null>(null);
  if (!data) return error ? <Note>{error}</Note> : <Note>Loading…</Note>;
  const { run, jobs } = data;
  const job = jobs.find((j) => j.id === jobId) ?? jobs.find((j) => j.conclusion === "failure") ?? jobs[0];
  return (
    <div className="stack-y">
      <div className="sh">
        <div>
          <Button size="sm" onClick={() => open(null)}>All runs</Button>{" "}
          <b>{run.name} #{run.number}</b> <State status={run.status} conclusion={run.conclusion} />
        </div>
        {canWrite && (
          run.status === "completed"
            ? <Button size="sm" onClick={() => act("rerun", { number }, (next: Run) => open(next.number))}>Re-run</Button>
            : <Button size="sm" variant="danger" onClick={() => act("cancel", { number }).then(reload)}>Cancel</Button>
        )}
      </div>
      {run.error && <p className="err" role="alert">{run.error}</p>}
      <div className="rundetail">
        <Card>
          <CardContent className="runs">
            {jobs.map((j) => (
              <button key={j.id} type="button" aria-current={j.id === job?.id || undefined} onClick={() => setJobId(j.id)}>
                <State status={j.status} conclusion={j.conclusion} />
                <span className="nm">{j.name}</span>
              </button>
            ))}
          </CardContent>
        </Card>
        {job && <JobLog key={job.id} base={base} number={number} job={job} />}
      </div>
    </div>
  );
}

function JobLog({ base, number, job }: { base: string; number: number; job: Job }) {
  const done = job.status === "completed";
  // `done` is part of the loader so a finishing job is read once more
  const load = useCallback(
    () => request<{ steps: Record<string, string>; truncated: boolean }>("GET", `${base}/log?number=${number}&job=${job.id}`),
    [base, number, job.id, done], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const { data, error } = usePolled(load, () => !done);
  // lines written before a step starts (a job that never ran) belong to no listed step
  const other = Object.entries(data?.steps ?? {}).filter(([id]) => !job.steps.some((s) => s.id === id));
  return (
    <Card>
      <CardContent className="joblog">
        {error && <p className="err">{error}</p>}
        {other.map(([id, text]) => <pre key={id}>{plain(text)}</pre>)}
        {job.steps.map((s) => (
          <details key={s.id} open={s.conclusion === "failure" || undefined}>
            <summary>
              <State status={s.status} conclusion={s.conclusion} /> {s.name}
            </summary>
            <pre>{plain(data?.steps[s.id] ?? "")}</pre>
          </details>
        ))}
        {!job.steps.length && !other.length && <p className="dim">{job.status === "queued" ? "Waiting for a runner…" : "No output."}</p>}
        {data?.truncated && <p className="dim">The log is too long to show in full.</p>}
      </CardContent>
    </Card>
  );
}

/** Drops the runner's timestamps, terminal colour codes and group markers. */
const plain = (log: string) => log.replace(/^\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, "").replace(/\u001b\[[\d;]*m/g, "").replace(/^##\[endgroup\]\n/gm, "").replace(/^##\[\w+\]/gm, "");
