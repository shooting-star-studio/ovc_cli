import type { Metadata } from "next";
import { RepoList } from "@/components/app/RepoList";
import { api } from "@/lib/api";

type Props = { params: Promise<{ org: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await params).org };
}

/** The organization's repositories that the caller can see. */
export default async function OrgPage({ params }: Props) {
  const { org } = await params;
  const repos = (await api.repos()).filter((r) => r.owner === org.toLowerCase());
  const data = await Promise.all(
    repos.map(async (repo) => ({ repo, log: (await api.changesets(repo.owner, repo.name, { branch: repo.defaultBranch, limit: 1 })).changesets })),
  );
  if (data.length === 0) return <p className="note">No repositories you can see here yet.</p>;
  return (
    <div className="card">
      <div className="in">
        <RepoList data={data} me={org} pins={[]} />
      </div>
    </div>
  );
}
