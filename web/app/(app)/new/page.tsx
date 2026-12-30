import type { Metadata } from "next";
import { NewRepoForm } from "@/components/NewRepoForm";
import { api } from "@/lib/api";

export const metadata: Metadata = { title: "New repository" };

export default async function NewRepoPage() {
  const me = await api.me();
  return (
    <div style={{ maxWidth: 720 }}>
      <div className="hello rise">
        <div>
          <span className="num">{me.username}</span>
          <h1>
            New <span className="grad">repository.</span>
          </h1>
        </div>
      </div>
      <NewRepoForm owner={me.username} />
    </div>
  );
}
