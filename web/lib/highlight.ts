// Syntax colours for the file and diff viewers. Runs on the server only: no language server, no client JavaScript.
import { bundledLanguages, codeToTokens, type BundledLanguage } from "shiki";

export type Token = { content: string; color?: string };

/** shortcut: files over this many characters stay plain, to keep the page quick; raise it if large sources need colour. */
const MAX = 200_000;

/** One token list per line, or null when the file is too big or its language is unknown. */
export async function highlight(code: string, path: string): Promise<Token[][] | null> {
  const name = path.split("/").pop()!.toLowerCase();
  const lang = [name.split(".").pop()!, name].find((l) => Object.hasOwn(bundledLanguages, l));
  if (!lang || code.length > MAX) return null;
  const { tokens } = await codeToTokens(code, {
    lang: lang as BundledLanguage,
    themes: { light: "github-light-default", dark: "github-dark-default" },
    defaultColor: "light-dark()",
  });
  return tokens.map((line) => line.map((t) => ({ content: t.content, color: t.htmlStyle?.color })));
}
