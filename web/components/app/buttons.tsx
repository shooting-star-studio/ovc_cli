"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { PIN_COOKIE, parsePins } from "@/lib/pins";
import { Icon } from "./bits";

export function CopyButton({ value, className = "cpy", label }: { value: string; className?: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      className={className}
      aria-label={label ? undefined : "Copy"}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(value);
          setCopied(true);
          setTimeout(() => setCopied(false), 1300);
        } catch { }
      }}
    >
      <Icon name="copy" />
      {copied ? "Copied" : label}
    </button>
  );
}

/** The repository's "Clone" button: a panel with the URL or the full command to copy. */
export function CloneButton({ url }: { url: string }) {
  const [open, setOpen] = useState(false);
  const [cli, setCli] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const value = cli ? `ovc clone ${url}` : url;

  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);

  return (
    <div className="clone" ref={box}>
      <button type="button" className="pill fill" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="copy" />
        Clone
        <Icon name="chev" />
      </button>
      {open && (
        <div className="clonepop" role="dialog" aria-label="Clone">
          <div className="hd">
            <Icon name="term" />
            <b>Clone</b>
            <Link href="/install" title="Install the ovc CLI" aria-label="Install the ovc CLI">
              ?
            </Link>
          </div>
          <div className="seg">
            <button type="button" aria-pressed={!cli} onClick={() => setCli(false)}>
              HTTPS
            </button>
            <button type="button" aria-pressed={cli} onClick={() => setCli(true)}>
              CLI
            </button>
          </div>
          <div className="row">
            <input readOnly value={value} aria-label={cli ? "Clone command" : "Repository URL"} onFocus={(e) => e.target.select()} />
            <CopyButton key={value} value={value} />
          </div>
          <p>{cli ? "Run this in your terminal." : "Clone using the web URL."}</p>
        </div>
      )}
    </div>
  );
}

export function PinButton({ repo, pinned }: { repo: string; pinned: boolean }) {
  const router = useRouter();
  return (
    <button
      type="button"
      className={pinned ? "pin on" : "pin"}
      aria-pressed={pinned}
      aria-label={`${pinned ? "Unpin" : "Pin"} ${repo}`}
      title={pinned ? "Unpin" : "Pin to top"}
      onClick={() => {
        const raw = document.cookie.split("; ").find((c) => c.startsWith(`${PIN_COOKIE}=`))?.split("=")[1];
        const rest = parsePins(raw).filter((r) => r !== repo);
        const next = encodeURIComponent((pinned ? rest : [...rest, repo]).join(","));
        document.cookie = `${PIN_COOKIE}=${next}; path=/; max-age=31536000; samesite=lax`;
        router.refresh();
      }}
    >
      <Icon name="pin" />
    </button>
  );
}
