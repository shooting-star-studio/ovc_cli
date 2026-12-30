export const THEME_COOKIE = "ovc_theme";
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

export const asTheme = (v: string | undefined): Theme => THEMES.find((t) => t === v) ?? "system";
