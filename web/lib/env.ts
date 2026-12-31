// Reads pasted .env text, for adding many secrets or variables at once.

export interface EnvEntry {
  name: string;
  value: string;
}

const LINE = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$/;

/**
 * `KEY=value` lines. Blank lines and `#` comments are skipped, quotes are removed (a quoted value
 * may span lines; `\n` is expanded inside double quotes), and a name given twice keeps the last
 * value. `bad` lists the 1-based numbers of lines that are none of these.
 */
export function parseEnv(text: string): { entries: EnvEntry[]; bad: number[] } {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const found = new Map<string, EnvEntry>();
  const bad: number[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!.trim();
    if (!line || line.startsWith("#")) continue;
    const m = LINE.exec(line);
    if (!m) {
      bad.push(i + 1);
      continue;
    }
    const name = m[1]!;
    let value = m[2]!.trim();
    const quote = value[0];
    if (quote === '"' || quote === "'") {
      const start = i;
      let body = value.slice(1);
      // keep reading until the closing quote
      while (!closes(body, quote) && i + 1 < lines.length) body += `\n${lines[++i]}`;
      const end = closes(body, quote);
      if (!end) {
        bad.push(start + 1);
        i = start;
        continue;
      }
      value = body.slice(0, end.at);
      if (quote === '"') value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\"/g, '"');
    } else {
      value = value.replace(/(^|\s+)#.*$/, "");
    }
    found.set(name.toUpperCase(), { name, value });
  }
  return { entries: [...found.values()], bad };
}

/** Where the closing quote is, if only spaces or a comment follow it. */
function closes(body: string, quote: string): { at: number } | null {
  const m = new RegExp(`(?<!\\\\)${quote}[ \\t]*(?:#[^\\n]*)?$`).exec(body);
  return m ? { at: m.index } : null;
}
