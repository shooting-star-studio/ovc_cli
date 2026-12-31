"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { repoApiPath, request } from "@/lib/client";
import type { AiSettingsReply } from "@/lib/types";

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
  return { error, busy, run };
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
