"use client";

import { useEffect, useState } from "react";
import { asTheme, THEME_COOKIE, THEMES, type Theme } from "@/lib/theme";

function useTheme() {
  const [theme, setTheme] = useState<Theme>("system");
  useEffect(() => setTheme(asTheme(document.documentElement.dataset.theme)), []);
  const apply = (t: Theme) => {
    document.documentElement.dataset.theme = t;
    document.cookie = `${THEME_COOKIE}=${t}; path=/; max-age=31536000; samesite=lax`;
    setTheme(t);
  };
  return [theme, apply] as const;
}

const ICONS: Record<Theme, React.ReactNode> = {
  light: <path d="M13.5 10a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0zM10 2v2M10 16v2M2 10h2M16 10h2M4.3 4.3l1.4 1.4M14.3 14.3l1.4 1.4M4.3 15.7l1.4-1.4M14.3 5.7l1.4-1.4" />,
  dark: <path d="M16.5 12.5A7 7 0 0 1 7.5 3.5a7 7 0 1 0 9 9z" />,
  system: <path d="M2.5 4h15v9.5h-15zM7 17h6M10 13.5V17" />,
};

/** One small button for headers: each press moves light → dark → system. */
export function ThemeSwitch() {
  const [theme, apply] = useTheme();
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]!;
  const label = `Theme: ${theme}. Switch to ${next}`;
  return (
    <button type="button" className="themesw" aria-label={label} title={label} onClick={() => apply(next)}>
      <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        {ICONS[theme]}
      </svg>
    </button>
  );
}

export function ThemeToggle() {
  const [theme, apply] = useTheme();

  return (
    <div className="themes" role="group" aria-label="Theme">
      {THEMES.map((t) => (
        <button
          key={t}
          type="button"
          aria-pressed={theme === t}
          onClick={() => apply(t)}
        >
          <span className={`thumb ${t}`} aria-hidden="true">
            <i />
            <i />
          </span>
          {t[0]!.toUpperCase() + t.slice(1)}
        </button>
      ))}
    </div>
  );
}
