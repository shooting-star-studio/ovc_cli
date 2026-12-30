"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Icon } from "./bits";

export function SettingsTabs({ tokens }: { tokens: number }) {
  const path = usePathname();
  return (
    <nav className="tabs">
      <Link href="/settings/profile" className={path === "/settings/profile" ? "on" : undefined}>
        <Icon name="user" />
        Profile
      </Link>
      <Link href="/settings/tokens" className={path === "/settings/tokens" ? "on" : undefined}>
        <Icon name="key" />
        Access tokens<span className="ct">{tokens}</span>
      </Link>
      <Link href="/settings/appearance" className={path === "/settings/appearance" ? "on" : undefined}>
        <Icon name="sun" />
        Appearance
      </Link>
    </nav>
  );
}
