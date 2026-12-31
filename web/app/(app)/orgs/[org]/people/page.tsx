import type { Metadata } from "next";
import { MembersManager } from "@/components/MembersManager";
import { api } from "@/lib/api";

type Props = { params: Promise<{ org: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `People · ${(await params).org}` };
}

export default async function OrgPeoplePage({ params }: Props) {
  const { org: name } = await params;
  const [me, org, members] = await Promise.all([api.me(), api.org(name), api.orgMembers(name)]);
  if (!org) return null; // the layout already answered 404
  return (
    <MembersManager
      owner={org.name}
      members={members}
      me={me.username}
      canManage={org.role === "owner"}
      canLeave
      apiPath={`/orgs/${encodeURIComponent(org.name)}/members`}
      roles={["member", "owner"]}
      help={
        <>
          <b>member</b>: {org.baseRole === "none" ? "only the repositories they are added to" : `${org.baseRole} access to every repository`}, and can create repositories ·{" "}
          <b>owner</b>: owner of every repository, and manages the organization.
        </>
      }
    />
  );
}
