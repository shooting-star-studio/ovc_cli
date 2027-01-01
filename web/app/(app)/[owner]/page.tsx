import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { RepoList } from "@/components/app/RepoList";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: (await params).owner };
}

/** A user's repositories that the caller can see; an organization has its own page. */
export default async function OwnerPage({ params }: Props) {
  const owner = (await params).owner.toLowerCase();
  const [me, org, all] = await Promise.all([api.me(), api.org(owner), api.repos()]);
  if (org) redirect(`/orgs/${org.name}`);
  const repos = all.filter((r) => r.owner === owner);
  // someone else with nothing shared looks the same as no such user
  if (repos.length === 0 && owner !== me.username) notFound();
  const data = await Promise.all(
    repos.map(async (repo) => ({ repo, log: (await api.changesets(repo.owner, repo.name, { branch: repo.defaultBranch, limit: 1 })).changesets })),
  );
  return (
    <>
      <div className="hello rise">
        <div>
          <h1>
            {owner}
            <span className="grad">.</span>
          </h1>
        </div>
      </div>
      <div className="card">
        <div className="in">
          <RepoList data={data} me={owner} pins={[]} />
        </div>
      </div>
    </>
  );
}
