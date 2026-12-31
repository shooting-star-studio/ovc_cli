// Small pieces of the signed-in app: icons, avatars, repository colors and role tags.
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Card, CardContent } from "@/components/ui/card";
import type { CSSProperties, ReactNode } from "react";

const PATHS = {
  home: <path d="M3 9.5 10 3.5l7 6V17h-4.5v-4.5h-5V17H3z" />,
  repo: <path d="M4 3.5h10.5A1.5 1.5 0 0 1 16 5v11.5H5.5A1.5 1.5 0 0 1 4 15z M4 14.5A1.5 1.5 0 0 1 5.5 13H16" />,
  key: <path d="M10.5 13a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM9.5 10.5l7-7M14 6l2 2M12 8l1.5 1.5" />,
  gear: <path d="M12.6 10a2.6 2.6 0 1 1-5.2 0 2.6 2.6 0 0 1 5.2 0zM10 2.5v2M10 15.5v2M2.5 10h2M15.5 10h2M4.7 4.7l1.4 1.4M13.9 13.9l1.4 1.4M4.7 15.3l1.4-1.4M13.9 6.1l1.4-1.4" />,
  search: <path d="M14.5 9a5.5 5.5 0 1 1-11 0 5.5 5.5 0 0 1 11 0zM13 13l4 4" />,
  plus: <path d="M10 4v12M4 10h12" />,
  out: <path d="M8 4H4.5v12H8M12 6.5 15.5 10 12 13.5M15.5 10H8" />,
  copy: <path d="M7 7h9.5v9.5H7zM13 7V3.5H4V13h3" />,
  folder: <path d="M2.5 5.5A1.5 1.5 0 0 1 4 4h3.5l1.8 2H16a1.5 1.5 0 0 1 1.5 1.5V15a1.5 1.5 0 0 1-1.5 1.5H4A1.5 1.5 0 0 1 2.5 15z" />,
  file: <path d="M5 2.5h6.5L15 6v11.5H5z M11.5 2.5V6H15" />,
  branch: <path d="M6 6.5v7M14.5 10c0 3-3 3.5-8.5 3.5M8 4.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM8 15.5a2 2 0 1 1-4 0 2 2 0 0 1 4 0zM16.5 8a2 2 0 1 1-4 0 2 2 0 0 1 4 0z" />,
  pull: <path d="M7 5a1.8 1.8 0 1 1-3.6 0A1.8 1.8 0 0 1 7 5zM7 15a1.8 1.8 0 1 1-3.6 0A1.8 1.8 0 0 1 7 15zM16.6 15a1.8 1.8 0 1 1-3.6 0 1.8 1.8 0 0 1 3.6 0zM5.2 6.8v6.4M14.8 13.2V8a3 3 0 0 0-3-3H10M11.8 3 10 5l1.8 2" />,
  commit: <path d="M13.5 10a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM1.5 10h5M13.5 10h5" />,
  clock: <path d="M17.5 10a7.5 7.5 0 1 1-15 0 7.5 7.5 0 0 1 15 0zM10 5.5V10l3 2" />,
  users: <path d="M10.5 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM2 16.5c.5-3 2.8-4.5 5.5-4.5s5 1.5 5.5 4.5M13 4.2a3 3 0 0 1 0 5.6M15 12.3c1.6.6 2.7 2 3 4.2" />,
  menu: <path d="M3 6h14M3 10h14M3 14h14" />,
  pin: <path d="M12.5 2.5l5 5L14 9l-3 3 .5 4-8-8 4 .5 3-3zM3 17l4-4" />,
  chev: <path d="m6 8 4 4 4-4" />,
  user: <path d="M13.5 7a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM3.5 17c.8-3.2 3.3-5 6.5-5s5.7 1.8 6.5 5" />,
  sun: <path d="M13 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM10 2v2M10 16v2M2 10h2M16 10h2M4.5 4.5 6 6M14 14l1.5 1.5M4.5 15.5 6 14M14 6l1.5-1.5" />,
  org: <path d="M3.5 17V4.5h8V17M11.5 8h5v9M2 17h16M6 7.5h2.5M6 10.5h2.5M6 13.5h2.5M14 11h.5M14 14h.5" />,
  term: <path d="M2.5 3.5h15v13h-15zM6 8l2.5 2L6 12M10.5 12.5H14" />,
};

export function Icon({ name }: { name: keyof typeof PATHS }) {
  return (
    <svg className="i" viewBox="0 0 20 20" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

const PALETTE = ["light-dark(#1a2c7f,#a5b4fc)", "light-dark(#7f1a1a,#fca5a5)", "light-dark(#2ba156,#86efac)", "light-dark(#b08d1c,#fcd34d)", "light-dark(#1f9cad,#67e8f9)", "light-dark(#7b1e51,#f9a8d4)", "light-dark(#2f1a7f,#c4b5fd)"];

/** A stable color per name, for repositories and people. */
export function colorOf(name: string) {
  let n = 0;
  for (const ch of name) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  return PALETTE[n % PALETTE.length]!;
}

export const vars = (v: Record<string, string | number>) => v as CSSProperties;

export function Av({ name, size = 32 }: { name: string; size?: number }) {
  return (
    <Avatar className="av" style={vars({ "--c": colorOf(name), width: size, height: size, fontSize: size < 30 ? 10 : 13 })}>
      <AvatarFallback>{(name.trim()[0] ?? "?").toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}

export function RoleTag({ role }: { role: string }) {
  return <Badge className={role === "owner" ? "solid" : undefined}>{role[0]!.toUpperCase() + role.slice(1)}</Badge>;
}

export function Note({ children }: { children: ReactNode }) {
  return (
    <Card>
      <CardContent className="note">{children}</CardContent>
    </Card>
  );
}
