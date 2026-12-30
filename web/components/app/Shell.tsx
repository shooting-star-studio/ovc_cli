"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { Repo, User } from "@/lib/types";
import { Av, colorOf, Icon, vars } from "./bits";
import { PinButton } from "./buttons";

const repoHref = (r: Repo) => `/${r.owner}/${r.name}`;

/** The sidebar, breadcrumb and repository search around every signed-in page. */
export function Shell({ me, repos, pins, children }: { me: User; repos: Repo[]; pins: string[]; children: React.ReactNode }) {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState(false);
  const [query, setQuery] = useState("");
  const palette = useRef<HTMLDialogElement>(null);
  const userMenu = useRef<HTMLDivElement>(null);
  const pinned = new Set(pins);
  const lastPin = repos.filter((r) => pinned.has(r.fullName)).length - 1;
  const label = (r: Repo) => (r.owner === me.username ? r.name : r.fullName);
  const current = (r: Repo) => path === repoHref(r) || path.startsWith(`${repoHref(r)}/`);

  useEffect(() => {
    setOpen(false);
    setMenu(false);
    palette.current?.close();
  }, [path]);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
      if (e.key.toLowerCase() === "k" && (e.metaKey || e.ctrlKey)) {
        e.preventDefault();
        if (!palette.current?.open) palette.current?.showModal();
      }
    };
    const click = (e: MouseEvent) => {
      if (!userMenu.current?.contains(e.target as Node)) setMenu(false);
    };
    addEventListener("keydown", key);
    addEventListener("click", click);
    return () => {
      removeEventListener("keydown", key);
      removeEventListener("click", click);
    };
  }, []);

  const crumbs = path === "/dashboard" ? ["Dashboard"] : path.split("/").filter(Boolean).slice(0, 3).map((s) => decodeURIComponent(s));
  const matches = repos.filter((r) => r.fullName.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className={open ? "shell open" : "shell"}>
      <aside className="side" id="side" aria-label="Navigation">
        <div className="brand">
          <Link className="logo" href="/dashboard">
            Omie Version Control
          </Link>
        </div>
        <button className="find" type="button" onClick={() => palette.current?.showModal()}>
          <Icon name="search" />
          <span>Find a repository</span>
          <kbd>⌘K</kbd>
        </button>
        <nav className="nav">
          <Link href="/dashboard" aria-current={path === "/dashboard" ? "page" : undefined}>
            <Icon name="home" />
            Dashboard
          </Link>
        </nav>
        <div className="grp">
          <span>Repositories</span>
          <Link className="gadd" href="/new" aria-label="New repository" title="New repository">
            <Icon name="plus" />
          </Link>
        </div>
        <ul className="rlist">
          {repos.map((r, i) => (
            <li key={r.id} className={i === lastPin && lastPin < repos.length - 1 ? "last-pin" : undefined} style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <Link href={repoHref(r)} aria-current={current(r) ? "page" : undefined} style={{ flex: 1 }}>
                <span className="dot" style={vars({ "--c": colorOf(r.fullName) })} />
                <span className="rn">{label(r)}</span>
              </Link>
              <PinButton repo={r.fullName} pinned={pinned.has(r.fullName)} />
            </li>
          ))}
        </ul>
        <div className="mewrap" ref={userMenu}>
          {menu && (
            <div className="dd">
              <div className="ddh">
                <b>{me.username}</b>
                <small>{me.email}</small>
              </div>
              <Link href="/settings/profile">
                <Icon name="user" />
                Profile
              </Link>
              <Link href="/settings/tokens">
                <Icon name="gear" />
                Settings
              </Link>
              <hr />
              <form action="/api/auth/logout" method="post">
                <button type="submit">
                  <Icon name="out" />
                  Sign out
                </button>
              </form>
            </div>
          )}
          <button className="me" type="button" aria-expanded={menu} onClick={() => setMenu(!menu)}>
            <Av name={me.username} />
            <span className="who">
              <b>{me.username}</b>
              <small>{me.email}</small>
            </span>
            <span className="chev">
              <Icon name="chev" />
            </span>
          </button>
        </div>
      </aside>

      <main className="main">
        <div className="bar">
          <button className="ib menu" type="button" aria-label="Open navigation" aria-controls="side" aria-expanded={open} onClick={() => setOpen(!open)}>
            <Icon name="menu" />
          </button>
          <span className="crumb">
            {crumbs.map((c, i) => (
              <span key={i}>
                {i > 0 && " / "}
                {i === crumbs.length - 1 ? <b>{c}</b> : c}
              </span>
            ))}
          </span>
        </div>
        {children}
      </main>

      <dialog className="palette" ref={palette} onClose={() => setQuery("")} aria-label="Find a repository">
        <input className="field" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search repositories" aria-label="Search repositories" />
        <ul>
          {matches.map((r) => (
            <li key={r.id}>
              <Link href={repoHref(r)} onClick={() => palette.current?.close()}>
                <span className="dot" style={{ width: 9, height: 9, borderRadius: "50%", background: colorOf(r.fullName) }} />
                {r.fullName}
              </Link>
            </li>
          ))}
          {matches.length === 0 && <li className="note">No repository matches.</li>}
        </ul>
      </dialog>
    </div>
  );
}
