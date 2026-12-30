// Radix portals to <body>, but the app styles and colors are scoped under .app.
export const appRoot = () => (typeof document === "undefined" ? undefined : document.querySelector<HTMLElement>(".app"));
