import Link from "next/link";
import { colorOf, Icon, RoleTag, vars } from "@/components/app/bits";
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
  const repo = await api.repo(owner, name);
  const [list, members] = await Promise.all([api.changesets(owner, name, { branch: repo.defaultBranch, limit: 500 }), api.members(owner, name)]);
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
              <span className="own">{repo.owner} /</span>{" "}
              <Link href={base}>{repo.name}</Link>
            </span>
            <RoleTag role={repo.role} />
            <span className="tag">Private</span>
          </h1>
        </div>
        <div className="acts">
          <Link className="pill" href={`${base}/history`}>
            <Icon name="clock" />
            History
          </Link>
          {list.head && <CloneButton url={`${publicApiUrl()}/${repo.owner}/${repo.name}`} />}
        </div>
      </div>
      <RepoTabs base={base} changesets={list.more ? "500+" : String(list.changesets.length)} branches={list.branches.length} members={members.length} owner={repo.role === "owner"} />
      {children}
    </>
  );
}
