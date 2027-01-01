// A changeset's message body: commits of a squash merge as a list, trailers as people.
import { parseBody, type Item } from "@/lib/commit-message";
import { Av } from "./bits";
import { inline } from "./Markdown";

/** Items shown before the rest is folded away. */
const SHOWN = 12;

function Items({ items }: { items: Item[] }) {
  return (
    <ul>
      {items.map((it, i) => (
        <li key={i}>
          <span className={`kind ${it.kind ?? "none"}`}>{it.kind}</span>
          <div>
            {inline(it.text)}
            {it.detail.length > 0 && <small>{it.detail.join(" ")}</small>}
          </div>
        </li>
      ))}
    </ul>
  );
}

export function CommitMessage({ body }: { body: string }) {
  const { parts, coAuthors } = parseBody(body);
  if (!parts.length && !coAuthors.length) return null;
  return (
    <div className="cmsg">
      {parts.map((p, i) => {
        if (p.type === "h") return <h3 key={i}>{p.text}</h3>;
        if (p.type === "p") return <p key={i}>{inline(p.text)}</p>;
        return (
          <div key={i} className="commits">
            <Items items={p.items.slice(0, SHOWN)} />
            {p.items.length > SHOWN && (
              <details>
                <summary>Show {p.items.length - SHOWN} more</summary>
                <Items items={p.items.slice(SHOWN)} />
              </details>
            )}
          </div>
        );
      })}
      {coAuthors.length > 0 && (
        <div className="coauthors">
          <span>Co-authored by</span>
          {coAuthors.map((a) => (
            <span key={a.email || a.name} className="who" title={a.email}>
              <Av name={a.name} size={18} />
              {a.name}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
