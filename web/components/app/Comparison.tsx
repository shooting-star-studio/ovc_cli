// The files one branch would change in another: a summary, the list, then each diff.
import { FileDiffView } from "@/components/DiffView";
import { Card, CardContent } from "@/components/ui/card";
import { shownDiffs } from "@/lib/diff-budget";
import type { ChangesetDiff, FileDiff } from "@/lib/types";
import { ChangedFiles } from "./ChangedFiles";

export function Comparison({ files, summary }: { files: FileDiff[]; summary: ChangesetDiff["summary"] }) {
  const shown = shownDiffs(files);
  const hidden = summary.filesCount - shown.length;
  return (
    <>
      <Card className="cs">
        <CardContent>
          <div style={{ paddingTop: 16 }}>
            <ChangedFiles diff={{ files, summary }} href={(i) => `#file-${i}`} />
          </div>
        </CardContent>
      </Card>
      {shown.map((f, i) => (
        <Card key={f.path} id={`file-${i}`} className="filecard">
          <CardContent>
            <FileDiffView file={f} />
          </CardContent>
        </Card>
      ))}
      {hidden > 0 && (
        <p className="note">
          {hidden} more changed file{hidden === 1 ? "" : "s"} not shown.
        </p>
      )}
    </>
  );
}
