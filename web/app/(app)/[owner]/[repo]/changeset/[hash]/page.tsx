import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Metadata } from "next";
import Link from "next/link";
import { Av } from "@/components/app/bits";
import { DiffSummary } from "@/components/app/DiffSummary";
import { FileDiffView } from "@/components/DiffView";
import { fmtDate } from "@/components/ui";
import { api } from "@/lib/api";
import { shownDiffs } from "@/lib/diff-budget";

type Props = { params: Promise<{ owner: string; repo: string; hash: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo, hash } = await params;
  return { title: `${hash.slice(0, 8)} · ${owner}/${repo}` };
}

export default async function ChangesetPage({ params }: Props) {
  const { owner, repo, hash } = await params;
  const diff = await api.diff(owner, repo, hash);
  const c = diff.changeset;
  const base = `/${owner}/${repo}`;
  const shown = shownDiffs(diff.files);
  const hidden = diff.summary.filesCount - shown.length;
  const [title, ...body] = c.message.split("\n");
  const sameCommitter = c.committer.email === c.author.email && c.committer.name === c.author.name && c.commitDate === c.authorDate;

  return (
    <div className="stack-y">
      <Card className="cs">
        <CardContent>
          <div className="cshead">
            <span className="num">changeset {c.hash}</span>
            <h2>{title}</h2>
            {body.join("\n").trim() && <p className="mute sm" style={{ margin: 0, whiteSpace: "pre-wrap" }}>{body.join("\n").trim()}</p>}
            <div className="meta">
              <Av name={c.author.name} size={24} />
              <b style={{ color: "light-dark(#000000,#fff)" }}>{c.author.name}</b>
              {c.author.email && <span>&lt;{c.author.email}&gt;</span>}
              <span>{fmtDate(c.authorDate)}</span>
            </div>
            <div className="meta">
              {!sameCommitter && (
                <span>
                  committed by {c.committer.name} · {fmtDate(c.commitDate)}
                </span>
              )}
              <span>
                {c.parents.length === 0 ? "Initial changeset" : "Parents "}
                {c.parents.map((p) => (
                  <Link key={p} href={`${base}/changeset/${p}`} style={{ marginRight: 8 }}>
                    <code>{p.slice(0, 8)}</code>
                  </Link>
                ))}
              </span>
              <span>
                Tree <code>{c.treeHash.slice(0, 12)}</code>
              </span>
            </div>
            <div>
              <Button asChild size="sm">
              <Link href={`${base}/tree/${c.hash}`}>
                Browse files at this changeset
              </Link>
              </Button>
            </div>
          </div>
          <DiffSummary diff={diff} />
        </CardContent>
      </Card>
      {diff.files.length === 0 && <p className="note">No files changed in this changeset.</p>}
      {shown.map((f) => (
        <Card key={f.path} className="filecard">
          <CardContent>
            <FileDiffView file={f} />
          </CardContent>
        </Card>
      ))}
      {hidden > 0 && (
        <p className="note">
          {hidden} more changed file{hidden === 1 ? "" : "s"} not shown.{" "}
          <Link href={`${base}/tree/${c.hash}`}>Browse files at this changeset</Link> to read them.
        </p>
      )}
    </div>
  );
}
