"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { repoApiPath, request } from "@/lib/client";
import type { PullAi } from "@/lib/types";
import { Av } from "./app/bits";

/** Reloads the page's data while something on it is still running. */
export function AutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [active, router]);
  return null;
}

/** ovc-ai as a reviewer: what it is doing, and a button to have it review. */
export function AiReviewer({ owner, repo, number, open, headSha, ai }: { owner: string; repo: string; number: number; open: boolean; headSha: string | null; ai: PullAi }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const status = ai.review?.status;

  async function start() {
    setBusy(true);
    setError("");
    try {
      await request("POST", `${repoApiPath(owner, repo)}/pulls/${number}/review`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      router.refresh();
      setBusy(false);
    }
  }

  if (!ai.enabled || !ai.configured) return <p className="dim sm">ovc-ai is off: an owner can choose a model in Settings → ovc-ai</p>;
  return (
    <>
      <div className="reviewer">
        <Av name="ovc-ai" size={22} />
        <b>ovc-ai</b>
        <span className="dim sm" role="status">
          {status === "running" ? "reviewing…" : status === "error" ? "failed" : !ai.review ? "waiting to review" : ai.review.headSha !== headSha ? "reviewing the new commits soon" : "reviewed"}
        </span>
      </div>
      {status === "error" && <p className="dim sm">{ai.review!.error}</p>}
      {error && <p className="err" role="alert">{error}</p>}
      {/* reviews start by themselves on each new pull request and push; the button is for a failed one */}
      {open && ai.canRun && status === "error" && (
        <div>
          <Button size="sm" disabled={busy} onClick={start}>
            Try again
          </Button>
        </div>
      )}
    </>
  );
}

/** Who is responsible for the pull request; writers change it. `assignable` is empty for everyone else. */
export function Assignees({ owner, repo, number, me, assignees, assignable }: { owner: string; repo: string; number: number; me: string; assignees: string[]; assignable: string[] }) {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canAssign = assignable.length > 0;

  async function set(next: string[]) {
    setBusy(true);
    setError("");
    try {
      await request("PUT", `${repoApiPath(owner, repo)}/pulls/${number}/assignees`, { assignees: next });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      router.refresh();
      setBusy(false);
    }
  }
  const toggle = (name: string) => set(assignees.includes(name) ? assignees.filter((a) => a !== name) : [...assignees, name]);

  return (
    <>
      <div className="head">
        <h3>Assignees</h3>
        {canAssign && (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" className="edit">
                Edit
              </button>
            </PopoverTrigger>
            <PopoverContent className="clonepop assignpop" aria-label="Assignees">
              {assignable.map((name) => (
                <label key={name}>
                  <input type="checkbox" checked={assignees.includes(name)} disabled={busy} onChange={() => toggle(name)} />
                  <Av name={name} size={22} />
                  {name}
                </label>
              ))}
            </PopoverContent>
          </Popover>
        )}
      </div>
      {assignees.map((name) => (
        <div className="reviewer" key={name}>
          <Av name={name} size={22} />
          <b>{name}</b>
        </div>
      ))}
      {!assignees.length && (
        <p className="dim sm">
          No one
          {assignable.includes(me) && (
            <>
              {", "}
              <button type="button" className="edit" disabled={busy} onClick={() => set([me])}>
                assign yourself
              </button>
            </>
          )}
        </p>
      )}
      {error && <p className="err" role="alert">{error}</p>}
    </>
  );
}
