"use client";

import { useState } from "react";

/**
 * A read-only monospace value with a Copy button. A multi-line value gets one per line, so a single
 * command can be copied, and one for all of it.
 */
export function CopyField({ value, highlight = false }: { value: string; highlight?: boolean }) {
  const lines = value.split("\n");
  const many = lines.length > 1;
  return (
    <div
      className={`grid gap-1 rounded-lg border px-3 py-2 ${
        highlight ? "bg-emerald-950/40 border-emerald-500/40" : "bg-slate-950 border-slate-800"
      }`}
    >
      {lines.map((line, i) => (
        <div key={i} className="flex items-center gap-2">
          {/* select-all only for a single value: on a block it would stop one line being selected */}
          <code className={`flex-1 font-mono text-xs text-slate-200 whitespace-pre-wrap break-all ${many ? "" : "select-all"}`}>{line}</code>
          <CopyButton value={line} />
        </div>
      ))}
      {many && (
        <div className="flex justify-end border-t border-slate-700/60 pt-2">
          <CopyButton value={value} label="Copy all" />
        </div>
      )}
    </div>
  );
}

function CopyButton({ value, label = "Copy" }: { value: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        } catch {}
      }}
      className="shrink-0 px-2 py-1 text-[11px] font-semibold rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300"
    >
      {copied ? "Copied" : label}
    </button>
  );
}
