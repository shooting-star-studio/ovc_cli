import { RepoSettingsNav } from "@/components/RepoSettingsNav";
import { api } from "@/lib/api";

export default async function RepoSettingsLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ owner: string; repo: string }>;
}) {
  const { owner, repo: name } = await params;
  const repo = await api.repo(owner, name);
  // only owners have more than the members list
  if (repo.role !== "owner") return children;
  return (
    <div className="settings">
      <RepoSettingsNav base={`/${repo.owner}/${repo.name}/settings`} />
      <div>{children}</div>
    </div>
  );
}
