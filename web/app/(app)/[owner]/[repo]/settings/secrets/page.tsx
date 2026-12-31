import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SecretsManager } from "@/components/SecretsManager";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `Secrets and variables · ${owner}/${repo}` };
}

export default async function SecretsPage({ params }: Props) {
  const { owner, repo: name } = await params;
  const repo = await api.repo(owner, name);
  if (repo.role !== "owner") notFound();
  const [secrets, variables] = await Promise.all([api.secrets(owner, name), api.variables(owner, name)]);
  return <SecretsManager owner={repo.owner} repo={repo.name} secrets={secrets} variables={variables} />;
}
