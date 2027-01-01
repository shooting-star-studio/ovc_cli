// The Files screen: a directory or one file at a branch or changeset, the README and repository facts.
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import Link from "next/link";
import { BranchPicker } from "@/components/BranchPicker";
import { formatBytes, When } from "@/components/ui";
import { api, lastChanges } from "@/lib/api";
import { publicApiUrl } from "@/lib/config";
import { highlight } from "@/lib/highlight";
import type { Changeset, Repo } from "@/lib/types";
import { Av, Icon, Note, RoleTag } from "./bits";
import { CopyButton } from "./buttons";
import { CodeLine } from "./CodeLine";
import { EmptyRepoSetup } from "./EmptyRepoSetup";
import { Markdown } from "./Markdown";

/** Changesets read to fill the "last commit" column; files changed only further back show none. */
const HISTORY = 500;

export async function FilesView({ repo, rev, segments }: { repo: Repo; rev: string; segments: string[] }) {
  const { owner, name } = repo;
  const path = segments.join("/");
  const base = `/${owner}/${name}`;
  // `rev` is a branch when the API has history for it; otherwise it should be a changeset hash.
  const log = await api.changesets(owner, name, { branch: rev, limit: HISTORY, all: true });
  const isBranch = log.changesets.length > 0;
  if (!isBranch && !/^[0-9a-f]{4,64}$/i.test(rev)) {
    return rev === repo.defaultBranch && repo.role !== "read" && !path ? (
      <EmptyRepoSetup apiUrl={publicApiUrl()} owner={owner} name={name} />
    ) : (
      <Note>Nothing has been pushed to {rev} yet.</Note>
    );
  }
  const changeset = isBranch ? log.head! : rev;
  const [node, members] = await Promise.all([api.tree(owner, name, rev, path), api.members(owner, name)]);
  // at a changeset hash there is no branch log to read from, so the commit column stays empty
  const last = isBranch && node.type === "tree" ? lastChanges(log.changesets, path, node.entries.map((e) => e.name)) : new Map<string, Changeset>();
  const treeBase = `${base}/tree/${encodeURIComponent(rev)}`;
  const href = (parts: string[]) => [treeBase, ...parts.map(encodeURIComponent)].join("/");
  const head = log.changesets.find((c) => c.hash === log.head);
  const readme = node.type === "tree" && !path ? node.entries.find((e) => e.type === "blob" && /^readme\.md$/i.test(e.name)) : undefined;
  const readmeView = readme ? await api.tree(owner, name, rev, readme.name) : null;
  const readmeText = readmeView?.type === "blob" ? readmeView.blob.text : null;
  const count = log.more ? `${HISTORY}+` : String(log.changesets.length);
  const clone = `ovc clone ${publicApiUrl()}/${owner}/${name}`;

  const source = node.type === "blob" && !node.blob.binary ? (node.blob.text?.replace(/\n$/, "") ?? null) : null;
  const tokens = source === null ? null : await highlight(source, path);

  const listing = (
    <div>
      <div className="tools">
        {isBranch ? (
          <BranchPicker branches={log.branches} current={rev} base={base} mode="tree" />
        ) : (
          <Link className="br" href={`${base}/changeset/${changeset}`}>
            at {changeset.slice(0, 8)}
          </Link>
        )}
        <span className="path">
          <Link href={treeBase}>{path ? name : <b>{name}</b>}</Link>
          {segments.map((s, i) => (
            <span key={i}>
              {" / "}
              {i === segments.length - 1 ? <b>{s}</b> : <Link href={href(segments.slice(0, i + 1))}>{s}</Link>}
            </span>
          ))}
        </span>
        <span className="sp" />
        {isBranch && path && (
          <Button asChild size="sm">
            <Link href={[`${base}/history/${encodeURIComponent(rev)}`, ...segments.map(encodeURIComponent)].join("/")}>
              <Icon name="clock" />
              History
            </Link>
          </Button>
        )}
      </div>

      <Card className={node.type === "tree" ? undefined : "filecard"}>
        <CardContent>
          {node.type === "tree" ? (
            <>
              {head && (
                <div className="fhead">
                  <Av name={head.author.name} size={26} />
                  <b>{head.author.name}</b>
                  <span>{head.message.split("\n")[0]}</span>
                  <span className="end">
                    <Link href={`${base}/changeset/${head.hash}`}>
                      <code style={{ color: "var(--y)", fontSize: 12 }}>{head.hash.slice(0, 7)}</code>
                    </Link>{" "}
                    · <When iso={head.commitDate} />
                  </span>
                  {isBranch && (
                    <Button asChild size="sm">
                    <Link href={`${base}/history?branch=${encodeURIComponent(rev)}`}>
                      <Icon name="clock" />
                      {count} commit{count === "1" ? "" : "s"}
                    </Link>
                    </Button>
                  )}
                </div>
              )}
              <div className="ftable">
                {segments.length > 0 && (
                  <Link href={href(segments.slice(0, -1))} className="d">
                    <Icon name="folder" />
                    <span className="nm">..</span>
                  </Link>
                )}
                {node.entries.map((e) => {
                  const c = last.get(e.name);
                  return (
                    <Link key={e.name} href={href([...segments, e.name])} className={e.type === "tree" ? "d" : "f"}>
                      <Icon name={e.type === "tree" ? "folder" : "file"} />
                      <span className="nm">{e.name}</span>
                      <span className="msg">{c?.message.split("\n")[0]}</span>
                      <span className="when">{c && <When iso={c.commitDate} />}</span>
                    </Link>
                  );
                })}
                {node.entries.length === 0 && <p className="note">This directory is empty.</p>}
              </div>
            </>
          ) : (
            <>
              <div className="fhead">
                <Icon name="file" />
                <b>{segments[segments.length - 1]}</b>
                <span className="end">
                  {node.blob.text !== null && `${node.blob.text.split("\n").length - (node.blob.text.endsWith("\n") ? 1 : 0)} lines · `}
                  {formatBytes(node.blob.size)} · <code>{node.blob.hash.slice(0, 12)}</code>
                </span>
              </div>
              {node.blob.binary || node.blob.text === null ? (
                <p className="note">{node.blob.binary ? "Binary file not shown." : "File too large to show here; clone the repository to read it."}</p>
              ) : (
                <div className="blob">
                  {source?.split("\n").map((line, i) => (
                    <div key={i}>
                      <span>{i + 1}</span>
                      <CodeLine tokens={tokens?.[i]} text={line} />
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {readmeText !== null && (
        <Card className="readme">
          <CardContent>
            <div className="fhead">
              <Icon name="file" />
              <b>{readme!.name}</b>
            </div>
            <div className="bd">
              <Markdown source={readmeText} />
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );

  // one file gets the full width; the facts sit beside directory listings
  if (node.type !== "tree") return listing;
  return (
    <div className="rgrid">
      {listing}
      <aside className="box" aria-label="Repository details">
        <div className="kv">
          <div>
            <span>Default branch</span>
            <b>{repo.defaultBranch}</b>
          </div>
          <div>
            <span>Commits</span>
            <b>{count}</b>
          </div>
          <div>
            <span>{path ? "Folder size" : "Size"}</span>
            <b>{formatBytes(node.size)}</b>
          </div>
        </div>
        <hr className="sep" />
        <h3>Members</h3>
        <div className="people">
          {members.map((m) => (
            <div key={m.username}>
              <Av name={m.username} size={28} />
              {m.username}
              <RoleTag role={m.role} />
            </div>
          ))}
        </div>
        <hr className="sep" />
        <h3>Clone</h3>
        <div className="cmd">
          <code title={clone}>
            <span>❯</span> {clone}
          </code>
          <CopyButton value={clone} />
        </div>
      </aside>
    </div>
  );
}
