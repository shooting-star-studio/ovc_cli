import { LogoMark } from "@/components/Logo";
import type { Metadata } from "next";
import Link from "next/link";
import { Nunito, Recursive } from "next/font/google";
import { HeroTerminal } from "@/components/landing/HeroTerminal";
import { Pipeline } from "@/components/landing/Pipeline";
import { ThemeSwitch } from "@/components/ThemeToggle";
import { signedIn } from "@/lib/api";
import { installUrl, publicApiUrl } from "@/lib/config";
import "./landing.css";

// Visitors to / are rewritten here by proxy.ts.
export const metadata: Metadata = {
  title: { absolute: "Omie Version Control" },
  description: "Commit, push and merge any file, straight from a folder on your computer.",
};
// The commands shown come from runtime env (OVC_INSTALL_URL).
export const dynamic = "force-dynamic";

const nunito = Nunito({ subsets: ["latin"], variable: "--font-nunito" });
const recursive = Recursive({ subsets: ["latin"], axes: ["CASL", "MONO"], variable: "--font-recursive" });

const arrow = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
);

/** Deterministic star field so server and client render the same markup. */
function stars() {
  let x = 11;
  const r = () => (x = (x * 9301 + 49297) % 233280) / 233280;
  return Array.from({ length: 170 }, (_, i) => {
    const twinkle = i % 9 === 0;
    const delay = (r() * 3).toFixed(1);
    return (
      <circle
        key={i}
        className={twinkle ? "twinkle" : undefined}
        style={twinkle ? { animationDelay: `${delay}s` } : undefined}
        cx={(r() * 1440).toFixed(0)}
        cy={(r() * 620).toFixed(0)}
        r={(r() * 1.2 + 0.2).toFixed(2)}
        opacity={(r() * 0.6 + 0.15).toFixed(2)}
      />
    );
  });
}

export default async function LandingPage() {
  const member = await signedIn();
  const api = publicApiUrl();
  const install = installUrl();
  const words: [string, number, boolean?][] = [
    ["Welcome", 0.25],
    ["to", 0.4],
    ["Omie", 0.55, true],
    ["Version", 0.7],
    ["Control", 0.85],
  ];

  return (
    <div className={`lp ${nunito.variable} ${recursive.variable}`}>
      <header className="top">
        <div className="wrap">
          <Link className="logo" href="/">
            <LogoMark />
          </Link>
          <nav>
            <ThemeSwitch />
            <Link className="link" href="/dashboard">
              Repositories
            </Link>
            {!member && (
              <>
                <Link className="link" href="/login">
                  Log in
                </Link>
                <Link className="pill fill" href="/signup">
                  Sign up
                </Link>
              </>
            )}
          </nav>
        </div>
      </header>

      <main>
        <section className="intro">
          <svg className="scene" viewBox="0 0 1440 820" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
            <defs>
              <linearGradient id="lp-tr" x1="0" x2="1" y1="1" y2="0">
                <stop offset="0" stopColor="light-dark(#000000,#fff)" stopOpacity="0" />
                <stop offset=".6" stopColor="light-dark(#000000,#fff)" stopOpacity=".55" />
                <stop offset="1" stopColor="light-dark(#000000,#fff)" />
              </linearGradient>
              <radialGradient id="lp-gl">
                <stop offset="0" stopColor="light-dark(#000000,#fff)" stopOpacity=".95" />
                <stop offset=".35" stopColor="light-dark(#090a0e,#e8eaff)" stopOpacity=".35" />
                <stop offset="1" stopColor="light-dark(#000000,#fff)" stopOpacity="0" />
              </radialGradient>
              <linearGradient id="lp-planet" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0" stopColor="light-dark(#e2e3e9,#16171d)" />
                <stop offset="1" stopColor="light-dark(#ffffff,#000)" />
              </linearGradient>
            </defs>
            <g fill="light-dark(#000000,#fff)">{stars()}</g>
            <path d="M-60 820 C 520 760 980 520 1500 60" fill="none" stroke="light-dark(#d9dae0,#1f2026)" />
            <path d="M600 820 C 900 740 1140 600 1500 420" fill="none" stroke="light-dark(#cbccd3,#2c2d34)" strokeDasharray="2 7" />
            <path className="trail" d="M260 720 C 620 660 900 470 1160 170" fill="none" stroke="url(#lp-tr)" strokeWidth="2.2" />
            <g fill="light-dark(#ffffff,#000)" stroke="light-dark(#000000,#fff)" strokeWidth="1.5">
              <circle className="node-in" cx="560" cy="650" r="6.5" style={{ animationDelay: "1s" }} />
              <circle className="node-in" cx="808" cy="520" r="6.5" style={{ animationDelay: "1.5s" }} />
              <circle className="node-in" cx="1000" cy="372" r="6.5" style={{ animationDelay: "2s" }} />
            </g>
            <g fontFamily="var(--font-recursive), monospace" fontSize="12" fill="light-dark(#91918a,#6e6e75)">
              <text className="node-in" x="578" y="676" style={{ animationDelay: "1.1s" }}>a7c75bc6 · init</text>
              <text className="node-in" x="826" y="546" style={{ animationDelay: "1.6s" }}>617afe6a · push</text>
              <text className="node-in" x="1018" y="398" style={{ animationDelay: "2.1s" }}>3b0aa405 · main</text>
            </g>
            <g className="ship">
              <circle r="60" fill="url(#lp-gl)" />
              <circle r="5" fill="light-dark(#000000,#fff)" />
            </g>
            <path d="M-100 900 Q 720 690 1540 900 Z" fill="url(#lp-planet)" stroke="light-dark(#cccdd5,#2a2b33)" />
            <path d="M-100 900 Q 720 696 1540 900" fill="none" stroke="light-dark(#000000,#fff)" strokeOpacity=".18" />
          </svg>
          <div className="wrap">
            <span className="eyebrow">
              <i />
              ovc · Omie Version Control
            </span>
            <h1>
              {words.map(([w, d, accent]) => (
                <span key={w} style={{ animationDelay: `${d}s` }}>
                  {accent ? <em className="grad">{w}</em> : w}&nbsp;
                </span>
              ))}
            </h1>
            <p className="lead">Commit, push and merge any file, straight from a folder on your computer.</p>
            <div className="cta">
              {member ? (
                <Link className="pill fill" href="/dashboard">
                  Repositories {arrow}
                </Link>
              ) : (
                <>
                  <Link className="pill fill" href="/signup">
                    Get started free {arrow}
                  </Link>
                  <Link className="pill" href="/login">
                    Log in
                  </Link>
                </>
              )}
            </div>
            <HeroTerminal remote={`${api}/admin/ovc`} />
          </div>
        </section>
        <section className="pipe" id="how-it-works">
          <div className="wrap">
            <span className="kicker">How it works</span>
            <h2 className="ttl">
              From first edit to <em>main</em>, in four steps.
            </h2>
            <p className="copy">Every change follows the same path. Scroll to follow it.</p>
            <Pipeline />
          </div>
        </section>

        <section className="feat" id="get-started">
          <div className="wrap">
            <span className="kicker">Get started</span>
            <h2 className="ttl">
              Up and running <em>in a minute.</em>
            </h2>
            <div className="steps3">
              {[
                ["1", "Install", "One script for macOS and Linux. Windows has its own on the install page.", `curl -fsSL ${install}/install.sh | sh`],
                ["2", "Sign in", "Create an access token on the web, then log in.", `ovc login ${api}`],
                ["3", "Clone", "Mount a repository as a folder and start editing.", `ovc clone ${api}/admin/ovc`],
              ].map(([n, h, p, c]) => (
                <div className="card" key={n}>
                  <div className="in">
                    <div className="bd">
                      <span className="n">{n}</span>
                      <h3>{h}</h3>
                      <p>{p}</p>
                      <code>{c}</code>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="final">
          <div className="wrap">
            <h2>Ready for your first push?</h2>
            <p className="copy">Free to start. Your first repository takes under a minute.</p>
            <Link className="pill fill" href={member ? "/dashboard" : "/signup"}>
              {member ? "Repositories" : "Create an account"}
            </Link>
          </div>
        </section>
      </main>

      <footer>
        <div className="wrap">
          <div className="cols">
            <div>
              <span className="logo"><LogoMark /></span>
              <p className="mute" style={{ fontSize: 14, maxWidth: "30ch", margin: "12px 0 0" }}>
                Commit, push and merge any file.
              </p>
            </div>
            <div>
              <b>Product</b>
              <a href="#how-it-works">How it works</a>
              <a href="#get-started">Get started</a>
            </div>
            <div>
              <b>Start</b>
              <Link href="/install">Install</Link>
              {member ? (
                <Link href="/dashboard">Repositories</Link>
              ) : (
                <>
                  <Link href="/signup">Sign up</Link>
                  <Link href="/login">Log in</Link>
                </>
              )}
            </div>
          </div>
          <div className="legal">
            <span>© 2026 Omie</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
