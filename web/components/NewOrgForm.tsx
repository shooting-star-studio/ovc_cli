"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useState } from "react";
import { request } from "@/lib/client";
import type { Org } from "@/lib/types";

/** Creates an organization with the caller as its owner, then opens it. */
export function NewOrgForm() {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const f = new FormData(e.currentTarget);
    try {
      const org = await request<Org>("POST", "/orgs", {
        name: String(f.get("name") ?? "").trim(),
        displayName: String(f.get("displayName") ?? "").trim(),
      });
      window.location.assign(`/orgs/${org.name}`);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} className="form" style={{ padding: 0 }}>
      <label>
        Organization name
        <Input name="name" required autoFocus pattern="[a-zA-Z0-9](?:[a-zA-Z0-9\-]{0,37}[a-zA-Z0-9])?" maxLength={39} placeholder="ovc" />
        <small>Lowercase letters, digits or &apos;-&apos;. It becomes the owner in repository paths, as in ovc/website, and cannot change.</small>
      </label>
      <label>
        Display name
        <Input name="displayName" maxLength={100} placeholder="Omie Version Control" />
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="row">
        <Button type="submit" disabled={busy} variant="fill">
          {busy ? "Creating…" : "Create organization"}
        </Button>
      </div>
    </form>
  );
}
