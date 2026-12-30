"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export function RepoTabs({ base, defaultBranch }: { base: string; defaultBranch: string }) {
  const path = usePathname();
  const tabs = [
    { href: base, label: "Changesets", active: path === base || path.startsWith(`${base}/changeset/`) },
    { href: `${base}/tree/${encodeURIComponent(defaultBranch)}`, label: "Files", active: path.startsWith(`${base}/tree/`) },
    { href: `${base}/settings/members`, label: "Settings", active: path.startsWith(`${base}/settings/`) },
  ];
  return (
    <nav className="flex items-center gap-6 text-xs w-fit">
      {tabs.map((t) => (
        <Link
          key={t.label}
          href={t.href}
          aria-current={t.active ? "page" : undefined}
          className={`py-2 font-bold uppercase tracking-[0.12em] border-b transition ${
            t.active ? "border-white text-white" : "border-transparent text-slate-400 hover:text-white"
          }`}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
