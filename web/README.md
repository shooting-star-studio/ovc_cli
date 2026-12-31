# ovc web

Next.js (App Router, TypeScript, Tailwind) front end for ovc: sign up and sign in, repositories,
changeset history, diffs, file browser, repository members and access tokens.

```
Browser ──► web (this app) ──/api/* proxy, inside the cluster──► ovc api ──► MongoDB / MinIO
ovc CLI / daemon ─────────────────────────────────────────────► ovc api   (with an access token)
```

The browser only ever talks to this app. It holds one HttpOnly cookie, `ovc_session`; the app turns
it into `Authorization: Session <sid>` when it calls `ovc api`. No API token or session id reaches
browser JavaScript, and the API needs no CORS.

## Run it

```bash
npm ci
npm run dev:mock          # OVC_API_MOCK=1, http://localhost:3000, no API needed
```

Mock accounts: `demo` / `demo1234` (owns `demo/demo` and `demo/website`, write access to
`alice/shared`) and `alice` / `alice1234`. Signing up creates more. Mock state lives in memory and
resets when the server restarts.

Against a real API:

```bash
OVC_API_INTERNAL_URL=http://localhost:3000 PORT=3001 npm run dev
```

Build and image:

```bash
npm run build             # .next/standalone/server.js
docker build -f Dockerfile.web -t ovc-web .   # from the repo root
```

The image runs `node server.js` as the `node` user (uid 1000) on port 3000. `GET /healthz`
answers `{"ok":true}` without calling the API, for Kubernetes probes.

## Environment

| Variable | Default | Meaning |
|---|---|---|
| `OVC_API_INTERNAL_URL` | `http://localhost:3000` | Where the server reaches `ovc api`, e.g. `http://ovc-api:3000` in the cluster. Never sent to the browser. |
| `OVC_PROXY_SECRET` | unset | Shared secret sent as `X-OVC-Proxy-Secret` on every API call. Must equal the API's `OVC_PROXY_SECRET`; when the API has one set, it ignores `Authorization: Session` without it. Keep it in a Secret, not in the image. |
| `OVC_PUBLIC_API_URL` | `https://ovc-api.shootingstarslab.tech` | API URL shown in the `ovc login …` / `ovc clone …` hints, e.g. `https://ovc-api-dev.shootingstarslab.tech`. |
| `OVC_INSTALL_URL` | `https://ovc.shootingstarslab.tech` | Domain shown in the install hints. |
| `OVC_API_MOCK` | unset | `1` serves every API call from the in-memory fixtures in `lib/mock.ts`. The mock also honours `OVC_PROXY_SECRET`, and `OVC_SIGNUP=closed` to try the closed-signup error. |
| `OVC_COOKIE_SECURE` | `Secure` in production | `0` drops the `Secure` flag, for a production build served over plain http on a non-localhost host. |
| `PORT`, `HOSTNAME` | `3000`, `0.0.0.0` (image) | Standard Next.js standalone server settings. |

## How requests flow

| Piece | File | What it does |
|---|---|---|
| Auth gate | `proxy.ts` | Next.js 16 renamed `middleware.ts` to `proxy.ts`; same role. No `ovc_session` cookie → redirect to `/login?next=…` (API paths get a 401). `/login`, `/signup`, `/healthz` stay public. Builds the redirect from `X-Forwarded-Proto` / `X-Forwarded-Host` so it keeps the public https host behind the ingress. |
| Sign in / up | `app/api/auth/{login,signup}/route.ts` | Call `POST /auth/login` or `/auth/signup` with the browser's address as `CF-Connecting-IP` (login lockouts are per IP), take `session.sid` from the reply and set `ovc_session` (HttpOnly, Secure, SameSite=Lax, 14 days). The browser gets `{ user }` only. |
| Sign out | `app/api/auth/logout/route.ts` | `POST /auth/logout` on the API, clear the cookie, 303 to `/login`. A plain HTML form, no JavaScript needed. |
| Proxy | `app/api/[...path]/route.ts` | `/api/<path>?<query>` → `${OVC_API_INTERNAL_URL}/<path>?<query>` with `Authorization: Session <sid>`, `X-OVC-Proxy-Secret` and `CF-Connecting-IP`; status, body and content type pass through, `Set-Cookie` from the API is dropped. Refuses `auth/login|signup|logout` (handled above) and cross-origin writes. |
| Server Components | `lib/api.ts` | Same `callApi()` as the proxy, called directly (no extra HTTP hop), then turned into page shapes. A 401 redirects to `/login`, a 404 (also "no access") shows the not-found page. |
| Browser calls | `lib/client.ts` | `fetch("/api/…")` from client components (forms for repos, tokens, members). |

The browser's address is the incoming `CF-Connecting-IP`, else the first `X-Forwarded-For` entry.

Pages: `/signup`, `/login`, `/` (landing page), `/dashboard` (my repositories), `/new`, `/<owner>/<repo>` (files and
README), `/<owner>/<repo>/history` (`?branch=`, `?limit=` for "Show more", `?c=` selected changeset), `/<owner>/<repo>/branches`, `/<owner>/<repo>/changeset/<hash>`,
`/<owner>/<repo>/tree/<rev>/<path…>` (`rev` is a branch or changeset hash; `path` optional),
`/<owner>/<repo>/settings` (members and deletion), `/<owner>/<repo>/settings/secrets` (secrets and variables), `/<owner>/<repo>/settings` (delete), `/settings/profile`, `/settings/tokens`, `/organizations/new`, `/orgs/<org>` (its repositories), `/orgs/<org>/people`, `/orgs/<org>/settings`.

## API contract

These are the routes of `ovc api` the web uses, as implemented in `server/src/auth/routes.ts`,
`server/src/auth/service.ts` and `server/src/index.ts`. TypeScript shapes are in `lib/types.ts`;
`lib/mock.ts` answers with the same shapes and statuses. Errors are `{ "error": string }` with
400 / 401 / 403 / 404 / 409 / 429; 404 also means "no access". Dates in account routes are ISO
strings; changeset dates are milliseconds.

### Accounts

| Request | Response |
|---|---|
| `POST /auth/signup {username, email, password}` | `201 {user, session: {sid, expiresAt}}`; 400 invalid, 409 taken, 403 when signup is closed ("ask an administrator") |
| `POST /auth/login {username (or email), password}` | `200 {user, session: {sid, expiresAt}}`; 401 wrong, 429 locked out |
| `POST /auth/logout` | `200 {ok: true}` |
| `GET /auth/me` | `200 {user, via: "session"\|"token", token?: {name, expiresAt}}` |

`user = {id, username, email, createdAt}`. Usernames: lowercase `a-z0-9-`, 1–39 characters;
passwords at least 8. The API reserves the web's top-level paths (`settings`, `new`, `login`, …)
as usernames.

### Access tokens (web session only; a token gets 403)

| Request | Response |
|---|---|
| `GET /tokens` | `200 {tokens: Token[]}`, newest first |
| `POST /tokens {name, expiresInDays: 1..366 \| null, scopes: [{repo: "owner/name" \| "*", perm: "read"\|"write"}]}` | `201 {token: "ovc_pat_…", ...Token}`; the secret is in `token`, returned once |
| `DELETE /tokens/:id` | `200 {ok: true}`; 404 if not the caller's |

`Token = {id, name, hint: "ovc_pat_abcd", scopes: [{repo, perm}], expiresAt|null, lastUsedAt|null, createdAt}`.
The form offers 7 / 30 / 90 days or no expiry.

### Repositories and members

| Request | Response |
|---|---|
| `GET /repos` | `200 {repos: (Repo & {role})[]}` |
| `POST /repos {name, owner?}` | `201 Repo & {role: "owner"}` (empty: the repo page shows the first-push commands); `owner` is the caller (default) or an organization they belong to, else 404; 400 bad name, 409 exists |
| `GET /repos/:owner/:repo` | `200 Repo & {role}` |
| `GET /repos/:owner/:repo/members` | `200 {members: [{username, role, addedAt}]}` |
| `POST /repos/:owner/:repo/members {username, role}` | `200 {username, role}` (owner; adds or changes); 404 unknown user, 400 if it would leave no owner |
| `DELETE /repos/:owner/:repo/members/:username` | `200 {ok: true}` (owner); 400 if it would leave no owner |
| `GET /repos/:owner/:repo/secrets` | `{secrets: [{name, createdAt, updatedAt}]}`; values are never returned |
| `PUT /repos/:owner/:repo/secrets/:name {value}` | `200 {name}` (adds or replaces); 503 without `OVC_SECRETS_KEY` |
| `DELETE /repos/:owner/:repo/secrets/:name` | `200 {ok: true}` |
| `GET /repos/:owner/:repo/variables` | `{variables: [{name, value, createdAt, updatedAt}]}` |
| `PUT /repos/:owner/:repo/variables/:name {value}` | `200 {name, value}` (adds or replaces) |
| `DELETE /repos/:owner/:repo/variables/:name` | `200 {ok: true}` |
| (secrets and variables) | owner and web session only; names ignore case, like GitHub's, and keep the spelling last saved; values up to 48 KB |
| `GET /repos/:owner/:repo/compare?base=&head=` | `{ahead, commits, files, summary, conflicts: [{path, kind}]}`: what `head` would bring into `base` |
| `GET /repos/:owner/:repo/pulls?state=open\|closed` | `{pulls, counts: {open, closed}}`; closed includes merged |
| `POST /repos/:owner/:repo/pulls {title, body?, base, head}` | `201` the pull request; 400 nothing to merge, 409 one is already open |
| `GET /repos/:owner/:repo/pulls/:number` | `{pull, comments, commits, files, summary, mergeable, conflicts, headSha, canMerge, canClose}` |
| `PATCH /repos/:owner/:repo/pulls/:number {title?, body?, state?}` | edit, close or reopen (writer or author) |
| `POST /repos/:owner/:repo/pulls/:number/comments {body}` | `201 {id}` |
| `POST /repos/:owner/:repo/pulls/:number/merge {head}` | `200 {commit}` (writer); `head` is the reviewed `headSha`; 409 conflicts or new commits |
| (pull requests) | read access may view, open and comment; changes need a web session |
| `GET /orgs` | `{orgs: [{id, name, displayName, baseRole, createdAt, role}]}`: the caller's organizations; `role` is `member` or `owner` |
| `POST /orgs {name, displayName?}` | `201` the organization, caller as owner; 400 invalid, 409 when a user or organization has the name |
| `GET /orgs/:org` | the organization; 404 unless the caller is a member |
| `PATCH /orgs/:org {displayName?, baseRole?}` | the organization (owner); `baseRole` is `none`, `read` or `write` |
| `DELETE /orgs/:org` | `200 {ok: true}` (owner); 400 while it owns repositories |
| `GET /orgs/:org/members` | `{members: [{username, role, addedAt}]}` |
| `POST /orgs/:org/members {username, role}` | adds or changes a member (owner); 400 if it would leave no owner |
| `DELETE /orgs/:org/members/:username` | `200 {ok: true}` (owner, or the member themself); 400 if it would leave no owner |

`Repo = {id, owner, name, fullName, defaultBranch, createdAt}`; `role` is the caller's
(`read` / `write` / `owner`).

### History (read access), under `/:owner/:repo/api/`

| Request | Response |
|---|---|
| `GET commits?branch=&limit=` | `200 {commits: [Commit & {branches[], isHead}], currentBranch}`: first-parent log, newest first |
| `GET diff?commit=<rev>` | `200 {commit, summary: {filesCount, additions, deletions}, files: [{path, status: "ADDED"\|"DELETED"\|"MODIFIED"\|"TYPE_CHANGED", oldBlobHash, newBlobHash, additions, deletions, hunks: [{type: "add"\|"del"\|"same", text}]}]}` |
| `GET tree?rev=<rev>` | `200 {rootHash, baseTreeHash, tree: {name, type, hash, size?, status?, oldHash?, children[]}, summary}`: the whole tree, recursively |
| `GET objects/<hash>` | raw bytes (file contents) |

`Commit = {hash, type: "changeset", version: 2, treeHash, parents[], author {name, email}, authorDate, committer, commitDate, message, fileChanges: [{path, status: "A"|"M"|"D"|"R", oldHash, newHash, mode, oldPath?}] | null}`;
`fileChanges` is null for old v1 commits.

How the pages use them (`lib/api.ts`):

- **History** asks `commits` with `limit` 30, 60, … ("Show more"); there is no cursor.
- **Branches**: there is no branch listing, so the picker offers the branches named on the loaded
  changesets plus the current one. A branch whose head is not in that log only shows when its URL
  is opened directly (`?branch=` or `/tree/<branch>`).
- **Changeset** shows the recorded `fileChanges` (with renames) when present, and the per-file
  diff from `diff`, where a rename is a delete plus an add. Diffs are cut at 3000 lines per file;
  a file with NUL or replacement characters is treated as binary.
- **Files** loads `tree` once per page view and walks to the path; a file's text comes from
  `objects/<hash>` (not shown above 1 MB or when it contains NUL bytes). An empty branch (no
  commits) shows an empty state.

Things that would make the web lighter, if the API adds them: `GET …/api/branches`, a cursor for
`commits`, and `tree?rev=&path=` returning one level.
