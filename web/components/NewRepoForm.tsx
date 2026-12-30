"use client";

import { useState } from "react";
import { request } from "@/lib/client";
import type { Repo } from "@/lib/types";

export function NewRepoForm({ owner }: { owner: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const repo = await request<Repo>("POST", "/repos", { name: String(f.get("name") ?? "").trim() });
      window.location.assign(`/${repo.owner}/${repo.name}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <div className="card">
      <div className="in">
        <form onSubmit={submit} className="form">
          <label>
            Owner
            <input value={owner} disabled />
          </label>
          <label>
            Repository name
            <input name="name" required pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,99}" maxLength={100} autoFocus placeholder="my-project" />
          </label>
          <small>Repositories are private: only members you add can see them.</small>
          {error && <p className="err" role="alert">{error}</p>}
          <div className="row">
            <button type="submit" disabled={busy} className="pill fill">
              {busy ? "Creating…" : "Create repository"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
