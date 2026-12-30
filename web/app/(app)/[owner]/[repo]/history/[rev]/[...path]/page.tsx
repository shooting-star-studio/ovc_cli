import type { Metadata } from "next";
import Link from "next/link";
import { Avatar, Card, Empty, Hash, When } from "@/components/ui";
import { api, touches } from "@/lib/api";

type Props = { params: Promise<{ owner: string; repo: string; rev: string; path: string[] }> };

/** shortcut: only the newest HISTORY changesets of the branch are searched; page it if repos grow past that. */
const HISTORY = 1000;

const dec = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { owner, repo, path } = await params;
  return { title: `History of ${path.map(dec).join("/")} · ${owner}/${repo}` };
}

export default async function FileHistoryPage({ params }: Props) {
  const p = await params;
  const rev = dec(p.rev);
  const path = p.path.map(dec).join("/");
  const base = `/${p.owner}/${p.repo}`;
  const log = await api.changesets(p.owner, p.repo, { branch: rev, limit: HISTORY });
  const hits = log.changesets.filter((c) => touches(c, path));
  const fileHref = [`${base}/tree/${encodeURIComponent(rev)}`, ...p.path].join("/");

  return (
    <div className="space-y-4">
      <h2 className="text-sm text-slate-400">
        History of{" "}
        <Link href={fileHref} className="font-mono text-sky-400 hover:underline">
          {path}
        </Link>{" "}
        on <span className="font-mono text-slate-200">{rev}</span>
      </h2>
      {hits.length === 0 ? (
        <Empty>No changeset in the last {HISTORY} on {rev} touched this path (changesets older than v2 record no file list).</Empty>
      ) : (
        <Card className="p-0">
          <ol className="divide-y divide-slate-800">
            {hits.map((c) => (
              <li key={c.hash}>
                <Link href={`${base}/changeset/${c.hash}`} className="flex items-start gap-3 px-5 py-4 hover:bg-slate-800/40 transition">
                  <Avatar name={c.author.name} />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-slate-100 truncate">{c.message.split("\n")[0]}</p>
                    <p className="text-xs text-slate-400 mt-1">
                      <span className="text-slate-300">{c.author.name}</span> committed <When iso={c.commitDate} />
                    </p>
                  </div>
                  <Hash value={c.hash} />
                </Link>
              </li>
            ))}
          </ol>
        </Card>
      )}
    </div>
  );
}
