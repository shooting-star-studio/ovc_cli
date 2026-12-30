// One file's diff, in the mockup's two-number-column layout.
import type { FileDiff } from "@/lib/types";
import { Icon } from "./app/bits";

export function FileDiffView({ file, id }: { file: FileDiff; id?: string }) {
  let oldNo = 1;
  let newNo = 1;
  return (
    <div className="diff" id={id}>
      <div className="fh">
        <Icon name="file" />
        <b>{file.path}</b>
        <span style={{ marginLeft: "auto" }}>
          +{file.additions} −{file.deletions}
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
          return (
            <div key={i} className={a ? "l a" : d ? "l d" : "l"}>
              <span>{a ? "" : oldNo++}</span>
              <span>{d ? "" : newNo++}</span>
              <em>{a ? "+" : d ? "−" : ""}</em>
              <code>{h.text || " "}</code>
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
