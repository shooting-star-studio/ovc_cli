import { Card, CardContent } from "@/components/ui/card";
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
          <h1>
            New <span className="grad">repository.</span>
          </h1>
        </div>
      </div>
      <Card>
        <CardContent className="pad">
          <NewRepoForm owner={me.username} />
        </CardContent>
      </Card>
    </div>
  );
}
