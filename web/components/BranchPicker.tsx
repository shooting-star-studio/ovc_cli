"use client";

import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { useRouter } from "next/navigation";

/**
 * Branch picker that opens the history or file view of the chosen branch. `branches` comes from
 * GET /api/refs (or, on an older API, the names seen on the loaded changesets).
 */
export function BranchPicker({ branches, current, base, mode }: { branches: string[]; current: string; base: string; mode: "history" | "tree" }) {
  const router = useRouter();
  return (
    <Select value={current} onValueChange={(b) => router.push(mode === "history" ? `${base}/history?branch=${encodeURIComponent(b)}` : `${base}/tree/${encodeURIComponent(b)}`)}>
      <SelectTrigger className="br" aria-label="Branch" />
      <SelectContent>
        {(branches.includes(current) ? branches : [current, ...branches]).map((b) => (
          <SelectItem key={b} value={b}>
            {b}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
