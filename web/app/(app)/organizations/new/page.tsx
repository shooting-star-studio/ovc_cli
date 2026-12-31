import type { Metadata } from "next";
import { Card, CardContent } from "@/components/ui/card";
import { NewOrgForm } from "@/components/NewOrgForm";

export const metadata: Metadata = { title: "New organization" };

export default function NewOrgPage() {
  return (
    <div style={{ maxWidth: 720 }}>
      <div className="hello rise">
        <div>
          <h1>
            New <span className="grad">organization.</span>
          </h1>
          <p>Repositories owned by a team instead of one person. You will be its first owner.</p>
        </div>
      </div>
      <Card>
        <CardContent className="pad">
          <NewOrgForm />
        </CardContent>
      </Card>
    </div>
  );
}
