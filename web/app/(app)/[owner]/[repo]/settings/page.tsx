import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { DeleteRepo } from "@/components/DeleteRepo";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `Settings · ${owner}/${repo}` };
}

export default async function RepoSettingsPage({ params }: Props) {
  const { owner, repo: name } = await params;
  const repo = await api.repo(owner, name);
  if (repo.role !== "owner") notFound();
  return <DeleteRepo owner={repo.owner} repo={repo.name} />;
}
