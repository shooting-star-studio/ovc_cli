import { cookies } from "next/headers";
import { Shell } from "@/components/app/Shell";
import { api } from "@/lib/api";
import { nunito, recursive } from "@/lib/fonts";
import { parsePins, PIN_COOKIE, pinnedFirst } from "@/lib/pins";
import "./app.css";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const [me, repos, jar] = await Promise.all([api.me(), api.repos(), cookies()]);
  const pins = parsePins(jar.get(PIN_COOKIE)?.value);
  return (
    <div className={`app ${nunito.variable} ${recursive.variable}`}>
      <Shell me={me} repos={pinnedFirst(repos, pins)} pins={pins}>
        {children}
      </Shell>
    </div>
  );
}
