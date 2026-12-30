import { Card, CardContent } from "@/components/ui/card";
import type { Metadata } from "next";
import Link from "next/link";
import { Icon, Note } from "@/components/app/bits";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `Branches · ${owner}/${repo}` };
}

export default async function BranchesPage({ params }: Props) {
  const { owner, repo: name } = await params;
  const repo = await api.repo(owner, name);
  const list = await api.changesets(owner, name, { branch: repo.defaultBranch, limit: 1 });
  if (!list.head) return <Note>Nothing has been pushed yet.</Note>;
  return (
    <Card>
      <CardContent className="ftable">
        {list.branches.map((b) => (
          <Link key={b} href={`/${repo.owner}/${repo.name}/history?branch=${encodeURIComponent(b)}`}>
            <Icon name="branch" />
            <span className="nm">{b}</span>
            <span className="msg">{b === repo.defaultBranch ? "default" : ""}</span>
            <span className="when">{list.heads[b]?.slice(0, 7)}</span>
          </Link>
        ))}
      </CardContent>
    </Card>
  );
}
