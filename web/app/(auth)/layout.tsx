import { LogoMark } from "@/components/Logo";
import Link from "next/link";
import { ThemeSwitch } from "@/components/ThemeToggle";
import { nunito, recursive } from "@/lib/fonts";
import "./auth.css";

/** Log in and sign up: the public header over a split screen (form left, story panel right). */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`au ${nunito.variable} ${recursive.variable}`}>
      <header className="top">
        <Link className="logo" href="/">
            <LogoMark />
          </Link>
        <nav>
          <ThemeSwitch />
          <Link className="link" href="/login">
            Log in
          </Link>
          <Link className="pill fill" href="/signup">
            Sign up
          </Link>
        </nav>
      </header>
      {children}
    </div>
  );
}
