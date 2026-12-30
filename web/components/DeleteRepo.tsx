"use client";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useState } from "react";
import { repoApiPath, request } from "@/lib/client";

/** Owner-only: deletes the repository after the full name is typed back. */
export function DeleteRepo({ owner, repo }: { owner: string; repo: string }) {
  const fullName = `${owner}/${repo}`;
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (typed !== fullName) return;
    setBusy(true);
    setError("");
    try {
      await request("DELETE", repoApiPath(owner, repo));
      window.location.assign("/dashboard");
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="flat form danger-zone" style={{ maxWidth: 880 }}>
      <div className="fields">
        <div>
          <h3 style={{ color: "var(--r)" }}>Delete this repository</h3>
          <small>Removes all changesets, files and members. This can't be undone.</small>
        </div>
        {!open && (
          <div className="row">
            <Button onClick={() => setOpen(true)} variant="danger">
              Delete repository
            </Button>
          </div>
        )}
        {open && (
          <form onSubmit={submit} className="stack-y">
            <label>
              <span>
                Type <b>{fullName}</b> to confirm.
              </span>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoFocus autoComplete="off" aria-label="Repository name to confirm" />
            </label>
            {error && <p className="err" role="alert">{error}</p>}
            <div className="row">
              <Button type="submit" disabled={busy || typed !== fullName} variant="danger">
                {busy ? "Deleting…" : "I understand, delete this repository"}
              </Button>
              <Button
               
                disabled={busy}
                onClick={() => {
                  setOpen(false);
                  setTyped("");
                  setError("");
                }}
               
              >
                Cancel
              </Button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
