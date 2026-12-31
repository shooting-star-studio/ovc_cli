"use client";

import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useState } from "react";
import { request } from "@/lib/client";
import type { Repo } from "@/lib/types";

/** `owner` is the caller's username; `owners` adds the organizations they can create repositories in. */
export function NewRepoForm({ owner, owners = [], initialOwner = owner }: { owner: string; owners?: string[]; initialOwner?: string }) {
  const [to, setTo] = useState(initialOwner);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const repo = await request<Repo>("POST", "/repos", { name: String(f.get("name") ?? "").trim(), owner: to });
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
            <small>
              {to === owner ? "Private: only members you add can see it." : `Private: ${to}'s owners and members (by its base role) can see it, plus anyone you add.`}
            </small>
            <div className="name">
              {owners.length === 0 ? (
                <span className="dim">{owner} /</span>
              ) : (
                <>
                  <Select value={to} onValueChange={setTo}>
                    <SelectTrigger className="sel" aria-label="Owner" />
                    <SelectContent>
                      {[owner, ...owners].map((o) => (
                        <SelectItem key={o} value={o}>
                          {o}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <span className="dim">/</span>
                </>
              )}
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
