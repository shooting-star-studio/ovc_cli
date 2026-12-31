"use client";

import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { repoApiPath, request } from "@/lib/client";
import { Av, RoleTag } from "./app/bits";
import { When } from "./ui";

const REPO_ROLES = ["read", "write", "owner"];
const REPO_HELP = (
  <>
    <b>read</b>: clone and pull · <b>write</b>: also push · <b>owner</b>: also manage members.
  </>
);

/**
 * Members of a repository, or of an organization when `apiPath`, `roles` and `help` say so.
 * Owners add, change and remove members; with `canLeave`, anyone can remove themself.
 */
export function MembersManager({
  owner,
  repo,
  members,
  me,
  canManage,
  canLeave = canManage,
  apiPath,
  roles = REPO_ROLES,
  help = REPO_HELP,
  intro,
}: {
  owner: string;
  /** omitted for an organization */
  repo?: string;
  members: { username: string; role: string; addedAt: string }[];
  me: string;
  canManage: boolean;
  canLeave?: boolean;
  apiPath?: string;
  roles?: string[];
  help?: ReactNode;
  intro?: ReactNode;
}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [role, setRole] = useState(roles[0]!);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const path = apiPath ?? `${repoApiPath(owner, repo!)}/members`;
  const where = repo ? `${owner}/${repo}` : owner;

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key);
    setError("");
    try {
      await fn();
      router.refresh();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="stack-y" style={{ maxWidth: 880 }}>
      {error && <p className="err" role="alert">{error}</p>}
      {intro}
      <div className="flat">
        <div>
          {canManage && (
            <form
              className="newtok"
              onSubmit={(e) => {
                e.preventDefault();
                run("add", async () => {
                  await request("POST", path, { username: username.trim(), role });
                  setUsername("");
                });
              }}
            >
              <label className="grow">
                Add a member
                <Input value={username} onChange={(e) => setUsername(e.target.value)} required placeholder="username" aria-label="Username" />
              </label>
              <Select value={role} onValueChange={setRole}>
                <SelectTrigger className="sel" aria-label="Role" />
                <SelectContent>
                  {roles.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button type="submit" disabled={busy === "add"} variant="fill">
                {busy === "add" ? "Adding…" : "Add"}
              </Button>
              <small className="dim" style={{ width: "100%" }}>
                {help}
              </small>
            </form>
          )}
          <div className="tlist">
            {members.map((m) => (
              <div key={m.username} className="tok">
                <Av name={m.username} size={42} />
                <div>
                  <b>
                    {m.username}
                    {m.username === me && <span className="dim"> (you)</span>}
                  </b>
                  <small>
                    Added <When iso={m.addedAt} />
                  </small>
                </div>
                {canManage ? (
                  <>
                    <Select value={m.role} disabled={busy !== null} onValueChange={(v) => run(`role:${m.username}`, () => request("POST", path, { username: m.username, role: v }))}>
                      <SelectTrigger className="sel" aria-label={`Role of ${m.username}`} />
                      <SelectContent>
                  {roles.map((r) => (
                    <SelectItem key={r} value={r}>
                      {r}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
                    <button
                      type="button"
                      disabled={busy !== null}
                      onClick={() => {
                        const self = m.username === me;
                        if (!confirm(self ? `Leave ${where}? You will lose access.` : `Remove ${m.username} from ${where}?`)) return;
                        run(`del:${m.username}`, async () => {
                          await request("DELETE", `${path}/${encodeURIComponent(m.username)}`);
                          if (self) window.location.assign("/dashboard");
                        });
                      }}
                      className="rev"
                    >
                      {busy === `del:${m.username}` ? "Removing…" : "Remove"}
                    </button>
                  </>
                ) : (
                  <>
                    {canLeave && m.username === me ? <RoleTag role={m.role} /> : <span />}
                    {canLeave && m.username === me ? (
                      <button
                        type="button"
                        disabled={busy !== null}
                        className="rev"
                        onClick={() => {
                          if (!confirm(`Leave ${where}? You will lose access.`)) return;
                          run("leave", async () => {
                            await request("DELETE", `${path}/${encodeURIComponent(me)}`);
                            window.location.assign("/dashboard");
                          });
                        }}
                      >
                        {busy === "leave" ? "Leaving…" : "Leave"}
                      </button>
                    ) : (
                      <RoleTag role={m.role} />
                    )}
                  </>
                )}
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
