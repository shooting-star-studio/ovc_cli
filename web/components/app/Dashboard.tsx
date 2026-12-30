"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useEffect, useState } from "react";
import { vars } from "./bits";

/** Greeting in the visitor's own time of day; the server only knows UTC. */
export function Greeting() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => setNow(new Date()), []);
  const h = now?.getHours();
  return <>{h === undefined ? "Welcome" : h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening"},</>;
}

const RANGES = [7, 14, 30];

/** `counts` holds 30 UTC days, oldest first; `now` dates the labels. */
export function Chart({ counts, now }: { counts: number[]; now: number }) {
  const [range, setRange] = useState(14);
  const shown = counts.slice(-range);
  const max = Math.max(1, ...shown);
  const day = (k: number) => new Date(now - (range - 1 - k) * 86_400_000);
  const columns = { gridTemplateColumns: `repeat(${range},1fr)`, gap: range > 14 ? 3 : 8 };
  return (
    <>
      <div className="top">
        <div>
          <h3>Changesets pushed</h3>
          <span className="sm dim">Last {range} days (UTC)</span>
        </div>
        <ToggleGroup className="seg" aria-label="Range" value={String(range)} onValueChange={(v) => setRange(Number(v))}>
          {RANGES.map((r) => (
            <ToggleGroupItem key={r} value={String(r)}>
              {r}d
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="bars" style={columns}>
        {shown.map((n, k) => (
          <i key={`${range}-${k}`} className={k === range - 1 ? "now" : undefined} style={vars({ "--h": `${Math.max(3, (n / max) * 100)}%`, "--k": k })} data-n={n} title={`${n} changesets`} />
        ))}
      </div>
      <div className="days" style={columns} aria-hidden="true">
        {shown.map((_, k) => (
          <span key={k}>{k === range - 1 ? "today" : range > 14 ? "" : "SMTWTFS"[day(k).getUTCDay()]}</span>
        ))}
      </div>
    </>
  );
}
