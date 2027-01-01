// Renders lib/markdown's blocks as React elements, so README text is never injected as HTML.
import type { ReactNode } from "react";
import { blocks } from "@/lib/markdown";

/** `code`, **bold** and [text](https://…) links; other link targets stay plain text. */
export function inline(text: string): ReactNode[] {
  return text.split(/(`[^`]+`|\*\*[^*]+\*\*|\[[^\]]+\]\(https?:\/\/[^\s)]+\))/).map((part, i) => {
    if (part.startsWith("`") && part.endsWith("`") && part.length > 1)
      return (
        <code key={i} className="il">
          {part.slice(1, -1)}
        </code>
      );
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) return <b key={i}>{part.slice(2, -2)}</b>;
    const link = /^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/.exec(part);
    if (link)
      return (
        <a key={i} href={link[2]} rel="noreferrer noopener">
          {link[1]}
        </a>
      );
    return part;
  });
}

export function Markdown({ source }: { source: string }) {
  return (
    <>
      {blocks(source).map((b, i) => {
        if (b.type === "code") return <pre key={i}>{b.text}</pre>;
        if (b.type === "ul")
          return (
            <ul key={i}>
              {b.items.map((t, k) => (
                <li key={k}>{inline(t)}</li>
              ))}
            </ul>
          );
        if (b.type === "p") return <p key={i}>{inline(b.text)}</p>;
        const H = b.level === 1 ? "h2" : "h3";
        return <H key={i}>{inline(b.text)}</H>;
      })}
    </>
  );
}
