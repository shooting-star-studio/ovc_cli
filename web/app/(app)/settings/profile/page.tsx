import type { Metadata } from "next";
import { api } from "@/lib/api";

export const metadata: Metadata = { title: "Profile" };

export default async function ProfilePage() {
  const me = await api.me();
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <div className="in form">
        <label>
          Username
          <input value={me.username} disabled readOnly />
          <small>It is part of every repository path and cannot change.</small>
        </label>
        <label>
          Email
          <input value={me.email} disabled readOnly />
        </label>
      </div>
    </div>
  );
}
