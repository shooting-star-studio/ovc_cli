"use client";

import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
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
  const [cli, setCli] = useState(false);
  const value = cli ? `ovc clone ${url}` : url;

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="fill">
          <Icon name="copy" />
          Clone
          <Icon name="chev" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="clonepop" aria-label="Clone">
          <div className="hd">
            <Icon name="term" />
            <b>Clone</b>
            <Link href="/install" title="Install the ovc CLI" aria-label="Install the ovc CLI">
              ?
            </Link>
          </div>
          <ToggleGroup className="seg" aria-label="Clone format" value={cli ? "cli" : "url"} onValueChange={(v) => setCli(v === "cli")}>
            <ToggleGroupItem value="url">HTTPS</ToggleGroupItem>
            <ToggleGroupItem value="cli">CLI</ToggleGroupItem>
          </ToggleGroup>
          <div className="row">
            <Input readOnly value={value} aria-label={cli ? "Clone command" : "Repository URL"} onFocus={(e) => e.target.select()} />
            <CopyButton key={value} value={value} />
          </div>
          <p>{cli ? "Run this in your terminal." : "Clone using the web URL."}</p>
      </PopoverContent>
    </Popover>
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
