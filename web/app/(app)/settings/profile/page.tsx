import { Input } from "@/components/ui/input";
import type { Metadata } from "next";
import { api } from "@/lib/api";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const me = await api.me();
  return (
    <div className="flat form" style={{ maxWidth: 720 }}>
      <div className="fields">
        <label>
          Username
          <Input value={me.username} disabled readOnly />
          <small>It is part of every repository path and cannot change.</small>
        </label>
        <label>
          Email
          <Input value={me.email} disabled readOnly />
        </label>
      </div>
    </div>
  );
}
