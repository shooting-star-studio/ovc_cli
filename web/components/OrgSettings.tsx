"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { request } from "@/lib/client";
import type { BaseRole, Org } from "@/lib/types";

const BASE_ROLES: { value: BaseRole; label: string }[] = [
  { value: "none", label: "None: only repositories they are added to" },
  { value: "read", label: "Read: clone and pull every repository" },
  { value: "write", label: "Write: also push to every repository" },
];

/** Owner-only: display name, base role, and deleting an organization that has no repositories. */
export function OrgSettings({ org, repoCount }: { org: Org; repoCount: number }) {
  const router = useRouter();
  const path = `/orgs/${encodeURIComponent(org.name)}`;
  const [displayName, setDisplayName] = useState(org.displayName);
  const [baseRole, setBaseRole] = useState<BaseRole>(org.baseRole);
  const [typed, setTyped] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState<"save" | "delete" | null>(null);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy("save");
    setError("");
    setSaved(false);
    try {
      await request("PATCH", path, { displayName: displayName.trim(), baseRole });
      setSaved(true);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  async function remove(e: React.FormEvent) {
    e.preventDefault();
    if (typed !== org.name) return;
    setBusy("delete");
    setError("");
    try {
      await request("DELETE", path);
      window.location.assign("/dashboard");
    } catch (err) {
      setError((err as Error).message);
      setBusy(null);
    }
  }

  return (
    <div className="stack-y" style={{ maxWidth: 720 }}>
      {error && <p className="err" role="alert">{error}</p>}
      <form className="flat form" onSubmit={save}>
        <label>
          Display name
          <Input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={100} />
        </label>
        <label>
          Base role
          <Select value={baseRole} onValueChange={(v) => setBaseRole(v as BaseRole)}>
            <SelectTrigger className="sel" aria-label="Base role" />
            <SelectContent>
              {BASE_ROLES.map((r) => (
                <SelectItem key={r.value} value={r.value}>
                  {r.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <small>What every member gets on all of the organization&apos;s repositories. A role given on a repository can add to it; owners always own everything.</small>
        </label>
        <div className="row">
          <Button type="submit" variant="fill" disabled={busy !== null}>
            {busy === "save" ? "Saving…" : "Save"}
          </Button>
          {saved && <small>Saved.</small>}
        </div>
      </form>

      <form className="flat form danger-zone" onSubmit={remove}>
        <div>
          <h3 style={{ color: "var(--r)" }}>Delete this organization</h3>
          <small>
            {repoCount > 0
              ? `It still owns ${repoCount} repositor${repoCount === 1 ? "y" : "ies"}. Delete them first.`
              : "Removes the organization and its member list. The name becomes free again."}
          </small>
        </div>
        {repoCount === 0 && (
          <>
            <label>
              <span>
                Type <b>{org.name}</b> to confirm.
              </span>
              <Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" aria-label="Organization name to confirm" />
            </label>
            <div className="row">
              <Button type="submit" variant="danger" disabled={busy !== null || typed !== org.name}>
                {busy === "delete" ? "Deleting…" : "Delete organization"}
              </Button>
            </div>
          </>
        )}
      </form>
    </div>
  );
}
