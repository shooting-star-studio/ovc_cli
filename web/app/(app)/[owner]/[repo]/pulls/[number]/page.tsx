import type { Metadata } from "next";
import Link from "next/link";
import { Av, Icon } from "@/components/app/bits";
import { ChangesetList } from "@/components/app/ChangesetList";
import { Comparison } from "@/components/app/Comparison";
import { Markdown } from "@/components/app/Markdown";
import { Checks, checksRunning } from "@/components/PullChecks";
import { PullDescription } from "@/components/PullDescription";
import { PullActions } from "@/components/PullForms";
import { AiReviewer, Assignees, AutoRefresh } from "@/components/PullSide";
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
  const [d, me] = await Promise.all([api.pull(owner, repo, number), api.me()]);
  const p = d.pull;
  const root = `/${owner}/${repo}`;
  const here = `${root}/pulls/${p.number}`;
  const tabs = [
    { key: undefined, label: "Conversation", count: d.comments.length },
    { key: "commits", label: "Commits", count: d.changesets.length },
    { key: "files", label: "Files changed", count: d.files.length },
  ];
  // commits and comments in the order they happened
  const timeline = [
    ...d.changesets.map((c) => ({ at: c.commitDate, commit: c, comment: null })),
    ...d.comments.map((c) => ({ at: c.createdAt, commit: null, comment: c })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const people = [...new Set([p.author, ...d.comments.map((c) => c.author), ...d.assignees, ...(p.mergedBy ? [p.mergedBy] : [])])];
  const failed = d.checks?.jobs.some((c) => c.conclusion === "failure");

  return (
    <div className="stack-y">
      <AutoRefresh active={p.state === "open" && (d.ai?.review?.status === "running" || checksRunning(d.checks))} />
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
        <div className="prgrid">
          <div className="stack-y">
            <div className="timeline">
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
                      opened <When iso={p.createdAt} />
                    </span>
                  </>
                }
              />
              {timeline.map(({ commit, comment }) =>
                commit ? (
                  <div className="event" key={commit.hash}>
                    <span className="node">
                      <Icon name="commit" />
                    </span>
                    <Av name={commit.author.name} size={22} />
                    <Link className="msg" href={`${root}/changeset/${commit.hash}`}>
                      {commit.message.split("\n")[0]}
                    </Link>
                    {commit.hash === d.headSha && d.checks?.jobs.some((c) => c.run !== null) && !checksRunning(d.checks) && (
                      <span style={{ color: failed ? "var(--r)" : "var(--g)" }} title={failed ? "Checks failed" : "Checks passed"}>
                        {failed ? "✕" : "✓"}
                      </span>
                    )}
                    <code>{commit.hash.slice(0, 7)}</code>
                  </div>
                ) : (
                  <Card key={comment.id}>
                    <CardContent className="prcomment">
                      <div className="who">
                        <Av name={comment.author} size={28} />
                        <b>{comment.author}</b>
                        {comment.bot && <span className="tag">bot</span>}
                        <span className="dim">
                          <When iso={comment.createdAt} />
                        </span>
                      </div>
                      <div className="readme">
                        <Markdown source={comment.body} />
                      </div>
                    </CardContent>
                  </Card>
                ),
              )}
              {p.state === "merged" && p.mergeCommit && (
                <div className="event">
                  <span className="node merged">
                    <Icon name="pull" />
                  </span>
                  <span className="msg">
                    <b>{p.mergedBy}</b> merged commit{" "}
                    <Link className="link" href={`${root}/changeset/${p.mergeCommit}`}>
                      {p.mergeCommit.slice(0, 7)}
                    </Link>{" "}
                    into <code>{p.base}</code> <When iso={p.mergedAt!} />
                  </span>
                </div>
              )}
            </div>
            {p.state === "merged" && (
              <div className="mergebox merged">
                <section>
                  <b>Pull request successfully merged and closed</b>
                  <small>
                    The <code>{p.head}</code> branch is part of <code>{p.base}</code> now.
                  </small>
                </section>
              </div>
            )}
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
              checks={d.checks && <Checks root={root} checks={d.checks} />}
              blocked={(d.checks?.blocked.length ?? 0) > 0}
            />
          </div>
          <aside className="prside">
            {d.ai && (
              <section>
                <h3>Reviewers</h3>
                <AiReviewer owner={owner} repo={repo} number={p.number} open={p.state === "open"} headSha={d.headSha} ai={d.ai} />
              </section>
            )}
            <section>
              <Assignees owner={owner} repo={repo} number={p.number} me={me.username} assignees={d.assignees} assignable={d.assignable} />
            </section>
            <section>
              <h3>
                {people.length} participant{people.length === 1 ? "" : "s"}
              </h3>
              <div className="faces">
                {people.map((name) => (
                  <span key={name} title={name}>
                    <Av name={name} size={28} />
                  </span>
                ))}
              </div>
            </section>
          </aside>
        </div>
      )}
    </div>
  );
}
