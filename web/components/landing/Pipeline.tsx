"use client";

import { useEffect, useRef } from "react";

type Step = {
  num: string;
  title: string;
  accent: string;
  copy: string;
  leads: [string, string][];
  cmd: string;
  icon: React.ReactNode;
  card: React.ReactNode;
};

const icon = (d: React.ReactNode) => (
  <svg viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.8">
    {d}
  </svg>
);

const lights = (
  <span className="lights">
    <b />
    <b />
    <b />
  </span>
);

const STEPS: Step[] = [
  {
    num: "01 / Commit",
    title: "Save a snapshot.",
    accent: "Any file.",
    copy: "Pick what changed and describe it in one line. ovc saves a changeset with its own file tree.",
    leads: [
      ["Review first", "see added, changed and deleted files before you save."],
      ["Short hashes", "every changeset gets one you can share."],
    ],
    cmd: 'ovc commit -m "Add the pricing page"',
    icon: icon(
      <>
        <circle cx="10" cy="10" r="3.5" />
        <path d="M1 10h5.5M13.5 10H19" />
      </>,
    ),
    card: (
      <>
        <div className="hd">
          {lights}Changes · main<span className="end chip">3 files</span>
        </div>
        <div className="bd">
          <div className="flist">
            <div>
              <span className="st" style={{ color: "light-dark(#2ba156,#86efac)" }}>A</span>
              <span className="n">pages/pricing.tsx</span>
              <span className="chip g">+42</span>
            </div>
            <div>
              <span className="st" style={{ color: "light-dark(#b08d1c,#fcd34d)" }}>M</span>
              <span className="n">styles/site.css</span>
              <span className="chip y">+6 −1</span>
            </div>
            <div>
              <span className="st" style={{ color: "light-dark(#7f1a1a,#fca5a5)" }}>D</span>
              <span className="n">pages/old-plans.tsx</span>
              <span className="chip r">−2</span>
            </div>
          </div>
          <div className="msgbox">
            <span>Add the pricing page</span>
            <span className="pill fill">Commit to main</span>
          </div>
        </div>
      </>
    ),
  },
  {
    num: "02 / Push",
    title: "Send it up.",
    accent: "Only what changed.",
    copy: "Upload your changesets to the server. Only the files that changed are sent.",
    leads: [
      ["Live progress", "for every file while it uploads."],
      ["Instant for the team", "they see the change as soon as it lands."],
    ],
    cmd: "ovc push",
    icon: icon(<path d="M10 16V4M5 9l5-5 5 5" />),
    card: (
      <>
        <div className="hd">
          {lights}Pushing to the server<span className="end chip v">main</span>
        </div>
        <div className="bd up">
          {[
            ["pages/pricing.tsx", "1.2 KiB", "1.2s", "0s"],
            ["styles/site.css", "420 B", ".9s", ".5s"],
            ["changeset 3b0aa40", "metadata", ".8s", "1.3s"],
          ].map(([n, s, d, w]) => (
            <div className="row" key={n}>
              <span>{n}</span>
              <em>{s}</em>
              <div className="trk">
                <i style={{ "--d": d, "--w": w } as React.CSSProperties} />
              </div>
            </div>
          ))}
          <div className="done">✓ Pushed 1 changeset to main</div>
        </div>
      </>
    ),
  },
  {
    num: "03 / Merge",
    title: "Branch out.",
    accent: "Come back clean.",
    copy: "Finish work on a branch, then merge it into main. ovc keeps both histories.",
    leads: [
      ["Know what comes in", "see exactly which changesets will merge."],
      ["Conflicts, file by file", "so you fix only what clashes."],
    ],
    cmd: "ovc merge feature/pricing",
    icon: icon(
      <>
        <circle cx="5" cy="4" r="2" />
        <circle cx="5" cy="16" r="2" />
        <circle cx="15" cy="10" r="2" />
        <path d="M5 6v8M5 6c0 4 4 4 8 4" />
      </>,
    ),
    card: (
      <>
        <div className="hd">
          {lights}feature/pricing → main<span className="end chip g">No conflicts</span>
        </div>
        <svg className="graph" viewBox="0 0 520 190" aria-label="Branch feature/pricing merging into main">
          <path className="gl" d="M30 140 H490" stroke="light-dark(#000000,#fff)" />
          <path className="gl" d="M120 140 C 160 140 160 60 200 60 H360" stroke="light-dark(#1a2c7f,#a5b4fc)" />
          <path className="gl mg" d="M360 60 C 400 60 400 140 440 140" stroke="light-dark(#1a2c7f,#a5b4fc)" />
          <g strokeWidth="2.5">
            {[60, 120, 260].map((x) => (
              <circle key={x} cx={x} cy="140" r="8" fill="light-dark(#ffffff,#000)" stroke="light-dark(#000000,#fff)" />
            ))}
            {[220, 290, 360].map((x) => (
              <circle key={x} cx={x} cy="60" r="8" fill="light-dark(#ffffff,#000)" stroke="light-dark(#1a2c7f,#a5b4fc)" />
            ))}
            <circle cx="440" cy="140" r="11" fill="light-dark(#000000,#fff)" stroke="light-dark(#000000,#fff)" />
          </g>
          <text x="30" y="172">main</text>
          <text x="200" y="36">feature/pricing</text>
          <text x="410" y="172">merge</text>
        </svg>
        <div className="mergebar">
          <span>3 changesets · 4 files</span>
          <span className="pill fill">Merge into main</span>
        </div>
      </>
    ),
  },
  {
    num: "04 / History",
    title: "Nothing is lost.",
    accent: "Go back anytime.",
    copy: "Every changeset stays. Open any point to see its files or the diff.",
    leads: [
      ["Full file tree", "at any changeset, not just the latest."],
      ["Per-file history", "shows who changed what, and when."],
    ],
    cmd: "ovc log",
    icon: icon(
      <>
        <circle cx="10" cy="10" r="7.5" />
        <path d="M10 5.5V10l3 2" />
      </>,
    ),
    card: (
      <>
        <div className="hd">{lights}History · main</div>
        <ol className="hist">
          {[
            ["Merge feature/pricing", "just now", "9c1e2f0", true],
            ["Add the pricing page", "5 min ago", "3b0aa40", false],
            ["Tighten the hero spacing", "yesterday", "a050c6c", false],
            ["Initial import", "2 weeks ago", "a7c75bc", false],
          ].map(([t, w, h, m]) => (
            <li key={h as string} className={m ? "m" : undefined}>
              <i />
              <div>
                <b>{t}</b>
                <small>admin · {w}</small>
              </div>
              <code>{h}</code>
            </li>
          ))}
        </ol>
      </>
    ),
  },
];

/** Turns corner points into a path whose elbows are rounded with radius r. */
function rounded(P: [number, number][], r: number) {
  let d = `M${P[0][0]} ${P[0][1]}`;
  for (let k = 1; k < P.length - 1; k++) {
    const [a, b, c] = [P[k - 1], P[k], P[k + 1]];
    const l1 = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const l2 = Math.hypot(c[0] - b[0], c[1] - b[1]);
    if (!l1 || !l2) continue;
    const q = Math.min(r, l1 / 2, l2 / 2);
    const p1 = [b[0] + ((a[0] - b[0]) / l1) * q, b[1] + ((a[1] - b[1]) / l1) * q];
    const p2 = [b[0] + ((c[0] - b[0]) / l2) * q, b[1] + ((c[1] - b[1]) / l2) * q];
    d += ` L${p1[0].toFixed(1)} ${p1[1].toFixed(1)} Q${b[0].toFixed(1)} ${b[1].toFixed(1)} ${p2[0].toFixed(1)} ${p2[1].toFixed(1)}`;
  }
  const z = P[P.length - 1];
  return `${d} L${z[0]} ${z[1]}`;
}

/**
 * "How it works": four steps on alternating sides. One line runs down through each step's node,
 * turns in behind its demo card and drops out underneath toward the next node. The line fills
 * as the page scrolls; a step lights up (and its demo plays) once the line reaches its node.
 */
export function Pipeline() {
  const flowRef = useRef<HTMLDivElement>(null);
  const trkRef = useRef<SVGPathElement>(null);
  const progRef = useRef<SVGPathElement>(null);
  const headRef = useRef<SVGGElement>(null);

  useEffect(() => {
    const flow = flowRef.current!;
    const trk = trkRef.current!;
    const prog = progRef.current!;
    const head = headRef.current!;
    const steps = [...flow.querySelectorAll<HTMLElement>(".step")];
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let samples: number[] = [];
    let total = 0;
    let nodeLen: number[] = [];

    const update = () => {
      const target = innerHeight * 0.6 - flow.getBoundingClientRect().top;
      let lo = 0;
      let hi = samples.length;
      while (lo < hi) {
        const m = (lo + hi) >> 1;
        if (samples[m] <= target) lo = m + 1;
        else hi = m;
      }
      const len = still ? total : Math.min(total, lo * 4);
      prog.style.strokeDashoffset = String(total - len);
      const p = prog.getPointAtLength(len);
      head.setAttribute("transform", `translate(${p.x} ${p.y})`);
      head.style.opacity = len > 0 && len < total ? "1" : "0";
      steps.forEach((s, i) => {
        const on = len >= nodeLen[i];
        s.classList.toggle("on", on);
        if (on) s.querySelector(".vis")?.classList.add("run");
      });
    };

    const layout = () => {
      const o = flow.getBoundingClientRect();
      const rel = (r: DOMRect) => ({ t: r.top - o.top, b: r.bottom - o.top, cx: r.left - o.left + r.width / 2, cy: r.top - o.top + r.height / 2, h: r.height });
      const S = steps.map((s) => ({
        s: rel(s.getBoundingClientRect()),
        n: rel(s.querySelector(".node")!.getBoundingClientRect()),
        c: rel(s.querySelector(".card")!.getBoundingClientRect()),
      }));
      const P: [number, number][] = [[S[0].n.cx, 0]];
      S.forEach((x, i) => {
        const yt = Math.max(x.n.cy + 80, x.c.t + x.c.h * 0.62);
        P.push([x.n.cx, yt], [x.c.cx, yt]); // down through the node, then in behind the card
        const nx = S[i + 1];
        if (!nx) {
          P.push([x.c.cx, x.c.b + 90]);
          return;
        }
        const ym = (x.c.b + x.s.b) / 2 + 10; // out under the card, over to the next node
        P.push([x.c.cx, ym], [nx.n.cx, ym]);
      });
      const d = rounded(P, 44);
      trk.setAttribute("d", d);
      prog.setAttribute("d", d);
      total = prog.getTotalLength();
      prog.style.strokeDasharray = `${total} ${total}`;
      samples = [];
      for (let L = 0; L <= total; L += 4) samples.push(prog.getPointAtLength(L).y);
      nodeLen = S.map((x) => samples.findIndex((y) => y >= x.n.cy) * 4);
      update();
    };

    const ro = new ResizeObserver(layout);
    ro.observe(flow);
    addEventListener("scroll", update, { passive: true });
    document.fonts.ready.then(layout);
    layout();
    return () => {
      ro.disconnect();
      removeEventListener("scroll", update);
    };
  }, []);

  return (
    <div className="flow" ref={flowRef}>
      <svg className="snake" aria-hidden="true">
        <defs>
          <radialGradient id="lp-pk">
            <stop offset="0" stopColor="light-dark(#000000,#fff)" stopOpacity=".9" />
            <stop offset=".4" stopColor="light-dark(#192d80,#c7d2fe)" stopOpacity=".35" />
            <stop offset="1" stopColor="light-dark(#000000,#fff)" stopOpacity="0" />
          </radialGradient>
        </defs>
        <path className="trk" ref={trkRef} />
        <path className="prog" ref={progRef} />
        <g className="head" ref={headRef}>
          <circle r="28" fill="url(#lp-pk)" />
          <circle r="4" fill="light-dark(#000000,#fff)" />
        </g>
      </svg>
      {STEPS.map((s, i) => (
        <article key={s.num} className={i % 2 ? "step flip" : "step"}>
          <div className="txt">
            <span className="num">{s.num}</span>
            <h3>
              {s.title} <span className="grad">{s.accent}</span>
            </h3>
            <p className="copy">{s.copy}</p>
            {s.leads.map(([b, t]) => (
              <p className="lead2" key={b}>
                <b>{b}</b> {t}
              </p>
            ))}
            <span className="cmdline">
              <span>❯</span> {s.cmd}
            </span>
          </div>
          <span className="node" aria-hidden="true">
            {s.icon}
          </span>
          <div className="card vis">
            <div className="in">{s.card}</div>
          </div>
        </article>
      ))}
    </div>
  );
}
