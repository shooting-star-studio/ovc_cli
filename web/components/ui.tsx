// Small presentational pieces in the black-and-white SpaceX-style theme: ghost pill buttons, hairline cards.

import type { ReactNode } from "react";
import type { DiffStatus, FileStatus, Role } from "@/lib/types";

const pill =
  "inline-flex items-center justify-center gap-1.5 rounded-full border text-[11px] font-bold uppercase tracking-[0.12em] transition disabled:opacity-40 disabled:cursor-not-allowed";

export const btn = {
  primary: `${pill} px-5 py-2.5 border-white text-white hover:bg-white hover:text-black`,
  secondary: `${pill} px-4 py-2 border-slate-700 text-slate-300 hover:border-white hover:text-white`,
  danger: `${pill} px-3.5 py-1.5 border-rose-500/50 text-rose-300 hover:bg-rose-500 hover:border-rose-500 hover:text-black`,
};

export const input =
  "w-full px-4 py-2.5 text-sm rounded bg-black border border-slate-700 text-white placeholder-slate-600 focus:outline-none focus:border-white transition";

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  const pad = /(^|\s)p-\d/.test(className) ? "" : "p-6";
  return <div className={`${pad} rounded bg-slate-900 border border-slate-800 ${className}`}>{children}</div>;
}

const ROLE_COLORS: Record<Role, string> = {
  owner: "bg-white text-black border-white",
  write: "text-white border-white/70",
  read: "text-slate-400 border-slate-700",
};

export function RoleBadge({ role }: { role: Role }) {
  return <span className={`px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.12em] rounded-full border ${ROLE_COLORS[role]}`}>{role}</span>;
}

const ADDED = "text-emerald-300 border-emerald-500/50";
const MODIFIED = "text-amber-300 border-amber-500/50";
const DELETED = "text-rose-300 border-rose-500/50";
const OTHER = "text-slate-300 border-slate-600";

/** Changeset fileChanges use A/M/D/R; the diff endpoint uses words. */
const STATUS: Record<FileStatus | DiffStatus, [string, string]> = {
  A: ["ADDED", ADDED],
  M: ["MODIFIED", MODIFIED],
  D: ["DELETED", DELETED],
  R: ["RENAMED", OTHER],
  ADDED: ["ADDED", ADDED],
  MODIFIED: ["MODIFIED", MODIFIED],
  DELETED: ["DELETED", DELETED],
  TYPE_CHANGED: ["TYPE CHANGED", OTHER],
};

export function StatusBadge({ status }: { status: FileStatus | DiffStatus }) {
  const [label, cls] = STATUS[status];
  return <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold tracking-[0.1em] border ${cls}`}>{label}</span>;
}

export function Avatar({ name, size = 9 }: { name: string; size?: 6 | 9 }) {
  const cls = size === 6 ? "w-6 h-6 text-[10px]" : "w-9 h-9 text-xs";
  return (
    <span
      className={`${cls} shrink-0 rounded-full border border-slate-600 bg-black flex items-center justify-center font-bold text-white`}
    >
      {(name.trim()[0] ?? "?").toUpperCase()}
    </span>
  );
}

export function Hash({ value, length = 8 }: { value: string; length?: number }) {
  return (
    <code className="font-mono text-[11px] text-white font-semibold bg-black px-1.5 py-0.5 rounded border border-slate-700">
      {value.slice(0, length)}
    </code>
  );
}

export function fmtDate(iso: string) {
  return new Date(iso).toLocaleString("en-GB", {
    timeZone: "UTC",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }) + " UTC";
}

export function ago(iso: string) {
  const s = Math.round((Date.now() - new Date(iso).getTime()) / 1000);
  const units: [number, string][] = [
    [31536000, "year"],
    [2592000, "month"],
    [86400, "day"],
    [3600, "hour"],
    [60, "minute"],
  ];
  for (const [secs, unit] of units) {
    const n = Math.floor(Math.abs(s) / secs);
    if (n >= 1) return s >= 0 ? `${n} ${unit}${n > 1 ? "s" : ""} ago` : `in ${n} ${unit}${n > 1 ? "s" : ""}`;
  }
  return "just now";
}

export function When({ iso }: { iso: string }) {
  return (
    <time dateTime={iso} title={fmtDate(iso)}>
      {ago(iso)}
    </time>
  );
}

export function ErrorText({ children }: { children: ReactNode }) {
  if (!children) return null;
  return <p className="text-sm text-rose-400 bg-rose-500/10 border border-rose-500/30 rounded px-4 py-2.5">{children}</p>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="text-slate-500 italic p-6 border border-dashed border-slate-700 rounded text-sm">{children}</div>;
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
