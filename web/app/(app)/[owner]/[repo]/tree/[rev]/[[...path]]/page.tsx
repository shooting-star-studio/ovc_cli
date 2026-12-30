import type { Metadata } from "next";
import { FilesView } from "@/components/app/FilesView";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string; rev: string; path?: string[] }> };

const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo, path } = await params;
  return { title: `${path?.length ? path.map(dec).join("/") + " · " : ""}${owner}/${repo}` };
}

export default async function TreePage({ params }: Props) {
  const p = await params;
  const repo = await api.repo(p.owner, p.repo);
  return <FilesView repo={repo} rev={dec(p.rev)} segments={(p.path ?? []).map(dec)} />;
}
