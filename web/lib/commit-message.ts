// Splits a commit message into parts worth laying out: a squash merge's body is a list of commits,
// each repeating the same trailers.

export type MessagePart = { type: "p"; text: string } | { type: "h"; text: string } | { type: "list"; items: Item[] };
export interface Item {
  /** "feat", "fix"… when the line is a conventional commit. */
  kind: string | null;
  text: string;
  /** Lines under the bullet. */
  detail: string[];
}
export interface CommitBody {
  parts: MessagePart[];
  /** Everyone named in a Co-Authored-By trailer, once each. */
  coAuthors: { name: string; email: string }[];
}

const TRAILER = /^(co-authored-by|signed-off-by):\s*(.*?)\s*(?:<([^>]*)>)?\s*$/i;
const KIND = /^(feat|fix|docs|chore|refactor|test|perf|ci|build|style|revert)(?:\([^)]*\))?!?:\s*/i;

const item = (line: string): Item => {
  const kind = KIND.exec(line);
  return { kind: kind?.[1]!.toLowerCase() ?? null, text: kind ? line.slice(kind[0].length) : line, detail: [] };
};

/** `body` is the message without its first line. */
export function parseBody(body: string): CommitBody {
  const parts: MessagePart[] = [];
  const people = new Map<string, { name: string; email: string }>();
  let open = false; // the last part still takes lines
  let squashed = false; // "* " bullets: a squash merge, whose other lines belong to the bullet above
  for (const raw of body.replace(/\r\n/g, "\n").split("\n")) {
    const line = raw.trim();
    const trailer = TRAILER.exec(line);
    if (trailer) {
      const [, key, name, email = ""] = trailer;
      if (key!.toLowerCase() === "co-authored-by") people.set((email || name!).toLowerCase(), { name: name!, email });
      continue;
    }
    if (/^-{3,}$/.test(line)) continue;
    if (!line) {
      open = false;
      continue;
    }
    const last = parts[parts.length - 1];
    const bullet = /^([*•-])\s+(.*)$/.exec(raw);
    const heading = /^#{1,6}\s+(.*)$/.exec(line);
    if (bullet) {
      squashed ||= bullet[1] === "*";
      if (last?.type === "list") last.items.push(item(bullet[2]!));
      else parts.push({ type: "list", items: [item(bullet[2]!)] });
      open = true;
    } else if (heading) {
      parts.push({ type: "h", text: heading[1]! });
      open = false;
    } else if (last?.type === "list" && (squashed || /^\s/.test(raw))) {
      last.items[last.items.length - 1]!.detail.push(line);
    } else if (open && last?.type === "p") last.text += " " + line;
    else {
      parts.push({ type: "p", text: line });
      open = true;
    }
  }
  return { parts, coAuthors: [...people.values()] };
}
