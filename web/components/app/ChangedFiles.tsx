import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import type { ChangesetDiff, DiffStatus } from "@/lib/types";

const LETTER: Record<DiffStatus, [string, string]> = {
  ADDED: ["A", "var(--g)"],
  MODIFIED: ["M", "var(--y)"],
  DELETED: ["D", "var(--r)"],
  TYPE_CHANGED: ["T", "var(--mute)"],
};

/** Five squares, split by the share of added and deleted lines. */
function Blocks({ a, d }: { a: number; d: number }) {
  const t = a + d || 1;
  const ga = Math.round((a / t) * 5);
  const gd = Math.min(5 - ga, Math.round((d / t) * 5));
  return (
    <span className="dstat" aria-hidden="true">
      {Array.from({ length: 5 }, (_, k) => (
        <i key={k} className={k < ga ? "a" : k < ga + gd ? "d" : ""} />
      ))}
    </span>
  );
}

/** `changeset` is absent for a comparison of branches, which has no single one. */
export function ChangedFiles({ diff, href }: { diff: Omit<ChangesetDiff, "changeset"> & Partial<Pick<ChangesetDiff, "changeset">>; href: (i: number) => string }) {
  const { summary, files, changeset } = diff;
  // the diff reports a rename as delete + add; the changeset records it as a rename
  const renames = (changeset?.fileChanges ?? []).filter((f) => f.status === "R" && f.oldPath);
  return (
    <>
      <div className="sum" style={{ padding: "0 22px 16px" }}>
        <Badge variant="chip">
          {summary.filesCount} file{summary.filesCount === 1 ? "" : "s"}
        </Badge>
        <Badge variant="chip" className="g">+{summary.additions}</Badge>
        <Badge variant="chip" className="r">−{summary.deletions}</Badge>
        {renames.map((f) => (
          <Badge key={f.path} variant="chip" className="v">
            renamed {f.oldPath} → {f.path}
          </Badge>
        ))}
      </div>
      <div className="files">
        {files.map((f, i) => (
          <Link key={f.path} href={href(i)} scroll={false}>
            <span className="st" style={{ color: LETTER[f.status][1] }} title={f.status.toLowerCase().replace("_", " ")}>
              {LETTER[f.status][0]}
            </span>
            <span className="n">{f.path}</span>
            <span style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 12 }}>
              <span style={{ color: "var(--g)" }}>+{f.additions}</span>
              <span style={{ color: "var(--r)" }}>−{f.deletions}</span>
              <Blocks a={f.additions} d={f.deletions} />
            </span>
          </Link>
        ))}
        {files.length === 0 && <p className="note">No files changed.</p>}
      </div>
    </>
  );
}
