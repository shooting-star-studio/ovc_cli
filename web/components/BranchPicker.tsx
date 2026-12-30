"use client";

import { useRouter } from "next/navigation";

/**
 * Branch <select> that opens the history or file view of the chosen branch. `branches` comes from
 * GET /api/refs (or, on an older API, the names seen on the loaded changesets).
 */
export function BranchPicker({ branches, current, base, mode }: { branches: string[]; current: string; base: string; mode: "history" | "tree" }) {
  const router = useRouter();
  return (
    <select
      aria-label="Branch"
      value={current}
      onChange={(e) => {
        const b = e.target.value;
        router.push(mode === "history" ? `${base}/history?branch=${encodeURIComponent(b)}` : `${base}/tree/${encodeURIComponent(b)}`);
      }}
      className="br"
    >
      {!branches.includes(current) && <option value={current}>{current}</option>}
      {branches.map((b) => (
        <option key={b} value={b}>
          {b}
        </option>
      ))}
    </select>
  );
}
