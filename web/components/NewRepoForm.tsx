"use client";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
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
    <form onSubmit={submit}>
      <ol className="steps">
        <li>
          <span className="n">1</span>
          <div>
            <b>Name it</b>
            <small>Private: only members you add can see it.</small>
            <div className="name">
              <span className="dim">{owner} /</span>
              <Input className="field" name="name" aria-label="Repository name" required pattern="[A-Za-z0-9][A-Za-z0-9._\-]{0,99}" maxLength={100} autoFocus placeholder="my-project" />
            </div>
          </div>
        </li>
        <li>
          <span className="n">2</span>
          <div>
            <b>Push a first changeset</b>
            <small>The new repository page shows the commands to copy.</small>
          </div>
        </li>
        <li>
          <span className="n">3</span>
          <div>
            <b>Clone it anywhere</b>
            <small>Once it has a changeset, you and your members can clone it.</small>
          </div>
        </li>
      </ol>
      {error && <p className="err" role="alert">{error}</p>}
      <Button type="submit" disabled={busy} variant="fill">
        {busy ? "Creating…" : "Create repository"}
      </Button>
    </form>
  );
}
