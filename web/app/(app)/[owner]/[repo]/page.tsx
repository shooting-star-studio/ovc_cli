import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { FilesView } from "@/components/app/FilesView";
import { api } from "@/lib/api";

type Props = {
  params: Promise<{ owner: string; repo: string }>;
  searchParams: Promise<{ branch?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `${owner}/${repo}` };
}

export default async function RepoPage({ params, searchParams }: Props) {
  const { owner, repo: name } = await params;
  const { branch } = await searchParams;
  // the history used to live here; keep old ?branch= links working
  if (branch) redirect(`/${owner}/${name}/history?branch=${encodeURIComponent(branch)}`);
  const repo = await api.repo(owner, name);
  return <FilesView repo={repo} rev={repo.defaultBranch} segments={[]} />;
}
