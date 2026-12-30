"use client";

import { useEffect, useRef } from "react";

type Line = { at: number; node: React.ReactNode };

/** A progress line of `ovc push`: the bar and the count fill in once the line appears. */
function Progress({ label, at, dur, total }: { label: string; at: number; dur: number; total: number }) {
  return (
    <>
      <span className="lbl">{label}</span>{" "}
      <span className="pbar">
        <i data-t={at} data-d={dur} />
      </span>{" "}
      <b className="pct" data-t={at} data-d={dur} data-tot={total}>
        0% (0/{total})
      </b>
    </>
  );
}

const typed = (text: string, at: number, dur: number) => (
  <span className="ty" style={{ "--n": text.length, "--d": `${dur}s`, animationDelay: `${at}s` } as React.CSSProperties}>
    {text}
  </span>
);

const prompt = (
  <>
    <span className="ps">~/ovc</span> <span className="pt">❯</span>{" "}
  </>
);

/** Example session in the hero: a commit, then a push whose progress bars count up. */
export function HeroTerminal({ remote }: { remote: string }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timers: number[] = [];
    for (const el of ref.current!.querySelectorAll<HTMLElement>("[data-t]")) {
      const t = Number(el.dataset.t) * 1000;
      const d = Number(el.dataset.d) * 1000;
      const tot = Number(el.dataset.tot) || 0;
      const paint = (f: number) => {
        if (el.tagName === "I") el.style.width = `${f * 100}%`;
        else el.textContent = `${Math.round(f * 100)}% (${Math.round(f * tot)}/${tot})${f >= 1 ? ", done." : ""}`;
      };
      if (still) {
        paint(1);
        continue;
      }
      timers.push(
        window.setTimeout(() => {
          const s0 = performance.now();
          const step = (n: number) => {
            const f = Math.min(1, (n - s0) / d);
            paint(f);
            if (f < 1) requestAnimationFrame(step);
          };
          requestAnimationFrame(step);
        }, t),
      );
    }
    return () => timers.forEach(clearTimeout);
  }, []);

  const lines: Line[] = [
    { at: 2.0, node: <>{prompt}{typed('ovc commit -m "Add the pricing page"', 2.0, 1.4)}</> },
    { at: 3.6, node: <><span className="mu">[</span>main <span className="h">3b0aa40</span><span className="mu">]</span> Add the pricing page</> },
    { at: 3.75, node: <><span className="mu"> 2 files changed,</span> <span className="ok">48 insertions(+)</span><span className="mu">,</span> <span className="del">3 deletions(-)</span></> },
    { at: 3.9, node: <><span className="ok">✓ Committed</span> <span className="mu">to main</span></> },
    { at: 4.3, node: <>{prompt}{typed("ovc push", 4.3, 0.5)}</> },
    { at: 5.0, node: <Progress label="Enumerating objects:" at={5.0} dur={0.5} total={7} /> },
    { at: 5.5, node: <Progress label="Compressing objects:" at={5.5} dur={0.6} total={4} /> },
    { at: 6.1, node: <Progress label="Writing objects:" at={6.1} dur={1.6} total={4} /> },
    { at: 7.8, node: <span className="mu">To {remote}</span> },
    { at: 7.95, node: <span className="mu">   a050c6c..3b0aa40  main -&gt; main</span> },
    { at: 8.1, node: <><span className="ok">✓ Pushed</span> <span className="mu">1 changeset to main</span></> },
    { at: 8.3, node: <>{prompt}<span className="caret" /></> },
  ];

  return (
    <div className="term" aria-label="Example terminal session: commit then push" ref={ref}>
      <div className="in">
        <div className="bar">
          <span>
            <b />
            <b />
            <b />
          </span>
          <i>~/ovc — zsh</i>
          <span />
        </div>
        <div className="body">
          {lines.map((l, i) => (
            <span key={i} className="ln" style={{ animationDelay: `${l.at}s` }}>
              {l.node}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
