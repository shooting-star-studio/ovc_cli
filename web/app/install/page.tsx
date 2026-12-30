import type { Metadata } from "next";
import { headers } from "next/headers";
import { Logo } from "@/components/Logo";
import { InstallTabs, type Platform } from "@/components/InstallTabs";
import { installUrl } from "@/lib/config";

export const metadata: Metadata = { title: "Install" };
export const dynamic = "force-dynamic"; // the command depends on who asks

/** Windows gets the PowerShell command; everything else (macOS, Linux, unknown) gets curl. */
function detect(ua: string, platformHint: string): Platform {
  const s = `${platformHint} ${ua}`.toLowerCase();
  return /windows|win32|win64/.test(s) ? "windows" : "unix";
}

export default async function InstallPage() {
  const h = await headers();
  // Sec-CH-UA-Platform is sent by Chromium browsers, e.g. "Windows"; the User-Agent covers the rest
  const initial = detect(h.get("user-agent") ?? "", h.get("sec-ch-ua-platform") ?? "");
  const base = installUrl();
  return (
    <main className="min-h-screen flex flex-col items-center justify-center p-6 gap-6">
      <Logo />
      <div className="w-full max-w-2xl flex flex-col gap-4">
        <div className="text-center">
          <h1 className="text-3xl sm:text-5xl font-extrabold">Install ovc</h1>
          <p className="mt-1 text-sm text-slate-400">
            Paste this in a terminal. Run it again to upgrade.
          </p>
        </div>
        <InstallTabs
          initial={initial}
          commands={{
            unix: `curl -fsSL ${base}/install.sh | sh`,
            windows: `irm ${base}/install.ps1 | iex`,
          }}
        />
        <p className="text-xs text-slate-500 text-center">
          The script downloads the latest release, checks its checksum, installs the file system driver ovc needs
          (macFUSE, libfuse or WinFsp) if it&apos;s missing, and puts <code className="font-mono">ovc</code> on your PATH.
          Read it first:{" "}
          <a href={`${base}/install.sh`} className="text-sky-400 hover:underline">install.sh</a> ·{" "}
          <a href={`${base}/install.ps1`} className="text-sky-400 hover:underline">install.ps1</a>
        </p>
      </div>
    </main>
  );
}
