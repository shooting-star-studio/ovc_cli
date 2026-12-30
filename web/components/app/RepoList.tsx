import Link from "next/link";
import { ago } from "@/components/ui";
import type { RepoData } from "@/lib/activity";
import { colorOf, vars } from "./bits";
import { PinButton } from "./buttons";
import { NewRepo } from "./NewRepo";

/** Repository rows: name, last changeset and pin. Used by the dashboard. */
export function RepoList({ data, me, pins }: { data: Pick<RepoData, "repo" | "log">[]; me: string; pins: string[] }) {
  return (
    <div className="rrows">
      {data.length === 0 && (
        <p className="note">
          You have no repositories yet.{" "}
          <NewRepo owner={me} className="link">
            Create one
          </NewRepo>
          .
        </p>
      )}
      {data.map(({ repo, log }) => (
        <div key={repo.id} className="rrow">
          <span className="dot" style={vars({ "--c": colorOf(repo.fullName) })} />
          <Link href={`/${repo.owner}/${repo.name}`}>
            <b>{repo.owner === me ? repo.name : repo.fullName}</b>
            <small>{log[0] ? `${log[0].message.split("\n")[0]} · ${ago(log[0].commitDate)}` : "Nothing pushed yet"}</small>
          </Link>
          <PinButton repo={repo.fullName} pinned={pins.includes(repo.fullName)} />
        </div>
      ))}
    </div>
  );
}
