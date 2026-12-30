import { cookies } from "next/headers";
import Link from "next/link";
import { Av, colorOf, Icon, RoleTag, vars } from "@/components/app/bits";
import { PinButton } from "@/components/app/buttons";
import { Chart, Greeting } from "@/components/app/Dashboard";
import { ago, When } from "@/components/ui";
import { activity, perDay, type RepoData } from "@/lib/activity";
import { api } from "@/lib/api";
import { parsePins, PIN_COOKIE, pinnedFirst } from "@/lib/pins";

/** shortcut: two requests per repository and the newest RECENT changesets of each default branch; add a summary endpoint to the API when accounts hold many repositories. */
const RECENT = 200;

export default async function DashboardPage() {
  const [me, repos, jar] = await Promise.all([api.me(), api.repos(), cookies()]);
  const pins = parsePins(jar.get(PIN_COOKIE)?.value);
  const data: RepoData[] = await Promise.all(
    pinnedFirst(repos, pins).map(async (repo) => {
      const [list, members] = await Promise.all([
        api.changesets(repo.owner, repo.name, { branch: repo.defaultBranch, limit: RECENT }),
        api.members(repo.owner, repo.name),
      ]);
      return { repo, log: list.changesets, members };
    }),
  );
  const now = Date.now();
  const all = data.flatMap((d) => d.log);
  const dates = all.map((c) => c.commitDate);
  const fortnight = perDay(dates, 14, now);
  const sum = (a: number[]) => a.reduce((n, x) => n + x, 0);
  const week = sum(fortnight.slice(7));
  const before = sum(fortnight.slice(0, 7));
  const mine = sum(perDay(all.filter((c) => c.author.email === me.email || c.author.name === me.username).map((c) => c.commitDate), 7, now));
  const people = new Set(data.flatMap((d) => d.members.map((m) => m.username)));
  people.delete(me.username);
  const feed = activity(data, 6);

  return (
    <>
      <div className="hello rise">
        <div>
          <span className="num">{new Date(now).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", " ·")}</span>
          <h1>
            <Greeting /> <span className="grad">{me.username}.</span>
          </h1>
          <p>
            You pushed {mine} changeset{mine === 1 ? "" : "s"} this week.
          </p>
        </div>
        <div className="acts">
          <Link className="pill fill" href="/new">
            <Icon name="plus" />
            New repository
          </Link>
        </div>
      </div>

      <div className="strip rise" style={vars({ "--k": 1 })}>
        <div>
          <span>Repositories</span>
          <b>{repos.length}</b>
        </div>
        <div>
          <span>Changesets this week</span>
          <b>{week}</b>
          {before > 0 && week !== before && (
            <em style={week < before ? { color: "var(--r)" } : undefined}>
              {week > before ? "↑" : "↓"} {Math.round((Math.abs(week - before) / before) * 100)}%
            </em>
          )}
        </div>
        <div>
          <span>Collaborators</span>
          <b>{people.size}</b>
        </div>
      </div>

      <div className="dgrid">
        <div className="stack-y">
          <div className="card chart rise" style={vars({ "--k": 2 })}>
            <div className="in">
              <Chart counts={perDay(dates, 30, now)} now={now} />
            </div>
          </div>
          <div className="card rise" style={vars({ "--k": 3 })}>
            <div className="in">
              <div className="fhead">
                <b>Repositories</b>
                <span className="end">pinned first</span>
              </div>
              <div className="rrows">
                {data.length === 0 && (
                  <p className="note">
                    You have no repositories yet. <Link href="/new">Create one</Link>.
                  </p>
                )}
                {data.map(({ repo, log }) => (
                  <div key={repo.id} className="rrow">
                    <span className="dot" style={vars({ "--c": colorOf(repo.fullName) })} />
                    <Link href={`/${repo.owner}/${repo.name}`}>
                      <b>{repo.owner === me.username ? repo.name : repo.fullName}</b>
                      <small>{log[0] ? `${log[0].message.split("\n")[0]} · ${ago(log[0].commitDate)}` : "Nothing pushed yet"}</small>
                    </Link>
                    <RoleTag role={repo.role} />
                    <PinButton repo={repo.fullName} pinned={pins.includes(repo.fullName)} />
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div className="card rise" style={vars({ "--k": 4 })}>
          <div className="in">
            <div className="fhead">
              <b>Activity</b>
            </div>
            {feed.length === 0 ? (
              <p className="note">Nothing has happened yet.</p>
            ) : (
              <ol className="feed">
                {feed.map((e, i) => {
                  const base = `/${e.repo.owner}/${e.repo.name}`;
                  const name = (
                    <Link href={base}>
                      <b>{e.repo.name}</b>
                    </Link>
                  );
                  return (
                    <li key={i}>
                      <Av name={e.who} />
                      <div>
                        <p>
                          <b>{e.who}</b>{" "}
                          {e.kind === "join" ? (
                            <>
                              joined {name} with {e.role} access
                            </>
                          ) : (
                            <>
                              {e.kind === "merge" ? "merged" : "pushed"}{" "}
                              <Link href={`${base}/changeset/${e.hash}`}>
                                <code>{e.hash.slice(0, 7)}</code>
                              </Link>{" "}
                              {e.kind === "merge" ? "in" : "to"} {name}: {e.title}
                            </>
                          )}
                        </p>
                        <small>
                          <When iso={e.at} />
                        </small>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}
          </div>
        </div>
      </div>
    </>
  );
}
