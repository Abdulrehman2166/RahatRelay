/**
 * HeroStage — Citizen-First 3D Animated Landing for RahatRelay
 *
 * Purpose: Citizens (residents, flood victims) should understand in 5 seconds
 *   what this app does and how to use it. No jargon. Clear actions.
 *
 * Motion layers (perspective: 1200px):
 *   L0 −120px Z : Background — obsidian grid, aurora orbs, water SVG contours
 *   L1 −60px Z  : Floating live-data "command radar" sector slab
 *   L2   0px Z  : Three glass telemetry chips
 *   L3 +60px Z  : Headline, tagline, three giant CTA buttons
 *
 * GPU-only: transform + opacity + filter. No layout-triggering animations.
 * prefers-reduced-motion + app reduceMotion toggle both respected.
 */

import {
  AnimatePresence,
  motion,
  useInView,
  useMotionValue,
  useScroll,
  useSpring,
  useTransform,
} from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { getUiText } from "./i18n.js";

// ─── Shared spring config ────────────────────────────────────────────────────
const SP = { stiffness: 160, damping: 32, mass: 0.9 };
const SP_FAST = { stiffness: 300, damping: 24 };
const TILT = 8; // max tilt degrees

// ─── prefers-reduced-motion hook ────────────────────────────────────────────
function useReducedMotion() {
  const [v, setV] = useState(
    () => typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const h = (e) => setV(e.matches);
    mq.addEventListener("change", h);
    return () => mq.removeEventListener("change", h);
  }, []);
  return v;
}

// ─── Animated count-up number ────────────────────────────────────────────────
function CountUp({ to, rm }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (rm) { setV(to); return; }
    const dur = 1000, start = performance.now(), from = v;
    const tick = (now) => {
      const p = Math.min((now - start) / dur, 1);
      const e = 1 - Math.pow(1 - p, 3);
      setV(Math.round(from + (to - from) * e));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [to]); // eslint-disable-line
  return <>{v}</>;
}

// ─── Layer 0: Deep background ────────────────────────────────────────────────
function DeepBackground({ rm }) {
  return (
    <div className="hs-bg" aria-hidden="true">
      <div className="hs-grid" />

      {/* Soft aurora orbs — drift slowly, GPU blur only */}
      <motion.div className="hs-orb coral"
        animate={rm ? {} : { x: [0, 36, -18, 0], y: [0, -28, 16, 0], scale: [1, 1.07, 0.96, 1] }}
        transition={{ duration: 20, repeat: Infinity, ease: "easeInOut" }}
      />
      <motion.div className="hs-orb brass"
        animate={rm ? {} : { x: [0, -44, 22, 0], y: [0, 30, -14, 0], scale: [1, 0.94, 1.05, 1] }}
        transition={{ duration: 26, repeat: Infinity, ease: "easeInOut", delay: 4 }}
      />
      <motion.div className="hs-orb navy-blue"
        animate={rm ? {} : { x: [0, 28, -38, 0], y: [0, -22, 28, 0] }}
        transition={{ duration: 32, repeat: Infinity, ease: "easeInOut", delay: 8 }}
      />

      {/* SVG water-level contour ripples */}
      <svg className="hs-contours" viewBox="0 0 1440 500" preserveAspectRatio="xMidYMid slice">
        {[90, 170, 240, 305, 360, 410].map((y, i) => (
          <motion.path key={i}
            d={`M-20,${y} C200,${y - 20} 400,${y + 24} 620,${y - 16} S900,${y + 22} 1100,${y - 12} S1360,${y + 18} 1460,${y}`}
            fill="none"
            stroke={i % 2 === 0 ? "rgba(255,107,91,0.10)" : "rgba(224,169,109,0.08)"}
            strokeWidth="1.5"
            animate={rm ? {} : { pathLength: [0.3, 1, 0.3], opacity: [0.4, 0.9, 0.4] }}
            transition={{ duration: 8 + i * 1.6, repeat: Infinity, ease: "easeInOut", delay: i * 0.7 }}
          />
        ))}
      </svg>
    </div>
  );
}

// ─── Layer 1: Sector radar slab ───────────────────────────────────────────────
const SECTORS_DATA = [
  { id: "A", x: 68,  y: 70,  cls: "hs-cell-high"   },
  { id: "B", x: 190, y: 70,  cls: "hs-cell-mid"    },
  { id: "C", x: 68,  y: 165, cls: "hs-cell-low"    },
  { id: "D", x: 190, y: 165, cls: "hs-cell-mid"    },
];
const PINS = [
  { cx: 112, cy: 92,  fill: "#FF7A68", pulse: true  },
  { cx: 237, cy: 85,  fill: "#EAD6B7", pulse: true  },
  { cx: 98,  cy: 193, fill: "#52c789", pulse: false },
  { cx: 228, cy: 190, fill: "#EAD6B7", pulse: true  },
];

function RadarSlab({ pending, assigned, free, rm }) {
  return (
    <div className="hs-radar">
      <div className="hs-radar-ew">
        <span className="hs-radar-dot anim" />
        LIVE SECTORS — ACTIVE REQUESTS
      </div>
      <svg className="hs-radar-svg" viewBox="0 0 320 265" role="img" aria-label="Sector activity map">
        {SECTORS_DATA.map(s => (
          <g key={s.id}>
            <rect x={s.x} y={s.y} width={112} height={80} rx={8} className={`hs-cell ${s.cls}`} />
            <text x={s.x + 9} y={s.y + 17} className="hs-cell-lbl">Sector {s.id}</text>
          </g>
        ))}
        <path d="M148,0 C155,60 145,120 155,180 S148,240 155,265"
          fill="none" stroke="rgba(80,140,200,0.2)" strokeWidth="12" strokeLinecap="round" />
        {PINS.map((p, i) => (
          <g key={i}>
            {p.pulse && !rm && (
              <motion.circle cx={p.cx} cy={p.cy} r={12} fill={p.fill} opacity={0.15}
                animate={{ r: [10, 20, 10], opacity: [0.22, 0, 0.22] }}
                transition={{ duration: 2.2, repeat: Infinity, delay: i * 0.5 }}
              />
            )}
            <circle cx={p.cx} cy={p.cy} r={6} fill={p.fill}
              stroke="rgba(255,255,255,0.75)" strokeWidth="1.5" />
          </g>
        ))}
      </svg>
      <div className="hs-radar-row">
        <div className="hs-rstat"><strong style={{ color: "#FF7A68" }}><CountUp to={pending} rm={rm} /></strong><span>Waiting</span></div>
        <div className="hs-rstat"><strong style={{ color: "#EAD6B7" }}><CountUp to={assigned} rm={rm} /></strong><span>Assigned</span></div>
        <div className="hs-rstat"><strong style={{ color: "#52c789" }}><CountUp to={free} rm={rm} /></strong><span>Free units</span></div>
      </div>
    </div>
  );
}

// ─── Layer 2: Three floating telemetry chips ──────────────────────────────────
function Chip({ label, value, color, sub, delay, rm }) {
  return (
    <motion.div className="hs-chip"
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.55, delay, ease: [0.22, 1, 0.36, 1] }}
    >
      <span className="hs-chip-lbl">{label}</span>
      <strong className="hs-chip-val" style={{ color }}>{value}</strong>
      <span className="hs-chip-sub">{sub}</span>
    </motion.div>
  );
}

// ─── Magnetic button ──────────────────────────────────────────────────────────
function MagBtn({ children, className = "", onClick, rm }) {
  const ref = useRef(null);
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, SP_FAST);
  const sy = useSpring(my, SP_FAST);

  const move = useCallback((e) => {
    if (rm) return;
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    mx.set((e.clientX - r.left - r.width / 2) * 0.28);
    my.set((e.clientY - r.top - r.height / 2) * 0.28);
  }, [mx, my, rm]);

  const leave = useCallback(() => { mx.set(0); my.set(0); }, [mx, my]);

  return (
    <motion.button ref={ref} className={`hs-mbtn ${className}`}
      style={{ x: sx, y: sy }}
      onMouseMove={move} onMouseLeave={leave}
      whileTap={rm ? undefined : { scale: 0.97 }}
      onClick={onClick}
    >
      {children}
    </motion.button>
  );
}

// ─── Exported: Tilt3DCard ─────────────────────────────────────────────────────
export function Tilt3DCard({ children, className = "", rm = false, style = {}, ...rest }) {
  const ref = useRef(null);
  const rx = useMotionValue(0); const ry = useMotionValue(0);
  const sx = useSpring(rx, SP);  const sy = useSpring(ry, SP);

  const move = useCallback((e) => {
    if (rm) return;
    const el = ref.current; if (!el) return;
    const { left, top, width, height } = el.getBoundingClientRect();
    ry.set(((e.clientX - left - width / 2) / (width / 2)) * 7);
    rx.set(-((e.clientY - top - height / 2) / (height / 2)) * 7);
  }, [rx, ry, rm]);

  const leave = useCallback(() => { rx.set(0); ry.set(0); }, [rx, ry]);

  return (
    <motion.div ref={ref} className={`t3d ${className}`}
      style={{ rotateX: sx, rotateY: sy, transformStyle: "preserve-3d", willChange: "transform", ...style }}
      onMouseMove={move} onMouseLeave={leave} {...rest}
    >
      {!rm && <span className="t3d-sheen" aria-hidden="true" />}
      {children}
    </motion.div>
  );
}

// ─── Exported: Rahat AI floating orb ─────────────────────────────────────────
export function RahatAiOrb({ onClick, rm = false }) {
  return (
    <motion.button className="hs-ai-orb" onClick={onClick}
      aria-label="Open Rahat AI voice and chat companion"
      whileHover={rm ? undefined : { scale: 1.11 }}
      whileTap={rm ? undefined : { scale: 0.92 }}
      transition={SP}
    >
      {!rm && (
        <>
          <motion.span className="hs-ai-ring r1"
            animate={{ scale: [1, 1.5, 1], opacity: [0.4, 0, 0.4] }}
            transition={{ duration: 2.6, repeat: Infinity }} />
          <motion.span className="hs-ai-ring r2"
            animate={{ scale: [1, 1.9, 1], opacity: [0.25, 0, 0.25] }}
            transition={{ duration: 2.6, repeat: Infinity, delay: 0.5 }} />
        </>
      )}
      <span className="hs-ai-core"><span className="hs-ai-lbl">AI</span></span>
    </motion.button>
  );
}

// ─── HOW IT WORKS section ────────────────────────────────────────────────────
const HOW_STEPS = [
  {
    num: "01",
    icon: "📍",
    title: "Tell us your location",
    desc: "Share your street, landmark, or tap 'Use my location'. No account needed.",
    color: "#FF7A68",
  },
  {
    num: "02",
    icon: "📋",
    title: "Describe what you need",
    desc: "Choose rescue, medical, food, or shelter. Mark if children or elderly are present.",
    color: "#EAD6B7",
  },
  {
    num: "03",
    icon: "🚁",
    title: "A team is dispatched",
    desc: "The response desk sees your request instantly. Track status with your ticket ID.",
    color: "#52c789",
  },
];

function HowStepCard({ step, index, scrollYProgress, rm }) {
  const opacity = useTransform(scrollYProgress, [index * 0.1, 0.25 + index * 0.12], [0, 1]);
  const y       = useTransform(scrollYProgress, [index * 0.1, 0.25 + index * 0.12], [50, 0]);
  const rotX    = useTransform(scrollYProgress, [index * 0.1, 0.25 + index * 0.12], [18, 0]);

  return (
    <motion.div className="hs-how-card"
      style={rm ? {} : { opacity, y, rotateX: rotX, transformPerspective: 800, transformOrigin: "top center" }}
    >
      <Tilt3DCard rm={rm} style={{ height: "100%" }}>
        <div className="hs-how-num" style={{ color: step.color }}>{step.num}</div>
        <div className="hs-how-icon" style={{ background: `${step.color}20`, color: step.color }}>{step.icon}</div>
        <h3 className="hs-how-title">{step.title}</h3>
        <p className="hs-how-desc">{step.desc}</p>
        <div className="hs-how-bar" style={{ background: step.color }} />
      </Tilt3DCard>
    </motion.div>
  );
}

function HowItWorks({ rm, lang = "en" }) {
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const t = getUiText(lang);
  const steps = lang === "ur"
    ? t.home.cards.slice(0, 3).map((c, idx) => ({
        num: `0${idx + 1}`,
        icon: HOW_STEPS[idx].icon,
        title: c.title,
        desc: c.desc,
        color: HOW_STEPS[idx].color
      }))
    : HOW_STEPS;
  return (
    <div ref={ref} className="hs-how-section">
      <motion.p className="eyebrow" style={{ textAlign: "center", marginBottom: 10 }}
        initial={{ opacity: 0 }} whileInView={{ opacity: 1 }} viewport={{ once: true }}>
        {lang === "ur" ? "استعمال کا آسان طریقہ" : "HOW IT WORKS"}
      </motion.p>
      <motion.h2 className="hs-section-h2"
        initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }}
        viewport={{ once: true }} transition={{ duration: 0.5 }}>
        {lang === "ur" ? "تین آسان مراحل میں فوری مدد" : "Three steps to get help"}
      </motion.h2>
      <div className="hs-how-grid">
        {steps.map((step, i) => (
          <HowStepCard key={step.num} step={step} index={i} scrollYProgress={scrollYProgress} rm={rm} />
        ))}
      </div>
    </div>
  );
}

// ─── Live KPI bar ─────────────────────────────────────────────────────────────
function KpiBar({ pending, assigned, free, food, auditCount, rm, lang = "en" }) {
  const tk = getUiText(lang).home.kpis;
  const kpis = [
    { label: tk.requests,                                             val: pending + assigned, color: "#FF7A68" },
    { label: lang === "ur" ? "تیار یونٹس" : "Active rescue units",    val: free,               color: "#EAD6B7" },
    { label: tk.food,                                                 val: food,               color: "#52c789" },
    { label: tk.audit,                                                val: auditCount,         color: "#7daeff" },
  ];
  return (
    <div className="hs-kpi-bar">
      {kpis.map(k => (
        <div className="hs-kpi" key={k.label}>
          <strong style={{ color: k.color }}><CountUp to={k.val} rm={rm} /></strong>
          <span>{k.label}</span>
        </div>
      ))}
    </div>
  );
}

// ─── Problem → Solution flow ─────────────────────────────────────────────────
const FLOW = [
  { label: "Scattered\nReports",  color: "#637087" },
  { label: "AI Priority\nTriage", color: "#FF7A68" },
  { label: "Safe\nDispatch",      color: "#EAD6B7" },
  { label: "Verified\nRecord",    color: "#52c789" },
];

function FlowNodeCard({ node, index, scrollYProgress, rm }) {
  const frac = index / (FLOW.length - 1);
  const opacity = useTransform(scrollYProgress, [frac * 0.5, frac * 0.5 + 0.3], [0, 1]);
  const scale   = useTransform(scrollYProgress, [frac * 0.5, frac * 0.5 + 0.3], [0.6, 1]);
  return (
    <motion.div className="hs-fn" style={rm ? {} : { opacity, scale }}>
      <div className="hs-fn-dot" style={{ background: node.color, boxShadow: `0 0 0 6px ${node.color}22` }} />
      <span className="hs-fn-lbl" style={{ color: node.color }}>
        {node.label.split("\n").map((l, j) => <span key={j} style={{ display: "block" }}>{l}</span>)}
      </span>
    </motion.div>
  );
}

function FlowTrack({ rm }) {
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 0.9", "end 0.4"] });
  const pathLen = useTransform(scrollYProgress, [0, 1], [0, 1]);
  return (
    <div ref={ref} className="hs-flow-wrap">
      <p className="eyebrow" style={{ textAlign: "center", marginBottom: 24 }}>BEHIND THE SCENES</p>
      <div className="hs-flow-track">
        <svg className="hs-flow-svg" viewBox="0 0 760 60" aria-hidden="true">
          <path d="M60,30 L700,30" fill="none" stroke="rgba(20,33,61,0.1)" strokeWidth="2" strokeDasharray="6 4" />
          {!rm && (
            <motion.path d="M60,30 L700,30" fill="none" stroke="url(#fg)" strokeWidth="3" strokeLinecap="round"
              style={{ pathLength: pathLen }} />
          )}
          <defs>
            <linearGradient id="fg" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%"   stopColor="#637087" />
              <stop offset="33%"  stopColor="#FF7A68" />
              <stop offset="66%"  stopColor="#EAD6B7" />
              <stop offset="100%" stopColor="#52c789" />
            </linearGradient>
          </defs>
        </svg>
        {FLOW.map((node, i) => (
          <FlowNodeCard key={node.label} node={node} index={i} scrollYProgress={scrollYProgress} rm={rm} />
        ))}
      </div>
    </div>
  );
}

// ─── Architecture exploder (for teachers / evaluators) ───────────────────────
const ARCH = [
  { lbl: "React 19 + Framer Motion UI",  color: "#FF7A68" },
  { lbl: "FastAPI / Java 21 SSE Gateway", color: "#EAD6B7" },
  { lbl: "ReentrantLock Concurrency",     color: "#7daeff" },
  { lbl: "SHA-256 Audit Hash Chain",      color: "#b48aff" },
  { lbl: "SQLite / PostgreSQL Storage",   color: "#52c789" },
];

function ArchDiagram({ rm }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="hs-arch-wrap">
      <p className="eyebrow" style={{ textAlign: "center", marginBottom: 10 }}>SYSTEM ARCHITECTURE</p>
      <p className="hs-arch-hint" onClick={() => setOpen(v => !v)} role="button" tabIndex={0}
        onKeyDown={e => e.key === "Enter" && setOpen(v => !v)}>
        {open ? "▲ Collapse layers" : "▼ Click to see how RahatRelay is built"}
      </p>
      <div className="hs-arch-stack">
        {ARCH.map((layer, i) => (
          <motion.div key={layer.lbl} className="hs-arch-layer"
            animate={{ y: rm ? 0 : open ? -(i * 54) : 0, zIndex: ARCH.length - i }}
            transition={{ type: "spring", stiffness: 200, damping: 28, delay: i * 0.04 }}
            style={{ borderColor: `${layer.color}44`, boxShadow: open ? `0 ${14}px 32px ${layer.color}18` : "none" }}
          >
            <span className="hs-arch-dot" style={{ background: layer.color }} />
            <span className="hs-arch-lbl">{layer.lbl}</span>
            <span className="hs-arch-idx" style={{ color: layer.color }}>L{ARCH.length - 1 - i}</span>
          </motion.div>
        ))}
      </div>
    </div>
  );
}

// ─── Main HeroStage export ────────────────────────────────────────────────────
export default function HeroStage({
  pendingCount = 0,
  assignedCount = 0,
  freeResourceCount = 0,
  foodBoxCount = 0,
  auditCount = 0,
  isSignedIn = false,
  username = "",
  displayName = "",
  lang = "en",
  live = false,
  onNavigate,
  onOpenVoice,
  reduceMotion: propRM = false,
}) {
  const sysRM = useReducedMotion();
  const rm = propRM || sysRM;

  const stageRef = useRef(null);
  const rootRef = useRef(null);
  // Pause every continuous animation while the hero is off-screen so it never
  // competes with the rest of the page for compositor / main-thread time.
  const inView = useInView(rootRef, { amount: 0.03 });
  const rmRender = rm || !inView;
  const rx = useMotionValue(0);
  const ry = useMotionValue(0);
  const srx = useSpring(rx, SP);
  const sry = useSpring(ry, SP);

  // Idle breathing on touch devices
  useEffect(() => {
    if (rm || !inView) return;
    const fine = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
    if (fine) return;
    let raf;
    const t0 = performance.now();
    const tick = (now) => {
      const t = (now - t0) / 1000;
      rx.set(Math.sin(t * 0.4) * 2.4);
      ry.set(Math.cos(t * 0.3) * 2.9);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [rx, ry, rm, inView]);

  const onMove = useCallback((e) => {
    if (rm) return;
    const el = stageRef.current; if (!el) return;
    const { left, top, width, height } = el.getBoundingClientRect();
    ry.set(((e.clientX - left - width / 2) / (width / 2)) * TILT);
    rx.set(-((e.clientY - top - height / 2) / (height / 2)) * TILT * 0.5);
  }, [rx, ry, rm]);

  const onLeave = useCallback(() => { rx.set(0); ry.set(0); }, [rx, ry]);

  const who = displayName || username;
  const greeting = isSignedIn
    ? (lang === "ur" ? `السلام علیکم، ${who}!` : `Assalam-o-Alaikum, ${who}!`)
    : null;
  const t = getUiText(lang);

  return (
    <div ref={rootRef} className="hs-root">
      {/* ══ 3D STAGE ═══════════════════════════════════════════════ */}
      <div ref={stageRef} className="hs-stage-wrap"
        onMouseMove={onMove} onMouseLeave={onLeave}
        style={{ perspective: "1200px" }}
      >
        <motion.div className="hs-stage"
          style={{ rotateX: srx, rotateY: sry, transformStyle: "preserve-3d", willChange: "transform" }}
        >
          {/* L0 ── Deep background */}
          <div className="hs-layer l0" style={{ transform: "translateZ(-120px) scale(1.12)" }}>
            <DeepBackground rm={rmRender} />
          </div>

          {/* L1 ── Sector radar */}
          <div className="hs-layer l1" style={{ transform: "translateZ(-60px) scale(1.06)" }}>
            <RadarSlab pending={pendingCount} assigned={assignedCount} free={freeResourceCount} rm={rmRender} />
          </div>

          {/* L2 ── Telemetry chips */}
          <div className="hs-layer l2" style={{ transform: "translateZ(0px)" }}>
            <Chip label="LIVE TRIAGE"    value={pendingCount}  color="#FF7A68" sub="Requests in queue" delay={0.10} rm={rmRender} />
            <Chip label="SHA-256 CHAIN"  value="✓"            color="#52c789" sub={`${auditCount} records`}       delay={0.22} rm={rmRender} />
            <Chip label="OFFLINE READY"  value={live?"SYNC":"LOCAL"} color="#EAD6B7" sub={live ? "SSE connected" : "Works without internet"} delay={0.34} rm={rmRender} />
          </div>

          {/* L3 ── Headline + CTAs */}
          <div className="hs-layer l3" style={{ transform: "translateZ(60px)" }}>
            <div className="hs-copy">
              {greeting && (
                <motion.p className="hs-greeting"
                  initial={{ opacity: 0, y: -10 }} animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.5 }}>
                  {greeting}
                </motion.p>
              )}

              <p className="hs-eyebrow">
                <motion.span className="hs-dot-pulse"
                  animate={rmRender ? {} : { scale: [1, 1.5, 1], opacity: [1, 0.4, 1] }}
                  transition={{ duration: 2, repeat: Infinity }} />
                {t.home.eyebrow}
              </p>

              <motion.h1 className="hs-h1"
                initial={{ opacity: 0, y: 32 }} animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.72, ease: [0.22, 1, 0.36, 1] }}>
                {t.home.titleLead}<br />
                <span className="hs-h1-accent">{t.home.titleAccent}</span>
              </motion.h1>

              <motion.p className="hs-tagline"
                initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.72, delay: 0.14, ease: [0.22, 1, 0.36, 1] }}>
                {t.home.tagline}
              </motion.p>

              <motion.div className="hs-cta-row"
                initial={{ opacity: 0, y: 18 }} animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.65, delay: 0.26, ease: [0.22, 1, 0.36, 1] }}>
                <MagBtn className="cta-primary" onClick={() => onNavigate("resident")} rm={rm}>
                  🆘 {t.home.ctaHelp}
                </MagBtn>
                <MagBtn className="cta-secondary" onClick={() => onNavigate("relief")} rm={rm}>
                  🍲 {t.home.ctaFood}
                </MagBtn>
                <MagBtn className="cta-secondary" onClick={() => onNavigate(isSignedIn ? "tracker" : "account")} rm={rm}>
                  {isSignedIn ? `📋 ${t.nav.pages.tracker}` : `🔐 ${t.home.ctaSignIn}`}
                </MagBtn>
                <MagBtn className="cta-ai" onClick={onOpenVoice} rm={rm}>
                  🎙 {t.home.ctaAi}
                </MagBtn>
              </motion.div>

              <div className="hs-trust">
                {t.home.trust.map((item) => (
                  <span key={item}>✓ {item}</span>
                ))}
              </div>
            </div>
          </div>
        </motion.div>
      </div>

      {/* ══ BELOW-FOLD SCROLL SECTIONS ════════════════════════════ */}
      <KpiBar
        pending={pendingCount} assigned={assignedCount}
        free={freeResourceCount} food={foodBoxCount}
        auditCount={auditCount} rm={rmRender} lang={lang}
      />

      <HowItWorks rm={rmRender} lang={lang} />

      <FlowTrack rm={rmRender} />

      <ArchDiagram rm={rmRender} />
    </div>
  );
}
