"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./app/bits";

export function RepoSettingsNav({ base }: { base: string }) {
  const path = usePathname();
  const current = (href: string) => (path === href ? "page" : undefined);
  return (
    <nav className="sidenav" aria-label="Repository settings">
      <Link href={base} aria-current={current(base)}>
        <Icon name="users" />
        Members
      </Link>
      <Link href={`${base}/secrets`} aria-current={current(`${base}/secrets`)}>
        <Icon name="key" />
        Secrets and variables
      </Link>
      <Link href={`${base}/ovc-ai`} aria-current={current(`${base}/ovc-ai`)}>
        <Icon name="search" />
        ovc-ai
      </Link>
    </nav>
  );
}
