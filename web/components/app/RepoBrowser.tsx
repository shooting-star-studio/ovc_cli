"use client";

import Link from "next/link";
import { useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { PinButton } from "./buttons";

export type RepoItem = { fullName: string; label: string; message: string | null; updated: string | null; counts: number[] };

/** The /repositories list: search by name, one borderless row per repository. */
export function RepoBrowser({ items, pins }: { items: RepoItem[]; pins: string[] }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const shown = items.filter((r) => r.fullName.toLowerCase().includes(q));
  return (
    <>
      <Input type="search" className="field" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a repository…" aria-label="Find a repository" />
      {shown.length === 0 && <p className="note">No repository matches.</p>}
      <ul className="repolist">
        {shown.map((r) => (
          <li key={r.fullName}>
            <div>
              <h2>
                <Link href={`/${r.fullName}`}>{r.label}</Link>
                <Badge>Private</Badge>
              </h2>
              {r.message && <p>{r.message}</p>}
              <small>{r.updated ? `Updated ${r.updated}` : "Nothing pushed yet"}</small>
            </div>
            <div className="side">
              <PinButton repo={r.fullName} pinned={pins.includes(r.fullName)} />
              <Sparkline counts={r.counts} />
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Sparkline({ counts }: { counts: number[] }) {
  const max = Math.max(1, ...counts);
  const points = counts.map((n, i) => `${i * 2},${27 - (n / max) * 25}`).join(" ");
  return (
    <svg width={(counts.length - 1) * 2} height="28" aria-hidden="true">
      <polyline points={points} />
    </svg>
  );
}
