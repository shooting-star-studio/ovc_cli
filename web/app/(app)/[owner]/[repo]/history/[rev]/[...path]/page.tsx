import type { Metadata } from "next";
import Link from "next/link";
import { Note } from "@/components/app/bits";
import { ChangesetList } from "@/components/app/ChangesetList";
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
  const log = await api.changesets(p.owner, p.repo, { branch: rev, limit: HISTORY, all: true });
  const hits = log.changesets.filter((c) => touches(c, path));
  const fileHref = [`${base}/tree/${encodeURIComponent(rev)}`, ...p.path].join("/");

  return (
    <>
      <p className="mute sm">
        History of{" "}
        <Link href={fileHref}>
          <code>{path}</code>
        </Link>{" "}
        on <code>{rev}</code>
      </p>
      {hits.length === 0 ? (
        <Note>No changeset in the last {HISTORY} on {rev} touched this path (changesets older than v2 record no file list).</Note>
      ) : (
        <ChangesetList base={base} changesets={hits} />
      )}
    </>
  );
}
