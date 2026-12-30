import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { Metadata } from "next";
import Link from "next/link";
import { Note } from "@/components/app/bits";
import { HistoryGraph } from "@/components/app/HistoryGraph";
import { BranchPicker } from "@/components/BranchPicker";
import { api } from "@/lib/api";
import { graph } from "@/lib/graph";

type Props = {
  params: Promise<{ owner: string; repo: string }>;
  searchParams: Promise<{ branch?: string; limit?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `History · ${owner}/${repo}` };
}

const PAGE = 30;
/** shortcut: merged lines are drawn from the logs of at most this many other branches; a deleted branch leaves no line until the API can list a merge's second parent. */
const BRANCHES = 10;

export default async function HistoryPage({ params, searchParams }: Props) {
  const { owner, repo: name } = await params;
  const q = await searchParams;
  const repo = await api.repo(owner, name);
  const branch = q.branch || repo.defaultBranch;
  // The API pages by limit only, so "Show more" asks again for a longer list.
  const limit = Math.min(Math.max(Number(q.limit) || PAGE, PAGE), 5000);
  const list = await api.changesets(owner, name, { branch, limit });
  const base = `/${repo.owner}/${repo.name}`;
  const others = list.changesets.some((c) => c.parents.length > 1)
    ? (
        await Promise.all(
          Object.keys(list.heads)
            .filter((b) => b !== branch)
            .slice(0, BRANCHES)
            .map((b) => api.changesets(owner, name, { branch: b, limit })),
        )
      ).flatMap((l) => l.changesets)
    : [];
  const g = graph(list.changesets, others);
  const tips = new Map(Object.entries(list.heads).filter(([b]) => b !== branch).map(([b, hash]) => [hash, b]));
  const url = (more: number) => `${base}/history?${new URLSearchParams({ branch, limit: String(more) })}`;

  return (
    <>
      <div className="tools">
        <BranchPicker branches={list.branches} current={branch} base={base} mode="history" />
      </div>
      {g.rows.length === 0 ? (
        <Note>Nothing has been pushed to {branch} yet.</Note>
      ) : (
        <>
          <Card>
            <CardContent>
              <HistoryGraph graph={g} href={(hash) => `${base}/changeset/${hash}`} tips={tips} />
            </CardContent>
          </Card>
          {list.more && (
            <p style={{ textAlign: "center" }}>
              <Button asChild size="sm">
                <Link href={url(limit + PAGE)} scroll={false}>
                  Show more
                </Link>
              </Button>
            </p>
          )}
        </>
      )}
    </>
  );
}
