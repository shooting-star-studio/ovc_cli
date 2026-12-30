import { SettingsTabs } from "@/components/app/SettingsTabs";
import { api } from "@/lib/api";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const tokens = await api.tokens();
  return (
    <>
      <div className="hello rise">
        <div>
          <h1>
            Settings<span className="grad">.</span>
          </h1>
        </div>
      </div>
      <div className="settings">
        <SettingsTabs tokens={tokens.length} />
        <div>{children}</div>
      </div>
    </>
  );
}
