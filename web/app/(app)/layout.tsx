import Link from "next/link";
import { Logo } from "@/components/Logo";
import { Avatar } from "@/components/ui";
import { api } from "@/lib/api";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const me = await api.me();
  return (
    <div className="min-h-screen">
      <header className="border-b border-slate-800 bg-black/90 backdrop-blur sticky top-0 z-10">
        <div className="max-w-6xl mx-auto px-4 sm:px-8 h-16 flex items-center justify-between gap-4 text-xs font-bold uppercase tracking-[0.12em]">
          <div className="flex items-center gap-10">
            <Logo />
            <nav className="hidden sm:flex items-center gap-8 text-slate-300">
              <Link href="/" className="hover:text-white">
                Repositories
              </Link>
              <Link href="/settings/tokens" className="hover:text-white">
                Access tokens
              </Link>
            </nav>
          </div>
          <div className="flex items-center gap-5">
            <Link href="/new" className="text-slate-300 hover:text-white">
              + New
            </Link>
            <span className="flex items-center gap-2 text-slate-300 normal-case tracking-normal font-medium" title={me.email}>
              <Avatar name={me.username} size={6} />
              <span className="hidden sm:inline">{me.username}</span>
            </span>
            <form action="/api/auth/logout" method="post">
              <button type="submit" className="uppercase tracking-[0.12em] text-slate-400 hover:text-white">
                Sign out
              </button>
            </form>
          </div>
        </div>
      </header>
      <main className="max-w-6xl mx-auto px-4 sm:px-8 py-10">{children}</main>
    </div>
  );
}
