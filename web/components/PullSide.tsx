"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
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

  if (!ai.enabled || !ai.configured) return <p className="dim sm">{ai.enabled ? "No model configured" : "ovc-ai is off for this repository"}</p>;
  return (
    <>
      <div className="reviewer">
        <Av name="ovc-ai" size={22} />
        <b>ovc-ai</b>
        <span className="dim sm" role="status">
          {status === "running" ? "reviewing…" : status === "error" ? "failed" : !ai.review ? "not reviewed" : ai.review.headSha !== headSha ? "outdated" : "reviewed"}
        </span>
      </div>
      {status === "error" && <p className="dim sm">{ai.review!.error}</p>}
      {error && <p className="err" role="alert">{error}</p>}
      {open && ai.canRun && status !== "running" && (
        <div>
          <Button size="sm" disabled={busy} onClick={start}>
            {ai.review ? "Review again" : "Request review"}
          </Button>
        </div>
      )}
    </>
  );
}
