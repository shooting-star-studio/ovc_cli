"use client";

import { useState } from "react";
import { CopyField } from "@/components/CopyField";
import { Card } from "@/components/ui/card";

export type Platform = "unix" | "windows";

const LABELS: Record<Platform, { tab: string; shell: string }> = {
  unix: { tab: "macOS / Linux", shell: "Terminal (sh)" },
  windows: { tab: "Windows", shell: "PowerShell" },
};

/** The install command for the detected platform, with tabs to pick the other one. */
export function InstallTabs({ initial, commands }: { initial: Platform; commands: Record<Platform, string> }) {
  const [platform, setPlatform] = useState<Platform>(initial);
  return (
    <Card className="flex flex-col gap-3 p-6 rounded bg-slate-900 border border-slate-800">
      <div role="tablist" className="flex gap-1 p-1 rounded-lg bg-slate-950 border border-slate-800 self-start">
        {(Object.keys(LABELS) as Platform[]).map((p) => (
          <button
            key={p}
            type="button"
            role="tab"
            aria-selected={platform === p}
            onClick={() => setPlatform(p)}
            className={`px-3 py-1 text-xs font-semibold rounded-md transition ${
              platform === p ? "bg-white text-black" : "text-slate-400 hover:text-slate-100"
            }`}
          >
            {LABELS[p].tab}
          </button>
        ))}
      </div>
      <p className="text-xs text-slate-400">
        {LABELS[platform].shell}
        {platform === initial && <span className="text-slate-500"> · detected</span>}
      </p>
      <CopyField value={commands[platform]} highlight />
    </Card>
  );
}
