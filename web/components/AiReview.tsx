"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { repoApiPath, request } from "@/lib/client";
import type { AiSettingsReply, PullAi } from "@/lib/types";

/** Runs a change, shows its error, and reloads the page's data. */
function useAction() {
  const router = useRouter();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function run(fn: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      router.refresh();
      setBusy(false);
    }
  }
  return { error, busy, run, router };
}

export function AiSettings({ owner, repo, settings }: { owner: string; repo: string; settings: AiSettingsReply }) {
  const { error, busy, run } = useAction();
  const { enabled, configured, model, provider, canManage } = settings;
  return (
    <div className="flat form">
      <b>ovc-ai code review</b>
      <p className="dim sm">
        ovc-ai reviews each new pull request and comments on it. It can read this repository&apos;s files and sends the changes to the
        model below. It never merges or changes code.
      </p>
      {configured ? (
        <p className="sm">
          Model: <code>{model}</code> ({provider} format)
        </p>
      ) : (
        <p className="err">
          The server has no model configured. Set <code>OVC_AI_MODEL</code> with <code>OVC_AI_API_KEY</code> or <code>OVC_AI_BASE_URL</code>, then
          restart it.
        </p>
      )}
      <p className="sm">
        Reviews are <b>{enabled ? "on" : "off"}</b> for this repository.
      </p>
      {error && <p className="err" role="alert">{error}</p>}
      {canManage ? (
        <div className="row">
          <Button
            variant={enabled ? "danger" : "fill"}
            disabled={busy}
            onClick={() => run(() => request("PUT", `${repoApiPath(owner, repo)}/ovc-ai`, { enabled: !enabled }))}
          >
            {enabled ? "Turn off" : "Turn on"}
          </Button>
        </div>
      ) : (
        <small>Only an owner can change this.</small>
      )}
    </div>
  );
}

/** ovc-ai's box on an open pull request: what it is doing, and a button to have it review. */
export function AiReviewBox({ owner, repo, number, headSha, ai }: { owner: string; repo: string; number: number; headSha: string | null; ai: PullAi }) {
  const { error, busy, run, router } = useAction();
  const running = ai.review?.status === "running";

  // the review arrives as a comment: reload until it is finished
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => router.refresh(), 4000);
    return () => clearInterval(timer);
  }, [running, router]);

  if (!ai.enabled || !ai.configured) return null;
  const outdated = ai.review?.status === "done" && ai.review.headSha !== headSha;
  return (
    <div className="flat form">
      <p className="sm" role="status">
        {running
          ? "ovc-ai is reviewing this pull request…"
          : ai.review?.status === "error"
            ? "ovc-ai could not finish its review."
            : outdated
              ? "New commits since ovc-ai's last review."
              : ai.review
                ? "ovc-ai has reviewed the latest commit."
                : "ovc-ai has not reviewed this pull request."}
      </p>
      {ai.review?.status === "error" && <small>{ai.review.error}</small>}
      {error && <p className="err" role="alert">{error}</p>}
      {ai.canRun && !running && (
        <div className="row">
          <Button variant="fill" disabled={busy} onClick={() => run(() => request("POST", `${repoApiPath(owner, repo)}/pulls/${number}/review`))}>
            {ai.review ? "Review again" : "Review with ovc-ai"}
          </Button>
        </div>
      )}
    </div>
  );
}
