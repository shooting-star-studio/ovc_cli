"use client";

import { Select, SelectContent, SelectItem, SelectTrigger } from "@/components/ui/select";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { repoApiPath, request } from "@/lib/client";
import type { Member, Role } from "@/lib/types";
import { Av, RoleTag } from "./app/bits";
import { When } from "./ui";

const ROLES: Role[] = ["read", "write", "owner"];

export function MembersManager({
  owner,
  repo,
  members,
  me,
  canManage,
}: {
  owner: string;
  repo: string;
  members: Member[];
  me: string;
  canManage: boolean;
}) {
  const router = useRouter();
  const [username, setUsername] = useState("");
  const [role, setRole] = useState<Role>("read");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const path = `${repoApiPath(owner, repo)}/members`;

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
              <Select value={role} onValueChange={(v) => setRole(v as Role)}>
                <SelectTrigger className="sel" aria-label="Role" />
                <SelectContent>
                  {ROLES.map((r) => (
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
                <b>read</b>: clone and pull · <b>write</b>: also push · <b>owner</b>: also manage members.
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
                  {ROLES.map((r) => (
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
                        if (!confirm(self ? `Leave ${owner}/${repo}? You will lose access.` : `Remove ${m.username} from ${owner}/${repo}?`)) return;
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
                    <span />
                    <RoleTag role={m.role} />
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
