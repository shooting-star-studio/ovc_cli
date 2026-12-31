import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { OrgSettings } from "@/components/OrgSettings";
import { api } from "@/lib/api";

type Props = { params: Promise<{ org: string }> };

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  return { title: `Settings · ${(await params).org}` };
}

export default async function OrgSettingsPage({ params }: Props) {
  const { org: name } = await params;
  const [org, repos] = await Promise.all([api.org(name), api.repos()]);
  if (!org || org.role !== "owner") notFound();
  // owners see every repository of the organization, so this count is complete
  return <OrgSettings org={org} repoCount={repos.filter((r) => r.owner === org.name).length} />;
}
