"use client";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { repoApiPath, request } from "@/lib/client";
import type { PullConflict, PullState } from "@/lib/types";
import { MarkdownField } from "./MarkdownField";

/** "base ← compare": choosing either one reloads the comparison. */
export function BranchCompare({ root, branches, base, head }: { root: string; branches: string[]; base: string; head: string | null }) {
  const router = useRouter();
  const go = (b: string, h: string | null) => router.push(`${root}/pulls/new?${new URLSearchParams({ base: b, ...(h ? { head: h } : {}) })}`);
  const pick = (label: string, value: string, onChange: (v: string) => void) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="br" aria-label={label} />
      <SelectContent>
        {branches.map((b) => (
          <SelectItem key={b} value={b}>
            {b}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  return (
    <div className="tools" style={{ marginBottom: 0 }}>
      <span className="dim">base</span>
      {pick("Base branch", base, (b) => go(b, head))}
      <span className="dim">← compare</span>
      {pick("Compare branch", head ?? "", (h) => go(base, h))}
    </div>
  );
}

export function NewPullForm({ root, owner, repo, base, head, title: suggested }: { root: string; owner: string; repo: string; base: string; head: string; title: string }) {
  const router = useRouter();
  const [title, setTitle] = useState(suggested);
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const made = await request<{ number: number }>("POST", `${repoApiPath(owner, repo)}/pulls`, { title, body, base, head });
      router.push(`${root}/pulls/${made.number}`);
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  return (
    <form className="flat form" style={{ maxWidth: 880 }} onSubmit={submit}>
      <label>
        Title
        <Input value={title} onChange={(e) => setTitle(e.target.value)} required maxLength={200} />
      </label>
      <MarkdownField label="Description" value={body} onChange={setBody} rows={5} />
      {error && <p className="err" role="alert">{error}</p>}
      <div className="row">
        <Button type="submit" variant="fill" disabled={busy}>
          {busy ? "Creating…" : "Create pull request"}
        </Button>
      </div>
    </form>
  );
}

/** The merge box and the comment box under a pull request's conversation. */
export function PullActions({
  owner,
  repo,
  number,
  state,
  base,
  head,
  headSha,
  mergeable,
  conflicts,
  canMerge,
  canClose,
  checks,
  blocked,
}: {
  owner: string;
  repo: string;
  number: number;
  state: PullState;
  base: string;
  head: string;
  headSha: string | null;
  mergeable: "clean" | "conflicts" | "empty" | "missing-branch" | null;
  conflicts: PullConflict[];
  canMerge: boolean;
  canClose: boolean;
  /** the CI jobs, shown at the top of the merge box */
  checks?: React.ReactNode;
  /** a related CI job is not green yet: the server refuses the merge */
  blocked?: boolean;
}) {
  const router = useRouter();
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const path = `${repoApiPath(owner, repo)}/pulls/${number}`;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await fn();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      // also after a failure: the branches may have moved
      router.refresh();
      setBusy(null);
    }
  }

  return (
    <>
      {error && <p className="err" role="alert">{error}</p>}
      {state !== "open" && checks && <div className="mergebox">{checks}</div>}
      {state === "open" && (
        <div className={`mergebox ${mergeable === "conflicts" ? "bad" : mergeable === "clean" && !blocked ? "ok" : ""}`}>
          {checks}
          <section>
            {mergeable === "clean" && (
              <>
                <b style={{ color: "var(--g)" }}>✓ This branch has no conflicts with {base}.</b>
                <small>Merging can be performed automatically.</small>
              </>
            )}
            {mergeable === "conflicts" && (
              <>
                <b style={{ color: "var(--r)" }}>This branch has conflicts that must be resolved.</b>
                <small>{conflicts.map((c) => `${c.path} (${c.kind})`).join(", ")}</small>
                <small>
                  On your computer: <code>ovc checkout {base}</code>, <code>ovc pull</code>, <code>ovc checkout {head}</code>, <code>ovc merge {base}</code>, fix the files, <code>ovc commit</code>, then <code>ovc push</code>.
                </small>
              </>
            )}
            {mergeable === "empty" && <b>{base} already has every changeset of {head}. There is nothing to merge.</b>}
            {mergeable === "missing-branch" && <b>One of the branches no longer exists.</b>}
          </section>
          {mergeable === "clean" && (
            <section>
              {canMerge ? (
                <div className="row">
                  <Button
                    variant="fill"
                    disabled={busy !== null || blocked}
                    onClick={() => {
                      if (confirm(`Merge ${head} into ${base}?`)) run("merge", () => request("POST", `${path}/merge`, { head: headSha }));
                    }}
                  >
                    {busy === "merge" ? "Merging…" : "Merge pull request"}
                  </Button>
                  {blocked && <small>Merging is blocked until every check is successful.</small>}
                </div>
              ) : (
                <small>Only people with write access can merge.</small>
              )}
            </section>
          )}
        </div>
      )}

      <form
        className="flat form"
        onSubmit={(e) => {
          e.preventDefault();
          run("comment", async () => {
            await request("POST", `${path}/comments`, { body: comment });
            setComment("");
          });
        }}
      >
        <label>
          Add a comment
          <textarea value={comment} onChange={(e) => setComment(e.target.value)} required rows={4} />
        </label>
        <div className="row">
          <Button type="submit" variant="fill" disabled={busy !== null || !comment.trim()}>
            {busy === "comment" ? "Commenting…" : "Comment"}
          </Button>
          {canClose && state !== "merged" && (
            <Button
              type="button"
              variant={state === "open" ? "danger" : undefined}
              disabled={busy !== null}
              onClick={() => run("state", () => request("PATCH", path, { state: state === "open" ? "closed" : "open" }))}
            >
              {state === "open" ? "Close pull request" : "Reopen pull request"}
            </Button>
          )}
        </div>
      </form>
    </>
  );
}
