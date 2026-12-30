// Dashboard numbers, derived from what the API already returns: changesets and members.
import type { Changeset, Member, Repo, Role } from "./types";

const DAY = 86_400_000;
const dayOf = (t: number) => Math.floor(t / DAY);

/** Changesets per UTC day for the last `days` days, oldest first; the last entry is today. */
export function perDay(isoDates: string[], days: number, now: number): number[] {
  const out = new Array<number>(days).fill(0);
  for (const d of isoDates) {
    const i = days - 1 - (dayOf(now) - dayOf(Date.parse(d)));
    if (i >= 0 && i < days) out[i]!++;
  }
  return out;
}

export interface RepoData {
  repo: Repo;
  log: Changeset[];
  members: Member[];
}

export type Activity = { at: string; who: string; repo: Repo } & (
  | { kind: "push" | "merge"; hash: string; title: string }
  | { kind: "join"; role: Role }
);

/** Newest first: changesets, merges, and people added after the repository was created. */
export function activity(data: RepoData[], limit: number): Activity[] {
  const out: Activity[] = [];
  for (const { repo, log, members } of data) {
    for (const c of log) {
      const kind = c.parents.length > 1 ? "merge" : "push";
      out.push({ kind, at: c.commitDate, who: c.author.name, repo, hash: c.hash, title: c.message.split("\n")[0]! });
    }
    for (const m of members) {
      if (m.username !== repo.owner) out.push({ kind: "join", at: m.addedAt, who: m.username, repo, role: m.role });
    }
  }
  return out.sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, limit);
}
