import { authHeaders, httpFailure } from "./auth-token.ts";

/** One file of a commit, as the CLI hands it to the daemon at clone time. */
export interface TreeEntry {
  path: string;
  size: number;
  mode: number;
  blobId: string;
}

/**
 * Fetches one blob by hash from the ovc server. `remote` is the repository URL, e.g.
 * https://ovc-api.example/<owner>/<repo>: the path is appended, so the repository prefix is kept
 * (`new URL("/api/…", remote)` used to drop it).
 */
export async function fetchBlob(remote: string, blobId: string): Promise<Buffer> {
  const res = await fetch(`${remote.replace(/\/+$/, "")}/api/objects/${blobId}`, { headers: authHeaders(remote) });
  if (!res.ok) throw httpFailure(`fetchBlob ${blobId}`, remote, res.status);
  return Buffer.from(await res.arrayBuffer());
}

/** The account and token behind `token`, as GET /auth/me reports them. */
export type Me = { user: { username: string }; token?: { name: string; expiresAt: string | null } };

/** Asks `origin`'s server who `token` belongs to: `ovc login` checks a token with this before saving it. */
export async function whoami(origin: string, token: string): Promise<Me> {
  const res = await fetch(`${origin}/auth/me`, { headers: { Authorization: `Bearer ${token}` } });
  if (res.status === 401) throw new Error("the server rejected this token (wrong, expired or revoked)");
  if (!res.ok) throw new Error(`${origin}/auth/me failed: HTTP ${res.status}; is this an ovc server?`);
  return (await res.json()) as Me;
}
