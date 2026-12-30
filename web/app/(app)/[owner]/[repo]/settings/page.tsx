import type { Metadata } from "next";
import { DeleteRepo } from "@/components/DeleteRepo";
import { MembersManager } from "@/components/MembersManager";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `Settings · ${owner}/${repo}` };
}

export default async function RepoSettingsPage({ params }: Props) {
  const { owner, repo: name } = await params;
  const [me, repo, members] = await Promise.all([api.me(), api.repo(owner, name), api.members(owner, name)]);
  return (
    <div className="stack-y">
      <MembersManager owner={repo.owner} repo={repo.name} members={members} me={me.username} canManage={repo.role === "owner"} />
      {repo.role === "owner" && <DeleteRepo owner={repo.owner} repo={repo.name} />}
    </div>
  );
}
