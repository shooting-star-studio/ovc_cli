import { SettingsTabs } from "@/components/app/SettingsTabs";
import { api } from "@/lib/api";

export default async function SettingsLayout({ children }: { children: React.ReactNode }) {
  const [me, tokens] = await Promise.all([api.me(), api.tokens()]);
  return (
    <>
      <div className="hello rise" style={{ marginBottom: 18 }}>
        <div>
          <span className="num">{me.username}</span>
          <h1>
            Settings<span className="grad">.</span>
          </h1>
        </div>
      </div>
      <SettingsTabs tokens={tokens.length} />
      {children}
    </>
  );
}
