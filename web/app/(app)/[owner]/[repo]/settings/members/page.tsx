import { redirect } from "next/navigation";

// Members now live on the Settings tab; old links still work.
export default async function MembersPage({ params }: { params: Promise<{ owner: string; repo: string }> }) {
  const { owner, repo } = await params;
  redirect(`/${owner}/${repo}/settings`);
}
