/** One file of a commit, as the CLI hands it to the daemon at clone time. */
export interface TreeEntry {
  path: string;
  size: number;
  mode: number;
  blobId: string;
}

/** The account and token behind `token`, as GET /auth/me reports them. Fetched by sync.whoami. */
export type Me = { user: { username: string }; token?: { name: string; expiresAt: string | null } };
