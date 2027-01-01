import type { Metadata } from "next";
import { AiSettings } from "@/components/AiReview";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `ovc-ai · ${owner}/${repo}` };
}

export default async function AiSettingsPage({ params }: Props) {
  const { owner, repo } = await params;
  return <AiSettings owner={owner} repo={repo} settings={await api.aiSettings(owner, repo)} />;
}
