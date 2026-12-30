"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./bits";

export function SettingsTabs({ tokens }: { tokens: number }) {
  const path = usePathname();
  const current = (href: string) => (path === href ? "page" : undefined);
  return (
    <nav className="sidenav" aria-label="Settings">
      <Link href="/settings/profile" aria-current={current("/settings/profile")}>
        <Icon name="user" />
        Profile
      </Link>
      <Link href="/settings/tokens" aria-current={current("/settings/tokens")}>
        <Icon name="key" />
        Access tokens<span className="ct">{tokens}</span>
      </Link>
      <Link href="/settings/appearance" aria-current={current("/settings/appearance")}>
        <Icon name="sun" />
        Appearance
      </Link>
    </nav>
  );
}
