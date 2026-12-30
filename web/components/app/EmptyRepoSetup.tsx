import { Card, CardContent } from "@/components/ui/card";
import Link from "next/link";
import { CopyField } from "@/components/CopyField";

/**
 * An empty repository can't be cloned yet (a mount needs a first changeset), so show how to
 * create README.md in a new folder and push it; after that `ovc clone` works.
 */
export function EmptyRepoSetup({ apiUrl, owner, name }: { apiUrl: string; owner: string; name: string }) {
  const url = `${apiUrl}/${owner}/${name}`;
  const firstPush = [
    `mkdir ${name} && cd ${name}`,
    `ovc init`,
    `ovc remote add origin ${url}`,
    `echo "# ${name}" > README.md`,
    `ovc add README.md`,
    `ovc commit -m "first commit"`,
    `ovc push`,
  ].join("\n");
  return (
    <Card>
      <CardContent className="pad stack-y">
        <div>
          <h3>This repository is empty</h3>
          <p className="mute sm">Push a first changeset with a README.md. After that the repository can be cloned.</p>
        </div>
        <p className="sm mute">
          1. Sign in once with an{" "}
          <Link href="/settings/tokens">
            <b>access token</b>
          </Link>{" "}
          (Read &amp; write):
        </p>
        <CopyField value={`ovc login ${apiUrl}`} />
        <p className="sm mute">2. Create README.md and push it:</p>
        <CopyField value={firstPush} highlight />
        <p className="sm mute">3. Reload this page, then clone it anywhere:</p>
        <CopyField value={`ovc clone ${url}`} />
      </CardContent>
    </Card>
  );
}
