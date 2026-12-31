import type { Metadata } from "next";
import { cookies } from "next/headers";
import { Icon } from "@/components/app/bits";
import { NewRepo } from "@/components/app/NewRepo";
import { RepoBrowser, type RepoItem } from "@/components/app/RepoBrowser";
import { ago } from "@/components/ui";
import { perDay } from "@/lib/activity";
import { api } from "@/lib/api";
import { parsePins, PIN_COOKIE, pinnedFirst } from "@/lib/pins";

export const metadata: Metadata = { title: "Repositories" };

export default async function RepositoriesPage() {
  const [me, repos, jar, orgs] = await Promise.all([api.me(), api.repos(), cookies(), api.orgs()]);
  const pins = parsePins(jar.get(PIN_COOKIE)?.value);
  const now = Date.now();
  // shortcut: one request per repository, newest 200 changesets; add a summary endpoint when accounts hold many repositories.
  const items: RepoItem[] = await Promise.all(
    pinnedFirst(repos, pins).map(async (repo) => {
      const { changesets } = await api.changesets(repo.owner, repo.name, { branch: repo.defaultBranch, limit: 200 });
      const last = changesets[0];
      return {
        fullName: repo.fullName,
        label: repo.owner === me.username ? repo.name : repo.fullName,
        message: last?.message.split("\n")[0] ?? null,
        updated: last ? ago(last.commitDate) : null,
        counts: perDay(changesets.map((c) => c.commitDate), 90, now),
      };
    }),
  );

  return (
    <>
      <div className="hello rise">
        <div>
          <h1>
            Your <span className="grad">repositories.</span>
          </h1>
        </div>
        <div className="acts">
          <NewRepo owner={me.username} owners={orgs.map((o) => o.name)} className="pill fill">
            <Icon name="plus" />
            New repository
          </NewRepo>
        </div>
      </div>
      {repos.length === 0 ? <p className="note">You have no repositories yet.</p> : <RepoBrowser items={items} pins={pins} />}
    </>
  );
}
