import { Card, CardContent } from "@/components/ui/card";
import Link from "next/link";
import { When } from "@/components/ui";
import type { Changeset } from "@/lib/types";
import { Av } from "./bits";

export function ChangesetList({ base, changesets }: { base: string; changesets: Changeset[] }) {
  return (
    <Card>
      <CardContent>
        <ol className="glist">
          {changesets.map((c) => (
            <li key={c.hash}>
              <Link href={`${base}/changeset/${c.hash}`}>
                <Av name={c.author.name} />
                <div>
                  <b>{c.message.split("\n")[0]}</b>
                  <small>
                    <span>
                      {c.author.name} · <When iso={c.commitDate} />
                    </span>
                  </small>
                </div>
                <code>{c.hash.slice(0, 7)}</code>
              </Link>
            </li>
          ))}
        </ol>
      </CardContent>
    </Card>
  );
}
