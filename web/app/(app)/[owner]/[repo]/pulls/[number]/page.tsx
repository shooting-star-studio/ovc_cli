import type { Metadata } from "next";
import Link from "next/link";
import { Av } from "@/components/app/bits";
import { ChangesetList } from "@/components/app/ChangesetList";
import { Comparison } from "@/components/app/Comparison";
import { Markdown } from "@/components/app/Markdown";
import { AiReviewBox } from "@/components/AiReview";
import { PullDescription } from "@/components/PullDescription";
import { PullActions } from "@/components/PullForms";
import { Card, CardContent } from "@/components/ui/card";
import { When } from "@/components/ui";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string; number: string }>; searchParams: Promise<{ tab?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo, number } = await params;
  return { title: `Pull request #${number} · ${owner}/${repo}` };
}

export default async function PullPage({ params, searchParams }: Props) {
  const { owner, repo, number } = await params;
  const tab = (await searchParams).tab;
  const d = await api.pull(owner, repo, number);
  const p = d.pull;
  const root = `/${owner}/${repo}`;
  const here = `${root}/pulls/${p.number}`;
  const tabs = [
    { key: undefined, label: "Conversation", count: d.comments.length },
    { key: "commits", label: "Commits", count: d.changesets.length },
    { key: "files", label: "Files changed", count: d.files.length },
  ];

  return (
    <div className="stack-y">
      <div>
        <h2 className="prtitle">
          {p.title} <span className="dim">#{p.number}</span>
        </h2>
        <div className="prmeta">
          <span className={`prstate ${p.state}`}>{p.state}</span>
          <span>
            <b>{p.author}</b> wants to merge <code>{p.head}</code> into <code>{p.base}</code>
          </span>
        </div>
      </div>
      <nav className="tabs" style={{ marginBottom: 0 }}>
        {tabs.map((t) => {
          const on = tab === t.key;
          return (
            <Link key={t.label} href={t.key ? `${here}?tab=${t.key}` : here} className={on ? "on" : undefined} aria-current={on ? "page" : undefined}>
              {t.label}
              <span className="ct">{t.count}</span>
            </Link>
          );
        })}
      </nav>

      {tab === "commits" ? (
        <ChangesetList base={root} changesets={d.changesets} />
      ) : tab === "files" ? (
        <Comparison files={d.files} summary={d.summary} />
      ) : (
        <div className="stack-y" style={{ maxWidth: 880 }}>
          <PullDescription
            owner={owner}
            repo={repo}
            number={p.number}
            title={p.title}
            body={p.body}
            canEdit={d.canClose}
            header={
              <>
                <Av name={p.author} size={28} />
                <b>{p.author}</b>
                <span className="dim">
                  <When iso={p.createdAt} />
                </span>
              </>
            }
          />
          {d.comments.map((c) => (
            <Card key={c.id}>
              <CardContent className="prcomment">
                <div className="who">
                  <Av name={c.author} size={28} />
                <b>{c.author}</b>
                {c.bot && <span className="prstate">bot</span>}
                <span className="dim">
                  <When iso={c.createdAt} />
                </span>
                </div>
                <div className="readme">
                  <Markdown source={c.body} />
                </div>
              </CardContent>
            </Card>
          ))}
          {p.state === "merged" && p.mergeCommit && (
            <p className="note">
              <b>{p.mergedBy}</b> merged this into <code>{p.base}</code> as{" "}
              <Link className="link" href={`${root}/changeset/${p.mergeCommit}`}>
                {p.mergeCommit.slice(0, 7)}
              </Link>{" "}
              <When iso={p.mergedAt!} />.
            </p>
          )}
          {d.ai && p.state === "open" && <AiReviewBox owner={owner} repo={repo} number={p.number} headSha={d.headSha} ai={d.ai} />}
          <PullActions
            owner={owner}
            repo={repo}
            number={p.number}
            state={p.state}
            base={p.base}
            head={p.head}
            headSha={d.headSha}
            mergeable={d.mergeable}
            conflicts={d.conflicts}
            canMerge={d.canMerge}
            canClose={d.canClose}
          />
        </div>
      )}
    </div>
  );
}
