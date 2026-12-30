import type { Token } from "@/lib/highlight";

export function CodeLine({ tokens, text }: { tokens?: Token[]; text: string }) {
  return (
    <code>
      {tokens?.length ? tokens.map((t, i) => <span key={i} style={{ color: t.color }}>{t.content}</span>) : text || " "}
    </code>
  );
}
