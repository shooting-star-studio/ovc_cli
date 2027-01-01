import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/app/bits";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { When } from "@/components/ui";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ state?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `Pull requests · ${owner}/${repo}` };
}

export default async function PullsPage({ params, searchParams }: Props) {
  const { owner, repo } = await params;
  const state = (await searchParams).state === "closed" ? "closed" : "open";
  const { pulls, counts } = await api.pulls(owner, repo, state);
  const base = `/${owner}/${repo}/pulls`;
  return (
    <div className="stack-y">
      <div className="tools" style={{ marginBottom: 0 }}>
        <Button asChild size="sm" variant={state === "open" ? "fill" : undefined}>
          <Link href={base}>Open ({counts.open})</Link>
        </Button>
        <Button asChild size="sm" variant={state === "closed" ? "fill" : undefined}>
          <Link href={`${base}?state=closed`}>Closed ({counts.closed})</Link>
        </Button>
        <Button asChild size="sm" variant="fill">
          <Link href={`${base}/new`} style={{ marginLeft: "auto" }}>
            <Icon name="plus" />
            New pull request
          </Link>
        </Button>
      </div>
      <Card>
        <CardContent>
          {pulls.length === 0 && <p className="note">No {state} pull requests.</p>}
          <div className="rrows">
            {pulls.map((p) => (
              <div key={p.number} className="rrow prrow">
                <span className={`prdot ${p.state}`}>
                  <Icon name="pull" />
                </span>
                <Link href={`${base}/${p.number}`}>
                  <b>{p.title}</b>
                  <small>
                    #{p.number} · {p.author} wants to merge {p.head} into {p.base} · <When iso={p.createdAt} />
                  </small>
                </Link>
                <span className={`prstate ${p.state}`}>{p.state}</span>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
