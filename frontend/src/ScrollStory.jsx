/**
 * ScrollStory — 5-chapter cinematic sticky scroll story for the RahatRelay home page.
 *
 * Architecture: a ~420vh tall <section> whose inner stage is `position: sticky`
 * pinned for the full scroll. Every transition is driven from ONE scrollYProgress
 * wrapped in a spring (stiffness 120 / damping 24 / mass 0.4).
 *
 * Chapters (progress ranges) + POV + pacing:
 *   01 The Chaos              0.00 → 0.20   Resident POV    pace: tension
 *   02 One Calm Signal (Orb)  0.20 → 0.40   Triage Engine   pace: tension
 *   03 Zero-Conflict Dispatch 0.40 → 0.65   Coordinator POV pace: lock
 *   04 Proof That Cannot Be Faked  0.65 → 0.82   Auditor POV  pace: lock
 *   05 Beyond the Flood       0.82 → 1.00   Homeowner POV   pace: calm
 *
 * Character-driven upgrades:
 *   • Persistent Subject Thread (#RR-409) carried across every chapter.
 *   • POV tags + cadence variety (fast drift → crisp lock-in → warm calm).
 *   • Failure-mode "what-if" cutaways (409 conflict, signal drop, safety gate).
 *   • Story timeline rail with timestamps + click-to-seek + Auto-Play toggle.
 *
 * Only GPU-composited properties are animated: transform + opacity + SVG pathLength.
 * No 3D libraries, no CDN assets — 100% offline. Respects both `prefers-reduced-motion`
 * and the app-level "Reduce motion" toggle by rendering a clean static showcase.
 */

import { AnimatePresence, motion, useInView, useMotionValueEvent, useScroll, useSpring, useTransform } from "framer-motion";
import { Fragment, useCallback, useEffect, useRef, useState } from "react";
import { Tilt3DCard } from "./HeroStage.jsx";
import { getUiText } from "./i18n.js";

// ─── Palette ─────────────────────────────────────────────────────────────────
const CORAL = "#FF6B5B";
const BRASS = "#E0A96D";
const EMERALD = "#34D399";

// ─── Chapter metadata (indicator + timeline rail + active tracking) ──────────
const CHAPTERS = [
  { id: "01", label: "Chaos", jump: 0.10, time: "T 02:14", pov: "Resident POV", pace: "tension" },
  { id: "02", label: "Signal", jump: 0.30, time: "T 02:16", pov: "Triage Engine", pace: "tension" },
  { id: "03", label: "Dispatch", jump: 0.52, time: "T 02:18", pov: "Coordinator POV", pace: "lock" },
  { id: "04", label: "Proof", jump: 0.73, time: "T 02:24", pov: "Auditor POV", pace: "lock" },
  { id: "05", label: "Beyond", jump: 0.92, time: "Day 365", pov: "Homeowner POV", pace: "calm" },
];
const BOUNDS = [0, 0.20, 0.40, 0.65, 0.82];

const SPRING = { stiffness: 120, damping: 24, mass: 0.4 };
// Cadence variety: how far each chapter drifts as it crosses the stage.
const PACE_TRAVEL = { tension: 40, lock: 20, calm: 16 };

// ─── Persistent subject thread — ONE incident evolving across chapters ───────
const THREAD_STATES = [
  { stage: "raw", tone: "coral", head: "INTAKE", val: "“Sector B paani! 5 log…”", sub: "voice note · 11s · roman-urdu", chip: "raw fragment" },
  { stage: "slots", tone: "brass", head: "EXTRACTED", val: "Sector B · 5 people · MED+KID", sub: "confidence 88% · rule+ai", chip: "structured" },
  { stage: "target", tone: "emerald", head: "DISPATCHED", val: "BOAT-01 → Sector B", sub: "atomic lock · eta 6 min", chip: "locked" },
  { stage: "hash", tone: "emerald", head: "LEDGERED", val: "3b04…d18a ↗ a91f…7c2e", sub: "prev-hash chained", chip: "sha-256" },
  { stage: "verified", tone: "emerald", head: "CLOSED", val: "Relief delivered ✓", sub: "tamper-proof seal", chip: "verified" },
];

// Scattered chaos message cards (fractional offsets from stage centre).
const MSG_CARDS = [
  { text: "Sector B paani!", fx: -0.30, fy: -0.24, rot: -7, tone: "coral" },
  { text: "Boat kahan hai?", fx: 0.30, fy: -0.28, rot: 6, tone: "brass" },
  { text: "No internet!", fx: -0.34, fy: 0.14, rot: 4, tone: "navy" },
  { text: "Gas leak kitchen", fx: 0.32, fy: 0.20, rot: -5, tone: "coral" },
  { text: "Missed call x4", fx: -0.10, fy: 0.36, rot: 3, tone: "brass" },
];

const LEDGER_BLOCKS = [
  { id: "#01", hash: "a91f…7c2e", sub: "Request logged" },
  { id: "#02", hash: "3b04…d18a", sub: "Boat assigned" },
  { id: "#03", hash: "f7c9…01b5", sub: "Relief delivered" },
];

const BEYOND_CARDS = [
  { icon: "🆘", title: "Emergency Flood Relief", desc: "Triage, Boats, Offline SMS", fx: -1, tone: "coral" },
  { icon: "🛠", title: "Home Help & PKR Advisor", desc: "DIY Safe vs Pro, Urdu/EN Voice", fx: 0, tone: "brass" },
  { icon: "🏪", title: "Local Brands & Providers", desc: "Atomic Worker Booking", fx: 1, tone: "emerald" },
];

// ─── prefers-reduced-motion hook ─────────────────────────────────────────────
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

// ─── Measure the sticky stage (for card scatter offsets) ─────────────────────
function useStageSize(ref) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const update = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return size;
}

// ─── Animated count-up number ────────────────────────────────────────────────
function CountUp({ to, rm }) {
  const [v, setV] = useState(0);
  useEffect(() => {
    if (rm) { setV(to); return; }
    const dur = 1100, start = performance.now();
    const tick = (now) => {
      const p = Math.min((now - start) / dur, 1);
      const e = 1 - Math.pow(1 - p, 3);
      setV(Math.round(to * e));
      if (p < 1) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }, [to, rm]);
  return <>{v}</>;
}

const wavePath = (y) =>
  `M-20,${y} C180,${y - 24} 360,${y + 26} 560,${y - 14} S900,${y + 24} 1120,${y - 12} S1380,${y + 20} 1460,${y}`;

// ─── POV tag (Resident / Triage / Coordinator / Auditor / Homeowner) ─────────
function PovTag({ pov, tone = "brass" }) {
  return (
    <span className={`ss-pov tone-${tone}`}>
      <span className="ss-pov-dot" aria-hidden="true" />
      {pov}
    </span>
  );
}

// ─── Persistent Subject Thread card (#RR-409) ────────────────────────────────
function SubjectThread({ index }) {
  const i = Math.max(0, Math.min(index, THREAD_STATES.length - 1));
  const state = THREAD_STATES[i];
  return (
    <div className={`ss-thread tone-${state.tone}`} aria-label="Incident RR-409 subject thread">
      <div className="ss-thread-rail" aria-hidden="true">
        {THREAD_STATES.map((s, n) => (
          <span key={s.stage} className={`ss-thread-node ${n <= i ? "is-on" : ""} ${n === i ? "is-cur" : ""}`} />
        ))}
      </div>
      <div className="ss-thread-body">
        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={state.stage}
            className="ss-thread-card"
            initial={{ opacity: 0, y: 12, x: -6 }}
            animate={{ opacity: 1, y: 0, x: 0 }}
            exit={{ opacity: 0, y: -12, x: 6 }}
            transition={{ duration: 0.34, ease: [0.22, 1, 0.36, 1] }}
          >
            <div className="ss-thread-top">
              <span className="ss-thread-id">#RR-409</span>
              <span className="ss-thread-tag">{state.head}</span>
            </div>
            <span className="ss-thread-val">{state.val}</span>
            <span className="ss-thread-sub">{state.sub}</span>
            <span className="ss-thread-chip">{state.chip}</span>
          </motion.div>
        </AnimatePresence>
      </div>
    </div>
  );
}

// ─── Chapter 02: Rahat AI Orb ────────────────────────────────────────────────
function Orb({ rm }) {
  return (
    <div className="ss-orb">
      <span className="ss-orb-halo" aria-hidden="true" />
      {!rm && (
        <>
          <motion.span className="ss-orb-ring r1" aria-hidden="true"
            animate={{ rotate: 360 }} transition={{ duration: 16, repeat: Infinity, ease: "linear" }} />
          <motion.span className="ss-orb-ring r2" aria-hidden="true"
            animate={{ rotate: -360 }} transition={{ duration: 24, repeat: Infinity, ease: "linear" }} />
        </>
      )}
      <span className="ss-orb-core">
        <span className="ss-orb-lbl">RAHAT AI</span>
        <div className="ss-wave" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6].map((i) => (
            <motion.i key={i}
              animate={rm ? {} : { scaleY: [0.35, 1, 0.4, 0.8, 0.35] }}
              transition={{ duration: 1.1, repeat: Infinity, delay: i * 0.08, ease: "easeInOut" }} />
          ))}
        </div>
      </span>
    </div>
  );
}

// ─── Chapter 01: converging chaos cards ──────────────────────────────────────
function MsgCard({ card, converge, size }) {
  const x = useTransform(converge, [0, 1], [card.fx * (size.w || 900), 0]);
  const y = useTransform(converge, [0, 1], [card.fy * (size.h || 600), 0]);
  const scale = useTransform(converge, [0, 1], [1, 0.22]);
  return (
    <motion.div className={`ss-msg tone-${card.tone}`}
      style={{ x, y, scale, rotate: card.rot }} aria-hidden="true">
      <span className="ss-msg-dot" />
      <span>{card.text}</span>
    </motion.div>
  );
}

function FloatingCards({ progress, size }) {
  const converge = useTransform(progress, [0.22, 0.34], [0, 1]);
  const opacity = useTransform(progress, [0, 0.04, 0.30, 0.37], [0, 1, 1, 0]);
  const drift = useTransform(progress, [0, 0.20], [22, -22]);
  return (
    <motion.div className="ss-cards" style={{ opacity }} aria-hidden="true">
      <motion.div className="ss-cards-inner" style={{ y: drift }}>
        {MSG_CARDS.map((c, i) => (
          <div className="ss-card-slot" key={i} style={{ left: "50%", top: "50%" }}>
            <MsgCard card={c} converge={converge} size={size} />
          </div>
        ))}
      </motion.div>
    </motion.div>
  );
}

// ─── Ambient background (cool → warm glow for chapter 05) ────────────────────
function Ambient({ progress }) {
  const warm = useTransform(progress, [0.80, 0.94], [0, 1]);
  return (
    <div className="ss-ambient" aria-hidden="true">
      <div className="ss-grid" />
      <div className="ss-glow ss-glow-cool" />
      <motion.div className="ss-glow ss-glow-warm" style={{ opacity: warm }} />
    </div>
  );
}

// ─── Chapter wrapper (absolute layer, cross-fade in/out + pace cadence) ──────
function Chapter({ progress, range, outs = [0, 1, 1, 0], className = "", pace = "tension", children }) {
  const opacity = useTransform(progress, range, outs);
  const travel = PACE_TRAVEL[pace] ?? 26;
  const y = useTransform(progress, [range[0], range[3]], [travel, -travel]);
  const scale = useTransform(progress, [range[0], range[1]], [0.97, 1]);
  return (
    <motion.div className={`ss-chapter pace-${pace} ${className}`} style={{ opacity, y, scale }}>
      {children}
    </motion.div>
  );
}

// ─── Chapter 01 content ──────────────────────────────────────────────────────
function Ch1Content({ progress }) {
  const rise = useTransform(progress, [0, 0.20], [70, 0]);
  return (
    <>
      <div className="ss-copy">
        <PovTag pov="Resident POV" tone="coral" />
        <p className="ss-eyebrow">CHAPTER 01 — THE CHAOS</p>
        <h2 className="ss-h2">
          Jab sailaab aata hai,<br />
          madad nahi — <em className="ss-em ss-em-coral">coordination tootti hai.</em>
        </h2>
      </div>
      <motion.div className="ss-waves" style={{ y: rise }} aria-hidden="true">
        <svg viewBox="0 0 1440 300" preserveAspectRatio="none">
          {[70, 130, 190, 250].map((y, i) => (
            <path key={i} d={wavePath(y)} fill="none"
              stroke={i % 2 ? `${BRASS}33` : `${CORAL}3a`} strokeWidth="1.4" />
          ))}
        </svg>
      </motion.div>
    </>
  );
}

// ─── Chapter 02 cutaway: Signal Drop → Local Outbox handoff ──────────────────
function CutSignal({ progress }) {
  const dropOp = useTransform(progress, [0.30, 0.335, 0.375, 0.405], [0, 1, 1, 0]);
  const outOp = useTransform(progress, [0.355, 0.385, 0.44, 0.47], [0, 1, 1, 0]);
  const outX = useTransform(progress, [0.355, 0.42], [18, 0]);
  const arrow = useTransform(progress, [0.335, 0.38, 0.44, 0.47], [0, 1, 1, 0]);
  return (
    <div className="ss-cut ss-cut-signal" aria-hidden="true">
      <motion.div className="ss-cut-card tone-coral" style={{ opacity: dropOp }}>
        <span className="ss-cut-badge">SIGNAL DROP</span>
        <span className="ss-cut-line">Gateway unreachable</span>
        <span className="ss-cut-note">no internet · still capturing</span>
      </motion.div>
      <motion.span className="ss-cut-arrow" style={{ opacity: arrow, scaleY: arrow }} aria-hidden="true">↓</motion.span>
      <motion.div className="ss-cut-card tone-emerald" style={{ opacity: outOp, x: outX }}>
        <span className="ss-cut-badge">LOCAL OUTBOX</span>
        <span className="ss-cut-line">3 queued · rule fallback</span>
        <span className="ss-cut-note">syncs automatically on reconnect</span>
      </motion.div>
    </div>
  );
}

// ─── Chapter 02 content ──────────────────────────────────────────────────────
function Ch2Content({ progress, rm }) {
  const orbScale = useTransform(progress, [0.20, 0.30], [0.35, 1]);
  const orbOp = useTransform(progress, [0.20, 0.28], [0, 1]);
  const slotOp = useTransform(progress, [0.30, 0.38], [0, 1]);
  const slotY = useTransform(progress, [0.30, 0.38], [30, 0]);
  return (
    <>
      <motion.div className="ss-orb-wrap" style={{ scale: orbScale, opacity: orbOp }}>
        <Orb rm={rm} />
      </motion.div>
      <motion.div className="ss-slot-card" style={{ opacity: slotOp, y: slotY }}>
        <div className="ss-slot-head">
          <span className="ss-slot-badge">SLOT EXTRACTED</span>
          <span className="ss-slot-mode">AI Online / Local Offline</span>
        </div>
        <div className="ss-slot-chips">
          <span className="ss-chip">Sector B</span>
          <span className="ss-chip">5 people</span>
          <span className="ss-chip">MED+KID</span>
          <span className="ss-chip ss-chip-score">Score 88</span>
        </div>
      </motion.div>
      <CutSignal progress={progress} />
      <div className="ss-copy ss-copy-lower">
        <PovTag pov="Triage Engine" tone="brass" />
        <h2 className="ss-h2">
          Awaaz ho, SMS ho, ya Offline — <em className="ss-em ss-em-brass">Rahat AI</em> har pukaar ko samajhta hai.
        </h2>
      </div>
    </>
  );
}

// ─── Chapter 03 cutaway: 409 Conflict deflected by atomic lock ───────────────
function Cut409({ progress }) {
  const op = useTransform(progress, [0.46, 0.49, 0.54, 0.575], [0, 1, 1, 0]);
  const x = useTransform(progress, [0.46, 0.575], [0, -78]);
  const y = useTransform(progress, [0.46, 0.575], [0, -16]);
  const scale = useTransform(progress, [0.46, 0.49], [0.92, 1]);
  const shield = useTransform(progress, [0.49, 0.53, 0.575], [0, 1, 1]);
  return (
    <div className="ss-cut ss-cut-409" aria-hidden="true">
      <motion.div className="ss-cut-card tone-coral" style={{ opacity: op, x, y, scale }}>
        <span className="ss-cut-badge">409 CONFLICT</span>
        <span className="ss-cut-line">Double-Assign Blocked</span>
        <span className="ss-cut-note">duplicate claim rejected</span>
      </motion.div>
      <motion.span className="ss-cut-shield" style={{ opacity: shield }} aria-hidden="true">🔒 atomic lock</motion.span>
    </div>
  );
}

// ─── Chapter 03 content (isometric Sector A–D map) ───────────────────────────
const SECTORS = [[180, 150, "A"], [450, 150, "B"], [180, 320, "C"], [450, 320, "D"]];
const ROUTE_D = "M120,380 L450,150";

function Ch3Content({ progress, rm }) {
  const rotX = useTransform(progress, [0.42, 0.62], [58, 44]);
  const route = useTransform(progress, [0.50, 0.62], [0, 1]);
  const dx = useTransform(route, [0, 1], [0, 330]);
  const dy = useTransform(route, [0, 1], [0, -230]);
  const badgeOp = useTransform(progress, [0.60, 0.65], [0, 1]);
  const badgeS = useTransform(progress, [0.60, 0.65], [0.8, 1]);
  return (
    <>
      <div className="ss-copy ss-copy-upper">
        <PovTag pov="Coordinator POV" tone="emerald" />
        <p className="ss-eyebrow">CHAPTER 03 — ZERO-CONFLICT DISPATCH</p>
      </div>
      <div className="ss-map-persp">
        <motion.div className="ss-map" style={{ rotateX: rotX }}>
          <svg className="ss-map-svg" viewBox="0 0 640 460" aria-hidden="true">
            {SECTORS.map(([cx, cy, lbl]) => (
              <g key={lbl} className="ss-sector">
                <polygon className="ss-sector-tile"
                  points={`${cx},${cy - 62} ${cx + 108},${cy} ${cx},${cy + 62} ${cx - 108},${cy}`} />
                <text x={cx} y={cy + 6} className="ss-sector-lbl">SECTOR {lbl}</text>
              </g>
            ))}
            <path d={ROUTE_D} fill="none" stroke={`${EMERALD}2a`} strokeWidth="3" strokeDasharray="8 7" />
            <motion.path d={ROUTE_D} fill="none" stroke={EMERALD} strokeWidth="3.5"
              strokeLinecap="round" style={{ pathLength: route }} />
            <motion.g style={{ x: dx, y: dy }}>
              <circle cx={120} cy={380} r={16} fill={`${EMERALD}22`} />
              <circle cx={120} cy={380} r={8} fill={EMERALD} />
            </motion.g>
            <text x={120} y={410} textAnchor="middle" className="ss-route-lbl">BOAT-01</text>
          </svg>
          <motion.div className="ss-badge ss-badge-emerald"
            style={{ opacity: badgeOp, scale: badgeS }}>
            Double-Booking Blocked ✓
          </motion.div>
        </motion.div>
      </div>
      <Cut409 progress={progress} />
      <div className="ss-copy ss-copy-lower">
        <h2 className="ss-h2">
          Har second qeemti hai — <em className="ss-em ss-em-emerald">atomic locks</em> ke sath zero conflict dispatch.
        </h2>
      </div>
    </>
  );
}

// ─── Chapter 04 content (SHA-256 ledger) ─────────────────────────────────────
function LedgerBlock({ progress, index, block }) {
  const s = 0.66 + index * 0.035;
  const opacity = useTransform(progress, [s, s + 0.04], [0, 1]);
  const y = useTransform(progress, [s, s + 0.04], [40, 0]);
  const rotateY = useTransform(progress, [s, s + 0.05], [-38, 0]);
  const link = useTransform(progress, [s - 0.02, s + 0.04], [0, 1]);
  return (
    <>
      {index > 0 && (
        <motion.span className="ss-link" aria-hidden="true" style={{ scaleX: link }} />
      )}
      <motion.div className="ss-block"
        style={{ opacity, y, rotateY, transformPerspective: 900 }}>
        <span className="ss-block-id">{block.id}</span>
        <span className="ss-block-hash">{block.hash}</span>
        <span className="ss-block-sub">{block.sub}</span>
        <span className="ss-lock" aria-hidden="true">🔒</span>
      </motion.div>
    </>
  );
}

function Ch4Content({ progress, rm, auditCount, foodBoxCount }) {
  const [live, setLive] = useState(false);
  useMotionValueEvent(progress, "change", (v) => { if (v >= 0.63) setLive(true); });
  const sealOp = useTransform(progress, [0.74, 0.79], [0, 1]);
  const sealS = useTransform(progress, [0.74, 0.79], [0.8, 1]);
  return (
    <>
      <div className="ss-copy ss-copy-upper">
        <PovTag pov="Auditor POV" tone="emerald" />
        <p className="ss-eyebrow">CHAPTER 04 — PROOF THAT CANNOT BE FAKED</p>
      </div>
      <div className="ss-ledger">
        {LEDGER_BLOCKS.map((b, i) => (
          <Fragment key={b.id}>
            <LedgerBlock progress={progress} index={i} block={b} />
          </Fragment>
        ))}
      </div>
      <motion.div className="ss-seal" style={{ opacity: sealOp, scale: sealS }}>
        SHA-256 Verified ✓
      </motion.div>
      <div className="ss-kpis">
        <div className="ss-kpi">
          <strong>{live ? <CountUp to={auditCount} rm={rm} /> : 0}</strong>
          <span>Verified audit records</span>
        </div>
        <div className="ss-kpi">
          <strong>{live ? <CountUp to={foodBoxCount} rm={rm} /> : 0}</strong>
          <span>Food boxes ready</span>
        </div>
      </div>
      <div className="ss-copy ss-copy-lower">
        <h2 className="ss-h2">
          Har boond, har box, har mission — <em className="ss-em ss-em-emerald">tamper-proof</em> record mein mehfooz.
        </h2>
      </div>
    </>
  );
}

// ─── Chapter 05 cutaway: CALL_PROFESSIONAL gate → PKR parts/labour split ─────
function CutPro({ progress }) {
  const hazardOp = useTransform(progress, [0.845, 0.87, 0.90, 0.925], [0, 1, 1, 0]);
  const gateOp = useTransform(progress, [0.862, 0.882, 0.905, 0.925], [0, 1, 1, 0]);
  const gateSnap = useTransform(progress, [0.862, 0.892], [0.25, 1]);
  const pkrOp = useTransform(progress, [0.90, 0.935, 0.98, 1], [0, 1, 1, 1]);
  const pkrY = useTransform(progress, [0.90, 0.935], [16, 0]);
  return (
    <div className="ss-cut ss-cut-pro" aria-hidden="true">
      <motion.div className="ss-cut-card tone-coral" style={{ opacity: hazardOp }}>
        <span className="ss-cut-badge">HAZARD ⚠</span>
        <span className="ss-cut-line">Gas leak detected</span>
        <span className="ss-cut-note">DIY unsafe · escalate</span>
      </motion.div>
      <motion.div className="ss-cut-gate" style={{ opacity: gateOp, scaleY: gateSnap }}>
        CALL_PROFESSIONAL
      </motion.div>
      <motion.div className="ss-cut-card tone-brass" style={{ opacity: pkrOp, y: pkrY }}>
        <span className="ss-cut-badge">PKR SPLIT</span>
        <span className="ss-cut-line">Parts Rs 4,200 · Labour Rs 1,800</span>
        <span className="ss-cut-note">licensed provider · warranty</span>
      </motion.div>
    </div>
  );
}

// ─── Chapter 05 content (3 fan-out tilt cards + CTAs) ────────────────────────
function BeyondCard({ card, progress, rm }) {
  const opacity = useTransform(progress, [0.84, 0.90], [0, 1]);
  const y = useTransform(progress, [0.84, 0.90], [54, 0]);
  const x = useTransform(progress, [0.84, 0.94], [card.fx * 40, card.fx * 132]);
  const rotate = useTransform(progress, [0.84, 0.94], [0, card.fx * 6]);
  return (
    <motion.div className={`ss-bcard-wrap tone-${card.tone}`} style={{ opacity, y, x, rotate }}>
      <Tilt3DCard rm={rm} className="ss-bcard">
        <span className="ss-bcard-icon" aria-hidden="true">{card.icon}</span>
        <h3>{card.title}</h3>
        <p>{card.desc}</p>
        <span className="ss-bcard-bar" aria-hidden="true" />
      </Tilt3DCard>
    </motion.div>
  );
}

function ChapterCtas({ onNavigate, onOpenVoice, lang = "en" }) {
  const t = getUiText(lang);
  return (
    <div className="ss-cta">
      <button type="button" className="ss-btn ss-btn-primary" onClick={() => onNavigate("resident")}>{t.home.ctaHelp}</button>
      <button type="button" className="ss-btn ss-btn-ghost" onClick={() => onNavigate("relief")}>{t.home.ctaFood}</button>
      <button type="button" className="ss-btn ss-btn-ghost" onClick={() => onNavigate("homehelp")}>{t.nav.pages.homehelp}</button>
      <button type="button" className="ss-btn ss-btn-ai" onClick={onOpenVoice}>{t.home.ctaAi}</button>
    </div>
  );
}

function Ch5Content({ progress, rm, onNavigate, onOpenVoice, lang = "en" }) {
  const ch5 = getUiText(lang).home.storyChapters[4];
  return (
    <>
      <div className="ss-copy ss-copy-upper">
        <PovTag pov={lang === "ur" ? ch5.badge : "Homeowner POV"} tone="brass" />
        <p className="ss-eyebrow">{lang === "ur" ? ch5.badge : "CHAPTER 05 — BEYOND THE FLOOD"}</p>
        <h2 className="ss-h2">
          {lang === "ur" ? ch5.title : (
            <>Sirf emergency mein nahi — <em className="ss-em ss-em-brass">har din, har ghar ke saath.</em></>
          )}
        </h2>
      </div>
      <div className="ss-beyond">
        {BEYOND_CARDS.map((c) => (
          <BeyondCard key={c.title} card={c} progress={progress} rm={rm} />
        ))}
      </div>
      <CutPro progress={progress} />
      <ChapterCtas onNavigate={onNavigate} onOpenVoice={onOpenVoice} lang={lang} />
    </>
  );
}

// ─── Chapter indicator (clickable 01–05 dots) ────────────────────────────────
function ChapterIndicator({ active, onJump }) {
  return (
    <nav className="ss-indicator" aria-label="Chapters">
      {CHAPTERS.map((ch, i) => (
        <button type="button" key={ch.id}
          className={`ss-dot ${active === i ? "is-active" : ""}`}
          onClick={() => onJump(ch.jump)}
          aria-label={`Chapter ${ch.id}: ${ch.label}`}
          aria-current={active === i ? "true" : undefined}>
          <span className="ss-dot-mark" />
          <span className="ss-dot-label">{ch.id}</span>
        </button>
      ))}
    </nav>
  );
}

// ─── Story timeline rail (timestamps + seek) + documentary Auto-Play ─────────
function TimelineRail({ active, onJump, progress, autoPlay, onToggleAuto }) {
  return (
    <div className="ss-timeline" role="navigation" aria-label="Story timeline">
      <div className="ss-timeline-track">
        <span className="ss-timeline-line" aria-hidden="true" />
        <motion.span className="ss-timeline-fill" style={{ scaleX: progress }} aria-hidden="true" />
        {CHAPTERS.map((ch, i) => (
          <button type="button" key={ch.id}
            className={`ss-timeline-tick ${active === i ? "is-active" : ""}`}
            onClick={() => onJump(ch.jump)}
            aria-label={`Seek to ${ch.time} — ${ch.label} (${ch.pov})`}
            aria-current={active === i ? "true" : undefined}>
            <span className="ss-timeline-node" />
            <span className="ss-timeline-time">{ch.time}</span>
            <span className="ss-timeline-lbl">{ch.label}</span>
          </button>
        ))}
      </div>
      <button type="button" className={`ss-autoplay ${autoPlay ? "is-on" : ""}`}
        onClick={onToggleAuto} aria-pressed={autoPlay}>
        <span className="ss-autoplay-ic" aria-hidden="true">{autoPlay ? "❚❚" : "▶"}</span>
        <span className="ss-autoplay-txt">{autoPlay ? "Pause Story" : "Auto-Play Story"}</span>
      </button>
    </div>
  );
}

function ScrollHint({ progress }) {
  const opacity = useTransform(progress, [0, 0.03], [1, 0]);
  return (
    <motion.div className="ss-hint" style={{ opacity }} aria-hidden="true">
      <span>Scroll</span>
      <i />
    </motion.div>
  );
}

// ─── Sticky animated stage ───────────────────────────────────────────────────
function StickyStage({ progress, active, onJump, rm, frozen = false, onNavigate, onOpenVoice, auditCount, foodBoxCount, autoPlay, onToggleAuto, lang = "en" }) {
  const stageRef = useRef(null);
  const size = useStageSize(stageRef);
  // When the whole story is off-screen, treat the inner loops as reduced-motion
  // so orb rings / waveform / tilt stop ticking — scroll transforms are untouched.
  const motionRM = rm || frozen;
  return (
    <div ref={stageRef} className="ss-sticky">
      <Ambient progress={progress} />
      <div className="ss-scene">
        <Chapter progress={progress} range={[0, 0.03, 0.17, 0.22]} pace="tension" className="ss-ch-ch1">
          <Ch1Content progress={progress} />
        </Chapter>

        <Chapter progress={progress} range={[0.18, 0.24, 0.37, 0.42]} pace="tension" className="ss-ch-ch2">
          <Ch2Content progress={progress} rm={motionRM} />
        </Chapter>

        <Chapter progress={progress} range={[0.38, 0.44, 0.62, 0.67]} pace="lock" className="ss-ch-ch3">
          <Ch3Content progress={progress} rm={motionRM} />
        </Chapter>

        <Chapter progress={progress} range={[0.63, 0.68, 0.80, 0.84]} pace="lock" className="ss-ch-ch4">
          <Ch4Content progress={progress} rm={motionRM} auditCount={auditCount} foodBoxCount={foodBoxCount} />
        </Chapter>

        <Chapter progress={progress} range={[0.81, 0.86, 0.97, 1.0]} outs={[0, 1, 1, 1]} pace="calm" className="ss-ch-ch5">
          <Ch5Content progress={progress} rm={motionRM} onNavigate={onNavigate} onOpenVoice={onOpenVoice} lang={lang} />
        </Chapter>
      </div>
      <FloatingCards progress={progress} size={size} />
      <SubjectThread index={active} />
      <ChapterIndicator active={active} onJump={onJump} />
      <ScrollHint progress={progress} />
      <TimelineRail active={active} onJump={onJump} progress={progress}
        autoPlay={autoPlay} onToggleAuto={onToggleAuto} />
    </div>
  );
}

// ─── Reduced-motion static showcase ──────────────────────────────────────────
function StaticWave() {
  return (
    <svg className="ss-static-svg" viewBox="0 0 1440 260" preserveAspectRatio="none" aria-hidden="true">
      {[50, 110, 170, 230].map((y, i) => (
        <path key={i} d={wavePath(y)} fill="none" stroke={i % 2 ? `${BRASS}33` : `${CORAL}3a`} strokeWidth="1.4" />
      ))}
    </svg>
  );
}

function StaticMap() {
  return (
    <svg className="ss-static-svg ss-static-map" viewBox="0 0 640 460" aria-hidden="true">
      {SECTORS.map(([cx, cy, lbl]) => (
        <g key={lbl} className="ss-sector">
          <polygon className="ss-sector-tile"
            points={`${cx},${cy - 62} ${cx + 108},${cy} ${cx},${cy + 62} ${cx - 108},${cy}`} />
          <text x={cx} y={cy + 6} className="ss-sector-lbl">SECTOR {lbl}</text>
        </g>
      ))}
      <path d={ROUTE_D} fill="none" stroke={EMERALD} strokeWidth="3.5" strokeLinecap="round" strokeDasharray="8 7" />
      <circle cx={450} cy={150} r={16} fill={`${EMERALD}22`} />
      <circle cx={450} cy={150} r={8} fill={EMERALD} />
      <text x={120} y={410} textAnchor="middle" className="ss-route-lbl">BOAT-01</text>
    </svg>
  );
}

function StaticLedger({ auditCount, foodBoxCount }) {
  return (
    <div className="ss-static-ledger">
      <div className="ss-ledger">
        {LEDGER_BLOCKS.map((b, i) => (
          <Fragment key={b.id}>
            {i > 0 && <span className="ss-link" style={{ transform: "scaleX(1)" }} aria-hidden="true" />}
            <div className="ss-block ss-block-static">
              <span className="ss-block-id">{b.id}</span>
              <span className="ss-block-hash">{b.hash}</span>
              <span className="ss-block-sub">{b.sub}</span>
              <span className="ss-lock" aria-hidden="true">🔒</span>
            </div>
          </Fragment>
        ))}
      </div>
      <div className="ss-seal">SHA-256 Verified ✓</div>
      <div className="ss-kpis">
        <div className="ss-kpi"><strong>{auditCount}</strong><span>Verified audit records</span></div>
        <div className="ss-kpi"><strong>{foodBoxCount}</strong><span>Food boxes ready</span></div>
      </div>
    </div>
  );
}

function StaticStory({ onNavigate, onOpenVoice, auditCount, foodBoxCount, lang = "en" }) {
  const sc = getUiText(lang).home.storyChapters;
  const chapters = [
    { n: "01", t: sc[0].badge, pov: lang === "ur" ? "شہری" : "Resident POV", tone: "coral",
      copy: lang === "ur" ? <>{sc[0].title} — {sc[0].body}</> : <>Jab sailaab aata hai, madad nahi — coordination tootti hai.</>, vis: <StaticWave /> },
    { n: "02", t: sc[1].badge, pov: lang === "ur" ? "ہوٹل و مارٹ" : "Hotels & Marts + AI", tone: "brass",
      copy: lang === "ur" ? <>{sc[1].title} — {sc[1].body}</> : <>Awaaz ho, SMS ho, ya Offline — Rahat AI har pukaar ko samajhta hai.</>,
      vis: (
        <div className="ss-orb-wrap ss-orb-static">
          <div className="ss-orb">
            <span className="ss-orb-halo" />
            <span className="ss-orb-core"><span className="ss-orb-lbl">RAHAT AI</span></span>
          </div>
          <div className="ss-slot-card ss-slot-static">
            <div className="ss-slot-head"><span className="ss-slot-badge">SLOT EXTRACTED</span><span className="ss-slot-mode">AI Online / Local Offline</span></div>
            <div className="ss-slot-chips">
              <span className="ss-chip">Sector B</span><span className="ss-chip">5 people</span>
              <span className="ss-chip">MED+KID</span><span className="ss-chip ss-chip-score">Score 88</span>
            </div>
          </div>
          <div className="ss-static-notes">
            <span className="ss-static-note">Signal Drop → Local Outbox (rule fallback)</span>
          </div>
        </div>
      ) },
    { n: "03", t: "ZERO-CONFLICT DISPATCH", pov: "Coordinator POV", tone: "emerald",
      copy: <>Har second qeemti hai — atomic locks ke sath zero conflict dispatch.</>, vis: <StaticMap />,
      notes: ["409 Conflict · Double-Assign Blocked → deflected by atomic lock"] },
    { n: "04", t: "PROOF THAT CANNOT BE FAKED", pov: "Auditor POV", tone: "emerald",
      copy: <>Har boond, har box, har mission — tamper-proof record mein mehfooz.</>,
      vis: <StaticLedger auditCount={auditCount} foodBoxCount={foodBoxCount} /> },
    { n: "05", t: "BEYOND THE FLOOD", pov: "Homeowner POV", tone: "brass",
      copy: <>Sirf emergency mein nahi — har din, har ghar ke saath.</>,
      vis: (
        <div className="ss-beyond ss-beyond-static">
          {BEYOND_CARDS.map((c) => (
            <div key={c.title} className={`ss-bcard-wrap tone-${c.tone}`}>
              <div className="ss-bcard">
                <span className="ss-bcard-icon">{c.icon}</span>
                <h3>{c.title}</h3>
                <p>{c.desc}</p>
                <span className="ss-bcard-bar" />
              </div>
            </div>
          ))}
        </div>
      ),
      notes: ["CALL_PROFESSIONAL gate · gas hazard → Parts Rs 4,200 + Labour Rs 1,800"] },
  ];
  return (
    <div className="ss-static">
      {chapters.map((ch) => (
        <article className="ss-static-ch" key={ch.n}>
          <PovTag pov={ch.pov} tone={ch.tone} />
          <p className="ss-eyebrow">CHAPTER {ch.n} — {ch.t}</p>
          <h2 className="ss-h2">{ch.copy}</h2>
          <div className="ss-static-visual">{ch.vis}</div>
          {ch.notes && (
            <div className="ss-static-notes">
              {ch.notes.map((nt) => <span className="ss-static-note" key={nt}>{nt}</span>)}
            </div>
          )}
        </article>
      ))}
      <div className="ss-static-cta">
        <ChapterCtas onNavigate={onNavigate} onOpenVoice={onOpenVoice} lang={lang} />
      </div>
    </div>
  );
}

// ─── Main export ─────────────────────────────────────────────────────────────
export default function ScrollStory({
  onNavigate = () => {},
  onOpenVoice = () => {},
  auditCount = 0,
  foodBoxCount = 0,
  lang = "en",
  reduceMotion: propRM = false,
}) {
  const sysRM = useReducedMotion();
  const rm = propRM || sysRM;

  const containerRef = useRef(null);
  // Freeze the always-on loop animations (rotating orb rings, waveform, tilt)
  // whenever the story is off-screen so they never run while you scroll the
  // rest of the page. Structure and scroll behaviour are unchanged.
  const inView = useInView(containerRef, { amount: 0.02 });
  const { scrollYProgress } = useScroll({ target: containerRef, offset: ["start start", "end end"] });
  const progress = useSpring(scrollYProgress, SPRING);
  const [active, setActive] = useState(0);
  const [autoPlay, setAutoPlay] = useState(false);

  useMotionValueEvent(progress, "change", (v) => {
    let idx = 0;
    for (let i = 0; i < BOUNDS.length; i += 1) if (v >= BOUNDS[i]) idx = i;
    setActive(idx);
  });

  const jump = useCallback((fraction) => {
    const el = containerRef.current;
    if (!el) return;
    const top = el.getBoundingClientRect().top + window.scrollY;
    const travel = Math.max(0, el.offsetHeight - window.innerHeight);
    window.scrollTo({ top: top + fraction * travel, behavior: rm ? "auto" : "smooth" });
  }, [rm]);

  // Documentary Auto-Play — advance the page scroll (which drives progress) over
  // time. Auto-pauses at the end, when reduced-motion is on, or on manual input.
  useEffect(() => {
    if (rm) { setAutoPlay(false); return; }
    if (!autoPlay) return;
    let raf = 0;
    let last = performance.now();
    const SPEED = 0.55; // px per ms ≈ 550px/s
    const step = (now) => {
      const dt = Math.min(now - last, 64);
      last = now;
      const el = containerRef.current;
      if (!el) { setAutoPlay(false); return; }
      const bottom = el.getBoundingClientRect().top + window.scrollY + el.offsetHeight - window.innerHeight;
      if (window.scrollY >= bottom - 1) { setAutoPlay(false); return; }
      window.scrollBy(0, dt * SPEED);
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoPlay, rm]);

  // Any human scroll / key input pauses Auto-Play immediately.
  useEffect(() => {
    if (!autoPlay) return;
    const stop = () => setAutoPlay(false);
    window.addEventListener("wheel", stop, { passive: true });
    window.addEventListener("touchstart", stop, { passive: true });
    window.addEventListener("keydown", stop);
    return () => {
      window.removeEventListener("wheel", stop);
      window.removeEventListener("touchstart", stop);
      window.removeEventListener("keydown", stop);
    };
  }, [autoPlay]);

  const toggleAuto = useCallback(() => setAutoPlay((v) => !v), []);

  return (
    <section
      ref={containerRef}
      className={`ss-root ${rm ? "ss-root-static" : ""}`}
      style={rm ? undefined : { height: "420vh" }}
      aria-label="RahatRelay story — five chapters"
    >
      {rm ? (
        <StaticStory
          onNavigate={onNavigate} onOpenVoice={onOpenVoice}
          auditCount={auditCount} foodBoxCount={foodBoxCount} lang={lang}
        />
      ) : (
        <StickyStage
          progress={progress} active={active} onJump={jump} rm={rm}
          frozen={!inView}
          onNavigate={onNavigate} onOpenVoice={onOpenVoice}
          auditCount={auditCount} foodBoxCount={foodBoxCount}
          autoPlay={autoPlay} onToggleAuto={toggleAuto} lang={lang}
        />
      )}
    </section>
  );
}
