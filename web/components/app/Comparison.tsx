// The files one branch would change in another: a summary, the list, then each diff.
import { FileDiffView } from "@/components/DiffView";
import { Card, CardContent } from "@/components/ui/card";
import type { ChangesetDiff, FileDiff } from "@/lib/types";
import { ChangedFiles } from "./ChangedFiles";

export function Comparison({ files, summary }: { files: FileDiff[]; summary: ChangesetDiff["summary"] }) {
  return (
    <>
      <Card className="cs">
        <CardContent>
          <div style={{ paddingTop: 16 }}>
            <ChangedFiles diff={{ files, summary }} href={(i) => `#file-${i}`} />
          </div>
        </CardContent>
      </Card>
      {files.map((f, i) => (
        <Card key={f.path} id={`file-${i}`} className="filecard">
          <CardContent>
            <FileDiffView file={f} />
          </CardContent>
        </Card>
      ))}
    </>
  );
}
