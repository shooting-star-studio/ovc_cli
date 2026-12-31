"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { repoApiPath, request } from "@/lib/client";
import { parseEnv } from "@/lib/env";
import type { Secret, Variable } from "@/lib/types";
import { Icon } from "./app/bits";
import { When } from "./ui";

type Kind = "secrets" | "variables";
type Draft = { name: string; value: string };

const EMPTY: Draft = { name: "", value: "" };

/** A repository's secrets and variables, as on GitHub. Secret values go in and never come back. */
export function SecretsManager({ owner, repo, secrets, variables }: { owner: string; repo: string; secrets: Secret[]; variables: Variable[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("secrets");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  /** the entry open in the update dialog */
  const [editing, setEditing] = useState<Draft | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const one = kind === "secrets" ? "secret" : "variable";
  const entries: (Secret & { value?: string })[] = kind === "secrets" ? secrets : variables;
  const path = (name: string) => `${repoApiPath(owner, repo)}/${kind}/${encodeURIComponent(name)}`;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      // also after a failure: a pasted list may have been saved in part
      router.refresh();
      setBusy(null);
    }
  }

  /**
   * Pasting `KEY=value` lines into the form adds them all. In the value field this needs an empty
   * name and at least two clean lines, so that a value containing '=' still pastes as usual.
   */
  function paste(e: React.ClipboardEvent, field: "name" | "value") {
    const text = e.clipboardData.getData("text");
    if (!text.includes("=")) return;
    if (field === "value") {
      const found = parseEnv(text);
      if (draft.name.trim() || found.bad.length || found.entries.length < 2) return;
    }
    e.preventDefault();
    if (busy !== null) return;
    setError("");
    setNotice("");

    const { entries: pasted, bad } = parseEnv(text);
    if (bad.length) return setError(`Nothing added. Not KEY=value: line ${bad.join(", ")}.`);
    const reserved = pasted.filter((x) => /^GITHUB_/i.test(x.name) || x.name.length > 100);
    if (reserved.length) return setError(`Nothing added. Name not allowed: ${reserved.map((x) => x.name).join(", ")}.`);
    const filled = pasted.filter((x) => x.value);
    const empty = pasted.filter((x) => !x.value).map((x) => x.name);
    const skipped = empty.length ? ` Skipped, no value: ${empty.join(", ")}.` : "";
    if (!filled.length) return setError(`Nothing added.${skipped}`);

    const existing = new Set(entries.map((x) => x.name.toUpperCase()));
    const replaced = filled.filter((x) => existing.has(x.name.toUpperCase())).map((x) => x.name);
    if (replaced.length && !confirm(`Replace ${replaced.join(", ")}?`)) return;

    run("save", async () => {
      let done = 0;
      try {
        for (const x of filled) {
          await request("PUT", path(x.name), { value: x.value });
          done++;
        }
      } catch (err) {
        throw new Error(`Saved ${done} of ${filled.length}. ${filled[done]!.name}: ${(err as Error).message}`);
      }
      setDraft(EMPTY);
      setNotice(`Saved ${done} ${done === 1 ? one : kind}.${skipped}`);
    });
  }

  function add(e: React.FormEvent) {
    e.preventDefault();
    const name = draft.name.trim();
    // PUT replaces; don't overwrite an entry the user thinks they are adding
    if (entries.some((x) => x.name.toUpperCase() === name.toUpperCase())) return setError(`${name} already exists. Use Update on it instead.`);
    run("save", async () => {
      await request("PUT", path(name), { value: draft.value });
      setDraft(EMPTY);
    });
  }

  function update(e: React.FormEvent) {
    e.preventDefault();
    if (!editing) return;
    run("update", async () => {
      await request("PUT", path(editing.name), { value: editing.value });
      setEditing(null);
    });
  }

  return (
    <div className="stack-y" style={{ maxWidth: 880 }}>
      <ToggleGroup
        className="opts"
        aria-label="Kind"
        value={kind}
        onValueChange={(v) => {
          setKind(v as Kind);
          setDraft(EMPTY);
          setError("");
          setNotice("");
        }}
      >
        <ToggleGroupItem value="secrets">Secrets ({secrets.length})</ToggleGroupItem>
        <ToggleGroupItem value="variables">Variables ({variables.length})</ToggleGroupItem>
      </ToggleGroup>
      <p className="mute" style={{ margin: 0, maxWidth: "62ch" }}>
        {kind === "secrets"
          ? "For passwords, tokens and keys. A secret is stored encrypted and cannot be read back, only replaced or deleted."
          : "For settings that are not sensitive. Anyone who owns the repository can read them."}
      </p>
      {error && !editing && <p className="err" role="alert">{error}</p>}
      {notice && <p className="note" role="status">{notice}</p>}

      <form className="flat form" onSubmit={add}>
        <label>
          Name
          <Input
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            onPaste={(e) => paste(e, "name")}
            required
            maxLength={100}
            pattern="[A-Za-z_][A-Za-z0-9_]*"
            autoComplete="off"
            placeholder={kind === "secrets" ? "API_TOKEN" : "DEPLOY_REGION"}
          />
          <small>Letters, digits or &apos;_&apos;, not starting with a digit or GITHUB_. Paste <code>KEY=value</code> lines to add them all at once.</small>
        </label>
        <ValueField
          key={kind}
          secret={kind === "secrets"}
          value={draft.value}
          onChange={(value) => setDraft({ ...draft, value })}
          onPaste={(e) => paste(e, "value")}
        />
        <div className="row">
          <Button type="submit" variant="fill" disabled={busy !== null}>
            {busy === "save" ? "Saving…" : `Add ${one}`}
          </Button>
        </div>
      </form>

      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="newdlg">
          {editing && (
            <form className="form" style={{ padding: 0 }} onSubmit={update}>
              <DialogTitle asChild>
                <h2 style={{ overflowWrap: "anywhere" }}>Update {editing.name}</h2>
              </DialogTitle>
              <ValueField
                secret={kind === "secrets"}
                label={kind === "secrets" ? "New value" : "Value"}
                value={editing.value}
                onChange={(value) => setEditing({ ...editing, value })}
              />
              {kind === "secrets" && <small>The current value cannot be shown. Saving replaces it.</small>}
              {error && <p className="err" role="alert">{error}</p>}
              <div className="row">
                <Button type="submit" variant="fill" disabled={busy !== null}>
                  {busy === "update" ? "Saving…" : `Update ${one}`}
                </Button>
                <DialogClose asChild>
                  <Button type="button">Cancel</Button>
                </DialogClose>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <div className="flat">
        <div className="tlist">
          {entries.length === 0 && <p className="note">No {kind} yet.</p>}
          {entries.map((x) => (
            <div key={x.name} className="tok">
              <span className="ic">
                <Icon name="key" />
              </span>
              <div style={{ overflowWrap: "anywhere" }}>
                <b>{x.name}</b>
                <small>
                  <code style={{ whiteSpace: "pre-wrap" }}>{x.value ?? "••••••••"}</code>
                </small>
                <small>
                  Updated <When iso={x.updatedAt} />
                </small>
              </div>
              <button
                type="button"
                className="more"
                disabled={busy !== null}
                onClick={() => {
                  setEditing({ name: x.name, value: x.value ?? "" });
                  setError("");
                }}
              >
                Update
              </button>
              <button
                type="button"
                className="rev"
                disabled={busy !== null}
                onClick={() => {
                  if (!confirm(`Delete the ${one} ${x.name}?`)) return;
                  run(`del:${x.name}`, async () => {
                    await request("DELETE", path(x.name));
                  });
                }}
              >
                {busy === `del:${x.name}` ? "Deleting…" : "Delete"}
              </button>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The value textarea. A secret is masked while typed, unless "Show" is on. */
function ValueField({
  secret,
  label = "Value",
  value,
  onChange,
  onPaste,
}: {
  secret: boolean;
  label?: string;
  value: string;
  onChange: (value: string) => void;
  onPaste?: (e: React.ClipboardEvent) => void;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div style={{ display: "grid", gap: 8 }}>
      <label>
        {label}
        <textarea
          className={secret && !shown ? "masked" : undefined}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={onPaste}
          required
          rows={4}
          spellCheck={false}
          autoComplete="off"
        />
      </label>
      {secret && (
        <button type="button" className="more" style={{ justifySelf: "start" }} onClick={() => setShown(!shown)}>
          {shown ? "Hide value" : "Show value"}
        </button>
      )}
    </div>
  );
}
