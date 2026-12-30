"use client";

import Link from "next/link";
import { useLayoutEffect, useRef, useState } from "react";

// Same rule the API enforces: lowercase letters, digits and '-', 1–39 characters, no '-' at either end.
const USERNAME = /^[a-z0-9](?:[a-z0-9-]{0,37}[a-z0-9])?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const arrow = (
  <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
    <path d="M3 8h10M9 4l4 4-4 4" />
  </svg>
);

/** 0–4: length 8 and 12, mixed case, a digit plus a symbol. */
function strength(pw: string) {
  if (!pw) return 0;
  const score =
    Number(pw.length >= 8) +
    Number(pw.length >= 12) +
    Number(/[A-Z]/.test(pw) && /[a-z]/.test(pw)) +
    Number(/\d/.test(pw) && /[^A-Za-z0-9]/.test(pw));
  return Math.min(4, score);
}

function Password(props: React.InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const [shown, setShown] = useState(false);
  const { invalid, ...rest } = props;
  return (
    <span className="pw">
      <input {...rest} type={shown ? "text" : "password"} className={invalid ? "bad" : undefined} />
      <button type="button" className="eye" aria-pressed={shown} aria-label={shown ? "Hide password" : "Show password"} onClick={() => setShown(!shown)}>
        <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
          <path d="M1.5 10S4.5 4 10 4s8.5 6 8.5 6-3 6-8.5 6-8.5-6-8.5-6z" />
          <circle cx="10" cy="10" r="2.6" />
          {shown && <path d="M3 17 17 3" />}
        </svg>
      </button>
    </span>
  );
}

/** A field hint that turns green or red once the field has a value. */
function Hint({ id, state, children }: { id: string; state: "" | "ok" | "bad"; children: React.ReactNode }) {
  return (
    <span id={id} className={`hint ${state}`} aria-live="polite">
      {children}
    </span>
  );
}

const host = (url: string) => url.replace(/^https?:\/\//, "");

/**
 * Log in and sign up screens. The form posts JSON to /api/auth/{login,signup}, which set the
 * session cookie; the panel on the right shows the CLI (log in) or the steps after sign-up.
 */
export function AuthForm({ mode, next, api }: { mode: "login" | "signup"; next: string; api: string }) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [v, setV] = useState({ username: "", email: "", password: "", confirm: "" });
  const signup = mode === "signup";

  const uOk = USERNAME.test(v.username);
  const eOk = EMAIL.test(v.email);
  const pOk = v.password.length >= 8;
  const cOk = pOk && v.confirm === v.password;
  const score = strength(v.password);
  const ready = uOk && eOk && pOk && cOk;
  const field = (k: keyof typeof v) => ({
    name: k,
    value: v[k],
    onChange: (e: React.ChangeEvent<HTMLInputElement>) => setV({ ...v, [k]: e.target.value }),
  });

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (signup && !ready) return;
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    delete data.confirm;
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(data),
      });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
      // Full navigation so every Server Component re-renders with the new cookie.
      window.location.assign(next);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }

  const loginCmd = `ovc login ${api}`;

  return (
    <main className="auth">
      <div className="aform">
        <form onSubmit={submit} noValidate={signup}>
          <span className="num">ovc / {signup ? "sign up" : "log in"}</span>
          <h1>
            {signup ? "Create your" : "Welcome"} <span className="grad">{signup ? "account." : "back."}</span>
          </h1>
          <p className="sub">{signup ? "Free to start. Takes under a minute." : "Log in with your ovc username or email."}</p>

          {signup ? (
            <>
              <label>
                Username
                <input {...field("username")} autoComplete="username" autoFocus spellCheck={false} placeholder="your-name" aria-describedby="h-user" className={v.username && !uOk ? "bad" : undefined} />
                <Hint id="h-user" state={v.username ? (uOk ? "ok" : "bad") : ""}>
                  {!v.username ? "Lowercase letters, digits and -" : uOk ? "✓ Looks good" : "Use lowercase letters, digits and -, not at the start or end"}
                </Hint>
              </label>
              <label>
                Email
                <input {...field("email")} type="email" autoComplete="email" placeholder="you@example.com" aria-describedby="h-email" className={v.email && !eOk ? "bad" : undefined} />
                <Hint id="h-email" state={v.email ? (eOk ? "ok" : "bad") : ""}>
                  {!v.email ? "For sign-in and notifications" : eOk ? "✓ Valid email" : "Check the email address"}
                </Hint>
              </label>
              <label>
                Password
                <Password {...field("password")} autoComplete="new-password" placeholder="At least 8 characters" aria-describedby="h-pw" invalid={!!v.password && !pOk} />
                <span className="meter" data-s={score} aria-hidden="true">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
                <Hint id="h-pw" state={v.password ? (pOk ? (score >= 3 ? "ok" : "") : "bad") : ""}>
                  {!v.password ? "At least 8 characters" : pOk ? `${["Weak", "Weak", "Fair", "Good", "Strong"][score]} password` : "At least 8 characters"}
                </Hint>
              </label>
              <label>
                Confirm password
                <Password {...field("confirm")} autoComplete="new-password" placeholder="Type it again" aria-describedby="h-confirm" invalid={!!v.confirm && !cOk} />
                <Hint id="h-confirm" state={v.confirm ? (cOk ? "ok" : "bad") : ""}>
                  {!v.confirm ? "Type the same password again" : cOk ? "✓ Passwords match" : "Passwords do not match"}
                </Hint>
              </label>
            </>
          ) : (
            <>
              <label>
                Username or email
                <input name="username" required autoComplete="username" autoFocus spellCheck={false} />
              </label>
              <label>
                Password
                <Password name="password" required autoComplete="current-password" />
              </label>
            </>
          )}

          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <button type="submit" className="pill fill submit" disabled={busy || (signup && !ready)}>
            {busy ? "Please wait…" : signup ? "Create account" : "Log in"} {!busy && arrow}
          </button>

          {!signup && (
            <>
              <div className="or">or from your terminal</div>
              <CopyCommand cmd={loginCmd} />
            </>
          )}
          <p className="alt">
            {signup ? (
              <>
                Already have an account? <Link href="/login">Log in</Link>
              </>
            ) : (
              <>
                New to ovc? <Link href="/signup">Create an account</Link>
              </>
            )}
          </p>
        </form>
      </div>
      {signup ? <NextSteps api={api} username={uOk ? v.username : ""} filled={[uOk, eOk, pOk, cOk].filter(Boolean).length} ready={ready} /> : <LoginStory api={api} />}
    </main>
  );
}

function CopyCommand({ cmd }: { cmd: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="cli">
      <code>
        <span>❯</span> {cmd}
      </code>
      <button
        type="button"
        className="cpy"
        onClick={() => {
          navigator.clipboard?.writeText(cmd).catch(() => {});
          setCopied(true);
          setTimeout(() => setCopied(false), 1400);
        }}
      >
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}

const typed = (text: string, at: number, dur: number) => (
  <span className="ty" style={{ "--n": text.length, "--d": `${dur}s`, animationDelay: `${at}s` } as React.CSSProperties}>
    {text}
  </span>
);

/** Log in panel: what logging in from the CLI looks like, typed out. */
function LoginStory({ api }: { api: string }) {
  const cmd = `ovc login ${api}`;
  const lines: [number, React.ReactNode][] = [
    [0.5, <><span className="ps">~/ovc</span> <span className="mu">❯</span> {typed(cmd, 0.5, 1.2)}</>],
    [2.0, <><span className="mu">Access token for {api}:</span> ••••••••••••••••</>],
    [2.6, <><span className="ok">Logged in to {api} as you</span> <span className="mu">(token &quot;laptop&quot;)</span></>],
    [3.0, <><span className="ps">~/ovc</span> <span className="mu">❯</span> <span className="caret" /></>],
  ];
  return (
    <aside className="aside" aria-hidden="true">
      <div>
        <span className="num">Pick up where you left off</span>
        <h2>
          Your repositories, <span className="grad">right where you left them.</span>
        </h2>
      </div>
      <div className="term">
        <div className="in">
          <div className="bar">
            <span>
              <b />
              <b />
              <b />
            </span>
            <i>~/ovc — zsh</i>
            <span />
          </div>
          <div className="body">
            {lines.map(([at, node], i) => (
              <span key={i} className="ln" style={{ animationDelay: `${at}s` }}>
                {node}
              </span>
            ))}
          </div>
        </div>
      </div>
    </aside>
  );
}

/** Sign up panel: three steps; the line fills a quarter of the way to step 2 per valid field. */
function NextSteps({ api, username, filled, ready }: { api: string; username: string; filled: number; ready: boolean }) {
  const listRef = useRef<HTMLOListElement>(null);
  const [geo, setGeo] = useState({ d: "", stops: [0, 0, 0], total: 0 });

  useLayoutEffect(() => {
    const list = listRef.current!;
    const layout = () => {
      const o = list.getBoundingClientRect();
      const pts = [...list.querySelectorAll(".nd")].map((n) => {
        const r = n.getBoundingClientRect();
        return [r.left + r.width / 2 - o.left, r.top + r.height / 2 - o.top];
      });
      setGeo({
        d: `M${pts.map((p) => p.join(" ")).join(" L")}`,
        stops: pts.map((p) => p[1] - pts[0][1]),
        total: pts[pts.length - 1][1] - pts[0][1],
      });
    };
    layout();
    const ro = new ResizeObserver(layout);
    ro.observe(list);
    return () => ro.disconnect();
  }, []);

  const len = (geo.stops[1] * filled) / 4;
  const steps = [
    ["Create your account", "Pick a username. It goes in every repository path.", <>{host(api)}/<em>{username || "your-name"}</em>/my-repo</>],
    ["Make an access token", "Settings, Access tokens. The CLI uses it instead of your password.", null],
    ["Log in from the CLI", "Then clone a repository and start editing.", <>ovc login {api}</>],
  ] as const;

  return (
    <aside className="aside" aria-hidden="true">
      <div>
        <span className="num">What happens next</span>
        <h2>
          Three steps <span className="grad">to your first push.</span>
        </h2>
      </div>
      <ol className="next" ref={listRef}>
        <svg className="nline">
          <path className="t" d={geo.d} />
          <path className="p" d={geo.d} style={{ strokeDasharray: `${geo.total} ${geo.total}`, strokeDashoffset: geo.total - len }} />
        </svg>
        {steps.map(([title, text, code], k) => (
          <li key={title} className={`${k === 0 && ready ? "on" : ""} ${(ready ? k === 1 : k === 0) ? "cur" : ""}`}>
            <span className="nd">{k + 1}</span>
            <div>
              <b>{title}</b>
              <small>{text}</small>
              {code && <code>{code}</code>}
            </div>
          </li>
        ))}
      </ol>
    </aside>
  );
}
