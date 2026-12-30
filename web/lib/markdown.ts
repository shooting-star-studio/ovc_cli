// A small Markdown subset for READMEs: headings, paragraphs, lists and fenced code.
// shortcut: no tables, images or nesting; use a Markdown library if READMEs need them.

export type Block =
  | { type: "h"; level: number; text: string }
  | { type: "p"; text: string }
  | { type: "ul"; items: string[] }
  | { type: "code"; text: string };

export function blocks(src: string): Block[] {
  const out: Block[] = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    const li = /^\s*(?:[-*+]|\d+\.)\s+(.*)$/.exec(line);
    const last = out[out.length - 1];
    if (line.startsWith("```")) {
      const code: string[] = [];
      while (++i < lines.length && !lines[i]!.startsWith("```")) code.push(lines[i]!);
      out.push({ type: "code", text: code.join("\n") });
    } else if (h) out.push({ type: "h", level: h[1]!.length, text: h[2]! });
    else if (li) {
      if (last?.type === "ul") last.items.push(li[1]!);
      else out.push({ type: "ul", items: [li[1]!] });
    } else if (!line.trim()) out.push({ type: "p", text: "" });
    else if (last?.type === "p" && last.text) last.text += " " + line.trim();
    else out.push({ type: "p", text: line.trim() });
  }
  return out.filter((b) => b.type !== "p" || b.text);
}
