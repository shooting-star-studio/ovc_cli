"use client";

import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { request } from "@/lib/client";
import type { AccessToken, CreateTokenRequest, CreateTokenReply, Perm, Repo } from "@/lib/types";
import { CopyField } from "./CopyField";
import { Icon, vars } from "./app/bits";
import { ago } from "./ui";

const EXPIRY: { label: string; value: CreateTokenRequest["expiresInDays"] }[] = [
  { label: "7d", value: 7 },
  { label: "30d", value: 30 },
  { label: "90d", value: 90 },
  { label: "Never", value: null },
];

type Choice = Perm | "none";

export function TokensManager({
  tokens,
  repos,
  apiUrl,
  now,
}: {
  tokens: AccessToken[];
  repos: Repo[];
  apiUrl: string;
  now: number;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [expiry, setExpiry] = useState<CreateTokenRequest["expiresInDays"]>(30);
  const [allRepos, setAllRepos] = useState(true);
  const [allPerm, setAllPerm] = useState<Perm>("read");
  const [chosen, setChosen] = useState<Record<string, Choice>>({});
  const [created, setCreated] = useState<CreateTokenReply | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [revoking, setRevoking] = useState<string | null>(null);

  const scopes = allRepos
    ? [{ repo: "*", perm: allPerm }]
    : Object.entries(chosen)
        .filter(([, p]) => p !== "none")
        .map(([repo, perm]) => ({ repo, perm: perm as Perm }));

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    if (!scopes.length) return setError("Choose at least one repository.");
    setBusy(true);
    try {
      const res = await request<CreateTokenReply>("POST", "/tokens", {
        name: name.trim(),
        expiresInDays: expiry,
        scopes,
      } satisfies CreateTokenRequest);
      setCreated(res);
      setName("");
      setChosen({});
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  async function revoke(t: AccessToken) {
    if (!confirm(`Revoke "${t.name}"? Anything using it will stop working at once.`)) return;
    setRevoking(t.id);
    try {
      await request("DELETE", `/tokens/${encodeURIComponent(t.id)}`);
      if (created?.id === t.id) setCreated(null);
      router.refresh();
    } catch (err) {
      alert((err as Error).message);
    } finally {
      setRevoking(null);
    }
  }

  return (
    <div className="stack-y" style={{ maxWidth: 880 }}>
      <p className="mute" style={{ margin: 0, maxWidth: "62ch" }}>
        The ovc CLI signs in with a token instead of your password. Make one per computer, so you can revoke a single one.
      </p>
      <div className="flat">
        <div>
          <form onSubmit={create}>
            <div className="newtok">
              <label className="grow">
                New token
                <Input value={name} onChange={(e) => setName(e.target.value)} required maxLength={64} placeholder="e.g. macbook" />
              </label>
              <ToggleGroup className="opts" aria-label="Expires" value={String(expiry)} onValueChange={(v) => setExpiry(EXPIRY.find((o) => String(o.value) === v)!.value)}>
                {EXPIRY.map((o) => (
                  <ToggleGroupItem key={o.label} value={String(o.value)}>
                    {o.label}
                  </ToggleGroupItem>
                ))}
              </ToggleGroup>
              <Button type="submit" disabled={busy} variant="fill">
                <Icon name="key" />
                {busy ? "Creating…" : "Create access token"}
              </Button>
              {expiry === null && <small style={{ width: "100%", color: "var(--y)" }}>A token without expiry stays valid until you revoke it.</small>}
            </div>

            <div className="form" style={{ borderBottom: "1px solid var(--line)" }}>
              <div className="row sm">
                <RadioGroup className="row" aria-label="Repositories" value={allRepos ? "all" : "some"} onValueChange={(v) => setAllRepos(v === "all")}>
                  <label style={{ display: "flex", alignItems: "center" }}>
                    <RadioGroupItem value="all" />
                    All my repositories
                  </label>
                  <label style={{ display: "flex", alignItems: "center" }}>
                    <RadioGroupItem value="some" />
                    Only selected repositories
                  </label>
                </RadioGroup>
                {allRepos && <PermSelect value={allPerm} onChange={(v) => setAllPerm(v as Perm)} allowNone={false} />}
              </div>
              {!allRepos && (
                <div style={{ maxHeight: 260, overflowY: "auto", display: "grid", gap: 8 }}>
                  {repos.length === 0 && <small>You have no repositories yet.</small>}
                  {repos.map((r) => {
                    const full = `${r.owner}/${r.name}`;
                    return (
                      <div key={r.id} className="row sm" style={{ justifyContent: "space-between" }}>
                        <code>{full}</code>
                        <PermSelect value={chosen[full] ?? "none"} onChange={(v) => setChosen((c) => ({ ...c, [full]: v }))} allowNone label={`Access to ${full}`} />
                      </div>
                    );
                  })}
                </div>
              )}
              <small>A token never grants more than your own role on a repository. If you lose access to a repository, the token loses it too.</small>
              {error && (
                <p className="err" role="alert">
                  {error}
                </p>
              )}
            </div>
          </form>

          {created && (
            <div className="reveal">
              <b>✓ Token “{created.name}” created. Copy it now: it is shown only once.</b>
              <CopyField value={created.token} highlight />
              <small>Then sign in with the CLI and paste it:</small>
              <CopyField value={`ovc login ${apiUrl}`} />
              <button type="button" onClick={() => setCreated(null)} className="more">
                I have saved it, hide
              </button>
            </div>
          )}

          <div className="tlist">
            {tokens.length === 0 && <p className="note">No access tokens yet. Create one to use the ovc CLI.</p>}
            {tokens.map((t) => {
              const end = t.expiresAt === null ? null : Date.parse(t.expiresAt);
              const days = end === null ? null : Math.ceil((end - now) / 86_400_000);
              const left = end === null ? 100 : Math.max(0, Math.min(100, ((end - now) / (end - Date.parse(t.createdAt))) * 100));
              return (
                <div key={t.id} className="tok">
                  <span className="ic">
                    <Icon name="term" />
                  </span>
                  <div>
                    <b>{t.name}</b>
                    <small>
                      <code>{t.hint}…</code> · {t.lastUsedAt ? `used ${ago(t.lastUsedAt)}` : "never used"}
                    </small>
                    <small>{t.scopes.map((s) => `${s.repo === "*" ? "all repositories" : s.repo} (${s.perm})`).join(", ")}</small>
                  </div>
                  <div className="exp" style={vars({ "--w": `${left}%`, "--c": days === null ? "var(--v)" : days <= 7 ? "var(--y)" : "var(--g)" })}>
                    {days === null ? "never expires" : days <= 0 ? "expired" : `expires in ${days} day${days === 1 ? "" : "s"}`}
                    <i />
                  </div>
                  <button type="button" onClick={() => revoke(t)} disabled={revoking === t.id} className="rev">
                    {revoking === t.id ? "Revoking…" : "Revoke"}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}

function PermSelect({
  value,
  onChange,
  allowNone,
  label = "Permission",
}: {
  value: Choice;
  onChange: (v: Choice) => void;
  allowNone: boolean;
  label?: string;
}) {
  return (
    <Select value={value} onValueChange={(v) => onChange(v as Choice)}>
      <SelectTrigger className="sel" aria-label={label} />
      <SelectContent>
        {allowNone && <SelectItem value="none">No access</SelectItem>}
        <SelectItem value="read">Read</SelectItem>
        <SelectItem value="write">Read &amp; write</SelectItem>
      </SelectContent>
    </Select>
  );
}
