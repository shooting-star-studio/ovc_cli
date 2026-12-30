// One file's diff, in the mockup's two-number-column layout.
import { highlight } from "@/lib/highlight";
import type { FileDiff } from "@/lib/types";
import { Icon } from "./app/bits";
import { CodeLine } from "./app/CodeLine";

export async function FileDiffView({ file }: { file: FileDiff }) {
  // Each side is highlighted as its own text, so a string or comment spanning lines keeps its colour.
  const side = (skip: "add" | "del") => highlight(file.hunks.filter((h) => h.type !== skip).map((h) => h.text).join("\n"), file.path);
  const [before, after] = file.binary ? [null, null] : await Promise.all([side("add"), side("del")]);
  let oldNo = 1;
  let newNo = 1;
  return (
    <div className="diff">
      <div className="fh">
        <Icon name="file" />
        <b>{file.path}</b>
        <span style={{ marginLeft: "auto" }}>
          <span style={{ color: "var(--g)" }}>+{file.additions}</span> <span style={{ color: "var(--r)" }}>−{file.deletions}</span>
        </span>
      </div>
      {file.binary ? (
        <p className="note">Binary file not shown.</p>
      ) : file.hunks.length === 0 ? (
        <p className="note">No content changes.</p>
      ) : (
        file.hunks.map((h, i) => {
          const a = h.type === "add";
          const d = h.type === "del";
          const tokens = d ? before?.[oldNo - 1] : after?.[newNo - 1];
          return (
            <div key={i} className={a ? "l a" : d ? "l d" : "l"}>
              <span>{a ? "" : oldNo++}</span>
              <span>{d ? "" : newNo++}</span>
              <em>{a ? "+" : d ? "−" : ""}</em>
              <CodeLine tokens={tokens} text={h.text} />
            </div>
          );
        })
      )}
      {file.truncated > 0 && (
        <p className="note">
          {file.truncated} more line{file.truncated === 1 ? "" : "s"} not shown.
        </p>
      )}
    </div>
  );
}
