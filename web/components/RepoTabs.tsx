"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./app/bits";

export function RepoTabs({ base, changesets, branches, pulls }: { base: string; changesets: string; branches: number; pulls: number }) {
  const path = usePathname();
  const under = (p: string) => path === `${base}${p}` || path.startsWith(`${base}${p}/`);
  const tabs: { href: string; label: string; icon: "folder" | "commit" | "branch" | "pull" | "term" | "gear"; active: boolean; count?: string | number }[] = [
    { href: base, label: "Files", icon: "folder", active: path === base || under("/tree") },
    { href: `${base}/history`, label: "Commits", icon: "commit", count: changesets, active: under("/history") || under("/changeset") },
    { href: `${base}/branches`, label: "Branches", icon: "branch", count: branches, active: under("/branches") },
    { href: `${base}/pulls`, label: "Pull requests", icon: "pull", count: pulls, active: under("/pulls") },
    { href: `${base}/actions`, label: "Actions", icon: "term", active: under("/actions") },
    { href: `${base}/settings`, label: "Settings", icon: "gear", active: under("/settings") },
  ];
  return (
    <nav className="tabs">
      {tabs.map((t) => (
        <Link key={t.label} href={t.href} aria-current={t.active ? "page" : undefined} className={t.active ? "on" : undefined}>
          <Icon name={t.icon} />
          {t.label}
          {t.count !== undefined && <span className="ct">{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
