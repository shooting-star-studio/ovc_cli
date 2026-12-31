"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { repoApiPath, request } from "@/lib/client";
import type { Secret, Variable } from "@/lib/types";
import { Icon } from "./app/bits";
import { When } from "./ui";

type Kind = "secrets" | "variables";
/** `update`: the name is fixed and the entry exists. */
type Draft = { name: string; value: string; update: boolean };

const EMPTY: Draft = { name: "", value: "", update: false };

/** A repository's secrets and variables, as on GitHub. Secret values go in and never come back. */
export function SecretsManager({ owner, repo, secrets, variables }: { owner: string; repo: string; secrets: Secret[]; variables: Variable[] }) {
  const router = useRouter();
  const [kind, setKind] = useState<Kind>("secrets");
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const one = kind === "secrets" ? "secret" : "variable";
  const entries: (Secret & { value?: string })[] = kind === "secrets" ? secrets : variables;
  const path = (name: string) => `${repoApiPath(owner, repo)}/${kind}/${encodeURIComponent(name)}`;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  function save(e: React.FormEvent) {
    e.preventDefault();
    const name = draft.name.trim().toUpperCase();
    // PUT replaces; don't overwrite an entry the user thinks they are adding
    if (!draft.update && entries.some((x) => x.name === name)) return setError(`${name} already exists. Use Update on it instead.`);
    run("save", async () => {
      await request("PUT", path(name), { value: draft.value });
      setDraft(EMPTY);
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
      {error && <p className="err" role="alert">{error}</p>}

      <form className="flat form" onSubmit={save}>
        <label>
          Name
          <Input
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
            readOnly={draft.update}
            required
            maxLength={100}
            pattern="[A-Za-z_][A-Za-z0-9_]*"
            autoComplete="off"
            placeholder={kind === "secrets" ? "API_TOKEN" : "DEPLOY_REGION"}
            style={{ textTransform: "uppercase" }}
          />
          <small>Letters, digits or &apos;_&apos;, not starting with a digit or GITHUB_.</small>
        </label>
        <label>
          Value
          <textarea
            value={draft.value}
            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
            required
            rows={4}
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <div className="row">
          <Button type="submit" variant="fill" disabled={busy !== null}>
            {busy === "save" ? "Saving…" : draft.update ? `Update ${one}` : `Add ${one}`}
          </Button>
          {draft.update && (
            <Button type="button" onClick={() => setDraft(EMPTY)}>
              Cancel
            </Button>
          )}
        </div>
      </form>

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
                {x.value !== undefined && (
                  <small>
                    <code style={{ whiteSpace: "pre-wrap" }}>{x.value}</code>
                  </small>
                )}
                <small>
                  Updated <When iso={x.updatedAt} />
                </small>
              </div>
              <button
                type="button"
                className="more"
                disabled={busy !== null}
                onClick={() => {
                  setDraft({ name: x.name, value: x.value ?? "", update: true });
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
                    if (draft.name === x.name) setDraft(EMPTY);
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
