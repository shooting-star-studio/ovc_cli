// Runtime configuration. Read on the server only: these are never sent to the browser
// except OVC_PUBLIC_API_URL and OVC_INSTALL_URL, which pages render into the clone and install hints.

export const SESSION_COOKIE = "ovc_session";
export const SESSION_MAX_AGE = 14 * 24 * 60 * 60; // 14 days, in seconds

export const isMock = () => process.env.OVC_API_MOCK === "1";

export const apiInternalUrl = () =>
  (process.env.OVC_API_INTERNAL_URL || "http://localhost:3000").replace(/\/+$/, "");

/** The server address shown in `ovc login …` / `ovc clone …` hints. The web domain does not serve the CLI yet. */
export const publicApiUrl = () =>
  (process.env.OVC_PUBLIC_API_URL || "https://ovc-api.shootingstarslab.tech").replace(/\/+$/, "");

/** Site the CLI installers are served from (/install.sh, /install.ps1); shown on /install. */
export const installUrl = () =>
  (process.env.OVC_INSTALL_URL || "https://ovc.shootingstarslab.tech").replace(/\/+$/, "");

/**
 * Shared secret the API checks (X-OVC-Proxy-Secret) before it accepts `Authorization: Session`,
 * so only this app can use session ids. Set the same value as the API's OVC_PROXY_SECRET.
 */
export const proxySecret = () => process.env.OVC_PROXY_SECRET || null;

/** Secure cookies by default in production; OVC_COOKIE_SECURE=0 allows plain-http testing. */
export const cookieSecure = () =>
  process.env.OVC_COOKIE_SECURE ? process.env.OVC_COOKIE_SECURE !== "0" : process.env.NODE_ENV === "production";
