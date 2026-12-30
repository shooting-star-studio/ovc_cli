import type { Metadata } from "next";
import { ThemeToggle } from "@/components/ThemeToggle";

export const metadata: Metadata = { title: "Appearance" };

export default function AppearancePage() {
  return (
    <div className="card" style={{ maxWidth: 720 }}>
      <div className="in form">
        <div>
          <b>Theme</b>
          <p className="sm mute">Applies to this browser. System follows your computer&apos;s setting.</p>
        </div>
        <ThemeToggle />
      </div>
    </div>
  );
}
