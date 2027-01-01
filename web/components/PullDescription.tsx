"use client";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { repoApiPath, request } from "@/lib/client";
import { Markdown } from "./app/Markdown";
import { MarkdownField } from "./MarkdownField";

/** A pull request's opening comment. `header` is the author line; with `canEdit`, title and text can be changed. */
export function PullDescription({
  owner,
  repo,
  number,
  title,
  body,
  canEdit,
  header,
}: {
  owner: string;
  repo: string;
  number: number;
  title: string;
  body: string;
  canEdit: boolean;
  header: ReactNode;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<{ title: string; body: string } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await request("PATCH", `${repoApiPath(owner, repo)}/pulls/${number}`, draft);
      setDraft(null);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardContent className="prcomment">
        <div className="who">
          {header}
          {canEdit && !draft && (
            <button type="button" className="more" style={{ marginLeft: "auto" }} onClick={() => setDraft({ title, body })}>
              Edit
            </button>
          )}
        </div>
        {draft ? (
          <form className="form" style={{ padding: 0 }} onSubmit={save}>
            <label>
              Title
              <Input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} required maxLength={200} />
            </label>
            <MarkdownField label="Description" value={draft.body} onChange={(v) => setDraft({ ...draft, body: v })} />
            {error && <p className="err" role="alert">{error}</p>}
            <div className="row">
              <Button type="submit" variant="fill" disabled={busy}>
                {busy ? "Saving…" : "Save"}
              </Button>
              <Button disabled={busy} onClick={() => setDraft(null)}>
                Cancel
              </Button>
            </div>
          </form>
        ) : (
          <div className="readme">{body ? <Markdown source={body} /> : <p className="dim">No description.</p>}</div>
        )}
      </CardContent>
    </Card>
  );
}
