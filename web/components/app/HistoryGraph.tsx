// The changeset list with its branch lanes. Row and heading heights are fixed in app.css,
// so the lines can be placed without measuring the page.
import Link from "next/link";
import { Fragment } from "react";
import { When } from "@/components/ui";
import type { Graph } from "@/lib/graph";
import { Av, vars } from "./bits";

const ROW = 70;
const DAY_HEAD = 36;
const PAD = 8;
const X = [38, 56];

function dayLabel(iso: string, now: number) {
  const days = Math.floor(now / 86_400_000) - Math.floor(Date.parse(iso) / 86_400_000);
  if (days <= 0) return "Today";
  if (days === 1) return "Yesterday";
  if (days < 7) return "This week";
  return new Date(iso).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
}

export function HistoryGraph({ graph, selected, href, tips }: { graph: Graph; selected: string; href: (hash: string) => string; tips: Map<string, string> }) {
  const now = Date.now();
  let y = PAD;
  let day = "";
  const rows = graph.rows.map((r) => {
    const label = dayLabel(r.c.commitDate, now);
    const head = label !== day ? (day = label) : null;
    if (head) y += DAY_HEAD;
    const mid = y + ROW / 2;
    y += ROW;
    return { ...r, head, mid };
  });
  const main = rows.filter((r) => r.lane === 0);
  const height = y + PAD;
  const merges = new Set(graph.forks.map((f) => f.from));

  return (
    <div className="graph">
      <svg className="glines" style={{ height }} aria-hidden="true">
        {main.length > 1 && <path d={`M${X[0]} ${main[0]!.mid}V${main[main.length - 1]!.mid}`} stroke="light-dark(#c5c5c0,#3a3a3f)" />}
        {graph.forks.map(({ from, side, to }) => {
          const top = rows[from]!.mid;
          const first = rows[side[0]!]!.mid;
          const last = rows[side[side.length - 1]!]!.mid;
          const end = to === null ? "" : `C${X[1]} ${last + 30} ${X[0]} ${rows[to]!.mid - 30} ${X[0]} ${rows[to]!.mid}`;
          return <path key={from} d={`M${X[0]} ${top}C${X[0]} ${top + 24} ${X[1]} ${first - 30} ${X[1]} ${first}V${last}${end}`} stroke="light-dark(#1a2c7f,#a5b4fc)" strokeOpacity={0.8} />;
        })}
      </svg>
      <ol className="glist">
        {rows.map(({ c, lane, head }, i) => (
          <Fragment key={c.hash}>
            {head && <li className="day">{head}</li>}
            <li>
              <Link href={href(c.hash)} scroll={false} aria-current={c.hash === selected ? "true" : undefined}>
                <span className={merges.has(i) ? "node mg" : "node"} style={vars({ "--nc": lane ? "#a5b4fc" : "#fff", "--x": `${lane * 18}px` })} />
                <div>
                  <b>
                    {c.message.split("\n")[0]}
                    {tips.has(c.hash) && <span className="bt">{tips.get(c.hash)}</span>}
                  </b>
                  <small>
                    <Av name={c.author.name} size={18} />
                    <span>
                      {c.author.name} · <When iso={c.commitDate} />
                    </span>
                  </small>
                </div>
                <code>{c.hash.slice(0, 7)}</code>
              </Link>
            </li>
          </Fragment>
        ))}
      </ol>
    </div>
  );
}
