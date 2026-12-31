import { notFound } from "next/navigation";
import { Badge } from "@/components/ui/badge";
import { colorOf, Icon, vars } from "@/components/app/bits";
import { NewRepo } from "@/components/app/NewRepo";
import { OrgTabs } from "@/components/app/OrgTabs";
import { api } from "@/lib/api";

export default async function OrgLayout({ children, params }: { children: React.ReactNode; params: Promise<{ org: string }> }) {
  const { org: name } = await params;
  const org = await api.org(name);
  if (!org) notFound();
  const [me, repos, members, orgs] = await Promise.all([api.me(), api.repos(), api.orgMembers(org.name), api.orgs()]);
  const base = `/orgs/${org.name}`;
  return (
    <>
      <div className="rhead rise" style={vars({ "--c": colorOf(org.name) })}>
        <span className="big">
          <Icon name="org" />
        </span>
        <div>
          <h1>
            <span>{org.displayName}</span>
            <Badge className={org.role === "owner" ? "solid" : undefined}>{org.role === "owner" ? "Owner" : "Member"}</Badge>
          </h1>
          <small className="dim">{org.name}</small>
        </div>
        <div className="acts">
          <NewRepo owner={me.username} owners={orgs.map((o) => o.name)} initialOwner={org.name} className="pill fill">
            <Icon name="plus" />
            New repository
          </NewRepo>
        </div>
      </div>
      <OrgTabs base={base} repos={repos.filter((r) => r.owner === org.name).length} people={members.length} owner={org.role === "owner"} />
      {children}
    </>
  );
}
