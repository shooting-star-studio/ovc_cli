// Pinned repositories live in a cookie, so server-rendered lists come out in the right order.
export const PIN_COOKIE = "ovc_pins";

export function parsePins(value: string | undefined): string[] {
  try {
    return decodeURIComponent(value ?? "").split(",").filter(Boolean);
  } catch {
    return [];
  }
}

export function pinnedFirst<T extends { fullName: string }>(repos: T[], pins: string[]): T[] {
  const on = new Set(pins);
  return [...repos.filter((r) => on.has(r.fullName)), ...repos.filter((r) => !on.has(r.fullName))];
}
