"use client";

import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { LogoMark } from "@/components/Logo";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { GoRepo } from "react-icons/go";
import type { Org, Repo, User } from "@/lib/types";
import { Av, colorOf, Icon } from "./bits";

const repoHref = (r: Repo) => `/${r.owner}/${r.name}`;

/** The navbar and repository search around every signed-in page. */
export function Shell({ me, repos, orgs, children }: { me: User; repos: Repo[]; orgs: Org[]; children: React.ReactNode }) {
  const path = usePathname();
  const [search, setSearch] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => setSearch(false), [path]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      // autofill sends keydown events without a key
      if (e.key?.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        setSearch(true);
      }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);

  const segs = path.split("/").filter(Boolean).map((s) => decodeURIComponent(s));
  const crumbs =
    path === "/dashboard" ? ["Dashboard"]
    : path === "/repositories" ? ["Repositories"]
    : path === "/organizations" ? ["Organizations"]
    : path === "/organizations/new" ? ["New organization"]
    : segs[0] === "orgs" ? segs.slice(1, 3)
    : segs.slice(0, 3);

  /** Where crumb `i` leads, or null when there is no page there or it is the one being shown. */
  const crumbHref = (i: number) => {
    const parts = segs[0] === "orgs" ? segs.slice(0, i + 2) : segs.slice(0, i + 1);
    // under a repository only these sections have a page of their own
    if (segs[0] !== "orgs" && i === 2 && !["history", "branches", "pulls", "settings"].includes(segs[2]!)) return null;
    const href = `/${parts.map(encodeURIComponent).join("/")}`;
    return parts.length < segs.length ? href : null;
  };
  const matches = repos.filter((r) => r.fullName.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="shell">
      <header className="navbar">
        <Link href="/dashboard">
          <LogoMark />
        </Link>
        <span className="crumb">
          {crumbs.map((c, i) => {
            const href = crumbHref(i);
            const label = href ? <Link href={href}>{c}</Link> : c;
            return (
              <span key={i}>
                <span className="sep">/</span>
                {i === crumbs.length - 1 ? <b aria-current={href ? undefined : "page"}>{label}</b> : label}
              </span>
            );
          })}
        </span>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger className="ib allrepos" aria-current={path === "/repositories" || path === "/organizations" ? "page" : undefined} aria-label="Repositories and organizations" title="Repositories and organizations (⌘K to search)">
            <GoRepo />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="dd">
            <DropdownMenuItem asChild>
              <Link href="/repositories">
                <Icon name="repo" />
                Your repositories
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/organizations">
                <Icon name="org" />
                Your organizations
              </Link>
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger className="me" aria-label={`Account: ${me.username}`}>
            <Av name={me.username} />
            <span className="chev">
              <Icon name="chev" />
            </span>
          </DropdownMenuTrigger>
          <DropdownMenuContent className="dd">
            <div className="ddh">
              <b>{me.username}</b>
              <small>{me.email}</small>
            </div>
            <DropdownMenuItem asChild>
              <Link href="/settings/profile">
                <Icon name="user" />
                Profile
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/settings/tokens">
                <Icon name="gear" />
                Settings
              </Link>
            </DropdownMenuItem>
            <DropdownMenuItem asChild>
              <Link href="/settings/appearance">
                <Icon name="sun" />
                Appearance
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator className="ddsep" />
            {orgs.map((o) => (
              <DropdownMenuItem key={o.id} asChild>
                <Link href={`/orgs/${o.name}`}>
                  <Icon name="org" />
                  {o.displayName}
                </Link>
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem asChild>
              <Link href="/organizations/new">
                <Icon name="plus" />
                New organization
              </Link>
            </DropdownMenuItem>
            <DropdownMenuSeparator className="ddsep" />
            <form action="/api/auth/logout" method="post">
              {/* preventDefault keeps the menu, and so the form, mounted until it submits */}
              <DropdownMenuItem asChild onSelect={(e) => e.preventDefault()}>
                <button type="submit">
                  <Icon name="out" />
                  Sign out
                </button>
              </DropdownMenuItem>
            </form>
          </DropdownMenuContent>
        </DropdownMenu>
      </header>
      <main className="main">{children}</main>

      <Dialog
        open={search}
        onOpenChange={(o) => {
          setSearch(o);
          setQuery("");
        }}
      >
        <DialogContent className="palette">
          <DialogTitle className="sr-only">Find a repository</DialogTitle>
          <Input className="field" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search repositories" aria-label="Search repositories" />
          <ul>
            {matches.map((r) => (
              <li key={r.id}>
                <Link href={repoHref(r)} onClick={() => setSearch(false)}>
                  <span className="dot" style={{ width: 9, height: 9, borderRadius: "50%", background: colorOf(r.fullName) }} />
                  {r.fullName}
                </Link>
              </li>
            ))}
            {matches.length === 0 && <li className="note">No repository matches.</li>}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
