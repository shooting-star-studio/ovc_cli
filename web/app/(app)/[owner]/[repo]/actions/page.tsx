import type { Metadata } from "next";
import { ActionsView } from "@/components/ActionsView";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ run?: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `Actions · ${owner}/${repo}` };
}

export default async function ActionsPage({ params, searchParams }: Props) {
  const { owner, repo: name } = await params;
  const repo = await api.repo(owner, name);
  const run = Number((await searchParams).run) || null;
  return <ActionsView run={run} base={`/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}/api/actions`} role={repo.role} />;
}
