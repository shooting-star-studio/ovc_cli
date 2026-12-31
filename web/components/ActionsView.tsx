"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { ClientError, request } from "@/lib/client";
import { Icon, Note } from "./app/bits";
import { When } from "./ui";

type Conclusion = "success" | "failure" | "cancelled" | "skipped" | null;
type Run = {
  number: number; name: string; title?: string; workflow: string; finishedAt: string | null; event: string; branch: string; commit: string; actor: string;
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

// Radix refuses an empty value, and no branch, event or person can be called "*"
const ANY = "*";

const statusOf = (r: Run) => r.conclusion ?? r.status;
const label = (value: string) => value.replace("_", " ");

function duration(run: Run) {
  const s = Math.max(0, Math.round((Date.parse(run.finishedAt ?? new Date().toISOString()) - Date.parse(run.createdAt)) / 1000));
  return s < 60 ? `${s}s` : s < 3600 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}

function StatusIcon({ run }: { run: Run }) {
  const status = statusOf(run);
  const mark = { success: "✓", failure: "✕", cancelled: "⊘", skipped: "⊘" }[status] ?? "";
  return <span className={`ri ${status}`} role="img" aria-label={label(status)} title={label(status)}>{mark}</span>;
}

function Filter({ name, value, options, onChange }: {
  name: string; value: string; options: [string, string][]; onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="sel" aria-label={name} />
      <SelectContent>
        <SelectItem value={ANY}>{name}</SelectItem>
        {options.map(([v, text]) => <SelectItem key={v} value={v}>{text}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

const ALL = { workflow: ANY, event: ANY, status: ANY, branch: ANY, actor: ANY };

export function ActionsView({ base, role, run = null }: { base: string; role: string; run?: number | null }) {
  const [open, setOpen] = useState<number | null>(run);
  const load = useCallback(() => request<Overview>("GET", base), [base]);
  // a push can start a run at any time, so the list keeps polling
  const { data, error, reload } = usePolled(load, () => true);
  const [actionError, setActionError] = useState("");
  const [filter, setFilter] = useState(ALL);
  const [query, setQuery] = useState("");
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

  const selected = data.workflows.find((w) => w.path === filter.workflow);
  const pick = (workflow: string) => {
    setOpen(null);
    setFilter({ ...filter, workflow });
  };
  const options = (of: (r: Run) => string): [string, string][] => [...new Set(data.runs.map(of))].map((v) => [v, label(v)]);
  const needle = query.trim().toLowerCase();
  // shortcut: filters the latest runs the API sends (50); move them to the server when older runs must be found
  const runs = data.runs.filter((r) =>
    (filter.workflow === ANY || r.workflow === filter.workflow) &&
    (filter.event === ANY || r.event === filter.event) &&
    (filter.status === ANY || statusOf(r) === filter.status) &&
    (filter.branch === ANY || r.branch === filter.branch) &&
    (filter.actor === ANY || r.actor === filter.actor) &&
    `${r.title ?? ""} ${r.name} #${r.number} ${r.branch} ${r.actor} ${r.commit}`.toLowerCase().includes(needle),
  );
  const filters = (key: keyof typeof ALL) => (value: string) => setFilter({ ...filter, [key]: value });

  return (
    <div className="settings actions">
      <nav className="sidenav" aria-label="Workflows">
        <button type="button" aria-current={filter.workflow === ANY || undefined} onClick={() => pick(ANY)}>All workflows</button>
        {data.workflows.length > 0 && <span className="grp">Workflows</span>}
        {data.workflows.map((w) => (
          <button key={w.path} type="button" title={w.path} aria-current={filter.workflow === w.path || undefined} onClick={() => pick(w.path)}>
            {w.name}
          </button>
        ))}
        {data.enabled && role === "owner" && (
          <>
            <span className="grp">Management</span>
            <button type="button" onClick={() => confirm("Turn Actions off for this repository?") && act("enable", { enabled: false })}>
              Turn off Actions
            </button>
          </>
        )}
      </nav>
      <div className="stack-y">
        {(actionError || error) && <p className="err" role="alert">{actionError || error}</p>}
        {open !== null ? (
          <RunDetail key={open} base={base} number={open} canWrite={canWrite} act={act} open={setOpen} />
        ) : (
          <>
            <div className="sh">
              <div>
                <h2>{selected?.name ?? "All workflows"}</h2>
                <span className="dim sm">{selected ? selected.path : "Showing runs from all workflows"}</span>
              </div>
              <div className="tools">
                <Input className="field" type="search" aria-label="Search runs" placeholder="Search runs" value={query} onChange={(e) => setQuery(e.target.value)} />
                {!data.enabled && role === "owner" && (
                  <Button size="sm" variant="fill" onClick={() => act("enable", { enabled: true })}>Enable Actions</Button>
                )}
              </div>
            </div>
            {!data.enabled && (
              <p className="dim sm">
                Actions is off. Enabling it lets the workflows in <code>.ovc/workflows</code> run code on the server&apos;s runners.
                {role !== "owner" && " Only an owner can turn it on."}
              </p>
            )}
            {selected && (selected.error ? (
              <p className="err">{selected.error}</p>
            ) : data.enabled && canWrite && (
              <form
                key={selected.path}
                className="newtok"
                onSubmit={(e) => {
                  e.preventDefault();
                  const inputs = Object.fromEntries(new FormData(e.currentTarget));
                  void act("dispatch", { workflow: selected.path, inputs }, (run: Run) => setOpen(run.number));
                }}
              >
                {Object.entries(selected.inputs).map(([name, spec]) => (
                  <label key={name} className="grow">
                    {spec?.description ?? name}
                    <Input name={name} required={spec?.required} defaultValue={String(spec?.default ?? "")} />
                  </label>
                ))}
                <Button type="submit" size="sm">Run workflow</Button>
              </form>
            ))}
            <Card>
              <CardContent className="runs">
                <div className="runbar">
                  <b>{runs.length} workflow run{runs.length === 1 ? "" : "s"}</b>
                  <div className="tools">
                    <Filter name="Workflow" value={filter.workflow} onChange={filters("workflow")} options={data.workflows.map((w) => [w.path, w.name])} />
                    <Filter name="Event" value={filter.event} onChange={filters("event")} options={options((r) => r.event)} />
                    <Filter name="Status" value={filter.status} onChange={filters("status")} options={options(statusOf)} />
                    <Filter name="Branch" value={filter.branch} onChange={filters("branch")} options={options((r) => r.branch)} />
                    <Filter name="Actor" value={filter.actor} onChange={filters("actor")} options={options((r) => r.actor)} />
                  </div>
                </div>
                {runs.map((r) => (
                  <div key={r.number} className="run">
                    <StatusIcon run={r} />
                    <button type="button" className="what" onClick={() => setOpen(r.number)}>
                      <b>{r.title || r.name}</b>
                      <span>
                        {r.name} #{r.number}: {r.event === "push" ? `Commit ${r.commit.slice(0, 7)} pushed by ${r.actor}` : `Run manually by ${r.actor}`}
                      </span>
                    </button>
                    <span className="branch">{r.branch}</span>
                    <span className="meta">
                      <span><Icon name="clock" /> <When iso={r.createdAt} /></span>
                      <span>{duration(r)}</span>
                    </span>
                    {canWrite ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger className="more" aria-label={`Actions for run #${r.number}`}>•••</DropdownMenuTrigger>
                        <DropdownMenuContent className="dd runmenu">
                          {r.status === "completed" ? (
                            <DropdownMenuItem onSelect={() => act("rerun", { number: r.number })}>Re-run</DropdownMenuItem>
                          ) : (
                            <DropdownMenuItem onSelect={() => act("cancel", { number: r.number })}>Cancel</DropdownMenuItem>
                          )}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : <span />}
                  </div>
                ))}
                {runs.length === 0 && <p className="dim pad">{data.runs.length ? "No runs match." : "No runs yet."}</p>}
              </CardContent>
            </Card>
          </>
        )}
      </div>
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
          <Button size="sm" onClick={() => open(null)}>Back to runs</Button>{" "}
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
