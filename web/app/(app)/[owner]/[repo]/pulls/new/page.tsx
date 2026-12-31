import type { Metadata } from "next";
import { Note } from "@/components/app/bits";
import { ChangesetList } from "@/components/app/ChangesetList";
import { Comparison } from "@/components/app/Comparison";
import { BranchCompare, NewPullForm } from "@/components/PullForms";
import { api } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string }>; searchParams: Promise<{ base?: string; head?: string }> };

export const metadata: Metadata = { title: "New pull request" };

export default async function NewPullPage({ params, searchParams }: Props) {
  const { owner, repo: name } = await params;
  const q = await searchParams;
  const repo = await api.repo(owner, name);
  const list = await api.changesets(owner, name, { branch: repo.defaultBranch, limit: 1 });
  if (!list.head) return <Note>Nothing has been pushed yet.</Note>;

  const root = `/${repo.owner}/${repo.name}`;
  const has = (b?: string) => b !== undefined && list.branches.includes(b);
  const base = has(q.base) ? q.base! : repo.defaultBranch;
  const head = has(q.head) ? q.head! : null;
  const compared = head && head !== base ? await api.compare(owner, name, base, head) : null;

  return (
    <div className="stack-y">
      <BranchCompare root={root} branches={list.branches} base={base} head={head} />
      {!compared ? (
        <Note>
          {list.branches.length < 2
            ? "There is only one branch. Push another one with ovc to open a pull request."
            : "Choose a different branch to compare."}
        </Note>
      ) : compared.ahead === 0 ? (
        <Note>
          There is nothing to compare: {base} already has everything in {head}.
        </Note>
      ) : (
        <>
          {compared.conflicts.length > 0 && (
            <p className="err">Cannot merge automatically ({compared.conflicts.map((c) => c.path).join(", ")}). You can still open the pull request.</p>
          )}
          <NewPullForm root={root} owner={repo.owner} repo={repo.name} base={base} head={head!} title={compared.changesets.length === 1 ? compared.changesets[0]!.message.split("\n")[0]! : head!} />
          <ChangesetList base={root} changesets={compared.changesets} />
          <Comparison files={compared.files} summary={compared.summary} />
        </>
      )}
    </div>
  );
}
