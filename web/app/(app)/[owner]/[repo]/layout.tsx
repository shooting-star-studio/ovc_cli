import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { colorOf, Icon, vars } from "@/components/app/bits";
import { CloneButton } from "@/components/app/buttons";
import { RepoTabs } from "@/components/RepoTabs";
import { api } from "@/lib/api";
import { publicApiUrl } from "@/lib/config";

export default async function RepoLayout({
  children,
  params,
}: {
  children: React.ReactNode;
  params: Promise<{ owner: string; repo: string }>;
}) {
  const { owner, repo: name } = await params;
  const [repo, orgs] = await Promise.all([api.repo(owner, name), api.orgs()]);
  const org = orgs.find((o) => o.name === repo.owner);
  const list = await api.changesets(owner, name, { branch: repo.defaultBranch, limit: 500 });
  const base = `/${repo.owner}/${repo.name}`;
  return (
    <>
      <div className="rhead rise" style={vars({ "--c": colorOf(`${repo.owner}/${repo.name}`) })}>
        <span className="big">
          <Icon name="repo" />
        </span>
        <div>
          <h1>
            <span>
              {org ? (
                <Link className="own" href={`/orgs/${org.name}`}>
                  {repo.owner} /
                </Link>
              ) : (
                <span className="own">{repo.owner} /</span>
              )}{" "}
              <Link href={base}>{repo.name}</Link>
            </span>
            <Badge>Private</Badge>
          </h1>
        </div>
        <div className="acts">
          <Button asChild>
          <Link href={`${base}/history`}>
            <Icon name="clock" />
            History
          </Link>
          </Button>
          {list.head && <CloneButton url={`${publicApiUrl()}/${repo.owner}/${repo.name}`} />}
        </div>
      </div>
      <RepoTabs base={base} changesets={list.more ? "500+" : String(list.changesets.length)} branches={list.branches.length} />
      {children}
    </>
  );
}
