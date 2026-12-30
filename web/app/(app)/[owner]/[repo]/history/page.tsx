import type { Metadata } from "next";
import Link from "next/link";
import { Av, Note } from "@/components/app/bits";
import { ChangedFiles } from "@/components/app/ChangedFiles";
import { HistoryGraph } from "@/components/app/HistoryGraph";
import { BranchPicker } from "@/components/BranchPicker";
import { FileDiffView } from "@/components/DiffView";
import { When } from "@/components/ui";
import { api } from "@/lib/api";
import { graph } from "@/lib/graph";

type Props = {
  params: Promise<{ owner: string; repo: string }>;
  searchParams: Promise<{ branch?: string; limit?: string; c?: string; f?: string }>;
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo } = await params;
  return { title: `History · ${owner}/${repo}` };
}

const PAGE = 30;
/** shortcut: merged lines are drawn from the logs of at most this many other branches; a deleted branch leaves no line until the API can list a merge's second parent. */
const BRANCHES = 10;

export default async function HistoryPage({ params, searchParams }: Props) {
  const { owner, repo: name } = await params;
  const q = await searchParams;
  const repo = await api.repo(owner, name);
  const branch = q.branch || repo.defaultBranch;
  // The API pages by limit only, so "Show more" asks again for a longer list.
  const limit = Math.min(Math.max(Number(q.limit) || PAGE, PAGE), 5000);
  const list = await api.changesets(owner, name, { branch, limit });
  const base = `/${repo.owner}/${repo.name}`;
  const others = list.changesets.some((c) => c.parents.length > 1)
    ? (
        await Promise.all(
          Object.keys(list.heads)
            .filter((b) => b !== branch)
            .slice(0, BRANCHES)
            .map((b) => api.changesets(owner, name, { branch: b, limit })),
        )
      ).flatMap((l) => l.changesets)
    : [];
  const g = graph(list.changesets, others);
  const tips = new Map(Object.entries(list.heads).filter(([b]) => b !== branch).map(([b, hash]) => [hash, b]));
  const selected = g.rows.find((r) => r.c.hash === q.c)?.c.hash ?? g.rows[0]?.c.hash;
  const diff = selected ? await api.diff(owner, name, selected) : null;
  const file = Math.min(Math.max(Number(q.f) || 0, 0), Math.max((diff?.files.length ?? 1) - 1, 0));
  const url = (extra: Record<string, string | number>) =>
    `${base}/history?${new URLSearchParams({ branch, limit: String(limit), ...Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, String(v)])) })}`;

  return (
    <>
      <div className="tools">
        <BranchPicker branches={list.branches} current={branch} base={base} mode="history" />
        <span className="mute sm">{list.changesets.length > 0 && "Pick a changeset to see what changed."}</span>
      </div>
      {!diff ? (
        <Note>Nothing has been pushed to {branch} yet.</Note>
      ) : (
        <div className="hgrid">
          <div>
            <div className="card">
              <div className="in">
                <HistoryGraph graph={g} selected={selected!} href={(c) => url({ c })} tips={tips} />
              </div>
            </div>
            {list.more && (
              <p style={{ textAlign: "center" }}>
                <Link className="pill sm" href={url({ limit: limit + PAGE, c: selected! })} scroll={false}>
                  Show more
                </Link>
              </p>
            )}
          </div>
          <div className="card cs">
            <div className="in">
              <div className="cshead">
                <span className="num">changeset {diff.changeset.hash.slice(0, 7)}</span>
                <h2>{diff.changeset.message.split("\n")[0]}</h2>
                <div className="meta">
                  <Av name={diff.changeset.author.name} size={24} />
                  <b style={{ color: "light-dark(#000000,#fff)" }}>{diff.changeset.author.name}</b>
                  <When iso={diff.changeset.commitDate} />
                  <Link className="chip v" href={`${base}/changeset/${selected}`}>
                    Full changeset
                  </Link>
                </div>
              </div>
              <ChangedFiles diff={diff} current={file} href={(f) => url({ c: selected!, f })} />
              {diff.files[file] && <FileDiffView file={diff.files[file]} />}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
