import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Metadata } from "next";
import Link from "next/link";
import { Av } from "@/components/app/bits";
import { ChangedFiles } from "@/components/app/ChangedFiles";
import { FileDiffView } from "@/components/DiffView";
import { fmtDate } from "@/components/ui";
import { api } from "@/lib/api";

type Props = {
  params: Promise<{ owner: string; repo: string; hash: string }>;
  /** `file`: the one changed file to show, in full, above the list. */
  searchParams: Promise<{ file?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo, hash } = await params;
  return { title: `${hash.slice(0, 8)} · ${owner}/${repo}` };
}

export default async function ChangesetPage({ params, searchParams }: Props) {
  const { owner, repo, hash } = await params;
  const { file } = await searchParams;
  // The list always comes from the whole diff; an opened file is fetched on its own, so it is
  // shown in full instead of being cut by the whole changeset's line budget.
  const [diff, opened] = await Promise.all([
    api.diff(owner, repo, hash),
    file ? api.diff(owner, repo, hash, file) : null,
  ]);
  const c = diff.changeset;
  const base = `/${owner}/${repo}`;
  const fileHref = (path: string) => `${base}/changeset/${c.hash}?file=${encodeURIComponent(path)}`;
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
          {!opened && <ChangedFiles diff={diff} href={fileHref} />}
        </CardContent>
      </Card>
    {opened && (
      <>
        {/* the opened file first, so it shows without scrolling past a long list */}
        <p className="sm" style={{ margin: 0 }}>
          <Link href={`${base}/changeset/${c.hash}`}>← All files in this changeset</Link>
        </p>
        {opened.files.length === 0 && <p className="note">{file} did not change in this changeset.</p>}
        {opened.files.map((f) => (
          <Card key={f.path} className="filecard">
            <CardContent>
              <FileDiffView file={f} />
            </CardContent>
          </Card>
        ))}
        <Card className="cs">
          <CardContent style={{ paddingTop: 16 }}>
            <ChangedFiles diff={diff} href={fileHref} current={file} />
          </CardContent>
        </Card>
      </>
    )}
    {!opened &&
      diff.files.map((f) => (
        <Card key={f.path} className="filecard">
          <CardContent>
            <FileDiffView file={f} />
          </CardContent>
        </Card>
      ))}
    </div>
  );
}
