import type { Metadata } from "next";
import Link from "next/link";
import { colorOf, Icon, RoleTag, vars } from "@/components/app/bits";
import { api } from "@/lib/api";

export const metadata: Metadata = { title: "Organizations" };

export default async function OrganizationsPage() {
  const orgs = await api.orgs();
  return (
    <>
      <div className="hello rise">
        <div>
          <h1>
            Your <span className="grad">organizations.</span>
          </h1>
        </div>
        <div className="acts">
          <Link className="pill fill" href="/organizations/new">
            <Icon name="plus" />
            New organization
          </Link>
        </div>
      </div>
      {orgs.length === 0 ? (
        <p className="note">You don&apos;t belong to any organization yet.</p>
      ) : (
        <div className="card">
          <div className="in">
            <div className="rrows">
              {orgs.map((o) => (
                <div key={o.id} className="rrow" style={{ gridTemplateColumns: "10px minmax(0,1fr) auto" }}>
                  <span className="dot" style={vars({ "--c": colorOf(o.name) })} />
                  <Link href={`/orgs/${o.name}`}>
                    <b>{o.displayName}</b>
                    <small>{o.name}</small>
                  </Link>
                  <RoleTag role={o.role} />
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
