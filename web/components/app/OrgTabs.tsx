"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./bits";

export function OrgTabs({ base, repos, people, owner }: { base: string; repos: number; people: number; owner: boolean }) {
  const path = usePathname();
  const tabs: { href: string; label: string; icon: "repo" | "users" | "gear"; count?: number }[] = [
    { href: base, label: "Repositories", icon: "repo", count: repos },
    { href: `${base}/people`, label: "People", icon: "users", count: people },
    ...(owner ? [{ href: `${base}/settings`, label: "Settings", icon: "gear" as const }] : []),
  ];
  return (
    <nav className="tabs">
      {tabs.map((t) => {
        const on = path === t.href;
        return (
          <Link key={t.label} href={t.href} aria-current={on ? "page" : undefined} className={on ? "on" : undefined}>
            <Icon name={t.icon} />
            {t.label}
            {t.count !== undefined && <span className="ct">{t.count}</span>}
          </Link>
        );
      })}
    </nav>
  );
}
