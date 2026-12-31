import { Badge } from "@/components/ui/badge";
import type { ChangesetDiff } from "@/lib/types";

/** The changeset's file and line counts, and its renames, as chips. */
export function DiffSummary({ diff }: { diff: ChangesetDiff }) {
  const { summary, changeset } = diff;
  // the diff reports a rename as delete + add; the changeset records it as a rename
  const renames = (changeset.fileChanges ?? []).filter((f) => f.status === "R" && f.oldPath);
  return (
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
  );
}
