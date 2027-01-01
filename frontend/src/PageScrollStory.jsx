/**
 * PageScrollStory — reusable, story-driven scroll choreography for the
 * role-specific workspaces.
 *
 * Story map:
 *   • RescueLifeline    → Resident Care Hub  … Calm Guided Intake → Live Rescue Track
 *   • RescueTimeline    → Check Status       … Received → Assigned → En route → Completed
 *   • ImpactHeader      → Food Partner Hub   … Surplus → Freshness Countdown → Sector Impact
 *   • StickyTelemetryBar→ Command Center     … Situational Overview → Atomic Dispatch
 *   • StepRailList      → Service Pro Desk   … Problem → Safety Gate → Plan → Verified Pro
 *   • LedgerLink        → Governance Desk    … Immutable Chain of Trust
 *
 * Motion contract (project-wide rules):
 *   • GPU-only properties: `transform`, `opacity` and SVG `pathLength`.
 *   • Every below-the-fold reveal uses `viewport={{ once: true, amount: "some" }}`
 *     so a tall section can never stay stuck invisible on mobile or laptop.
 *   • Under `prefers-reduced-motion: reduce` (or the `reduceMotion` prop) each
 *     primitive renders its final resting state immediately — no sticky
 *     parallax, no continuous pulse loops, no hidden content.
 *   • Directional rails and connectors use logical properties so they mirror
 *     correctly in the bilingual EN / اردو RTL layout.
 */

import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
import { useRef } from "react";

import { ScrollRail } from "./FuturisticUI.jsx";

const EASE = [0.22, 1, 0.36, 1];
const RAIL_SPRING = { stiffness: 90, damping: 26, mass: 0.5 };
const VIEWPORT = { once: true, amount: "some" };
const short = (value) => String(value ?? "").slice(0, 6).toUpperCase();

// ─── LifelineNode ────────────────────────────────────────────────────────────
// One numbered checkpoint on the rescue lifeline. Lights up as the scroll
// progress passes its own threshold — opacity/scale only (GPU-safe).
function LifelineNode({ index, label, threshold, progress, still }) {
  const lit = useTransform(progress, [threshold - 0.06, threshold + 0.03], [0, 1]);
  const grow = useTransform(progress, [threshold - 0.06, threshold + 0.05], [0.74, 1]);
  return (
    <span className="rr-lifeline-node" title={label}>
      <motion.span
        className="rr-node-lit"
        aria-hidden="true"
        style={still ? { opacity: 1, scale: 1 } : { opacity: lit, scale: grow }}
      />
      <span className="rr-node-num" aria-hidden="true">{`0${index + 1}`}</span>
    </span>
  );
}

// ─── RescueLifeline ──────────────────────────────────────────────────────────
// A vertical SVG lifeline drawn with `pathLength` from the scroll progress of
// its own children. Wrap the intake form with it.
export function RescueLifeline({
  stages = [],
  reduceMotion = false,
  gradientId = "rrLifelineGrad",
  className = "",
  children
}) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start 72%", "end 58%"] });
  const drawn = useSpring(scrollYProgress, RAIL_SPRING);
  const count = Math.max(1, stages.length);

  return (
    <div ref={ref} className={`rr-lifeline ${still ? "is-static" : ""} ${className}`.trim()}>
      <div className="rr-lifeline-rail" aria-hidden="true">
        <svg viewBox="0 0 12 100" preserveAspectRatio="none">
          <line className="rr-rail-base" x1="6" y1="2" x2="6" y2="98" />
          <motion.line
            className="rr-rail-lit"
            x1="6" y1="2" x2="6" y2="98"
            stroke={`url(#${gradientId})`}
            style={still ? { pathLength: 1 } : { pathLength: drawn }}
          />
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FF7A68" />
              <stop offset="55%" stopColor="#E0A96D" />
              <stop offset="100%" stopColor="#34D399" />
            </linearGradient>
          </defs>
        </svg>
        <div className="rr-lifeline-nodes">
          {stages.map((label, index) => (
            <LifelineNode
              key={`${index}-${label}`}
              index={index}
              label={label}
              progress={drawn}
              still={still}
              threshold={0.06 + (index / count) * 0.82}
            />
          ))}
        </div>
      </div>
      <div className="rr-lifeline-body">{children}</div>
    </div>
  );
}

// ─── RescueTimeline ──────────────────────────────────────────────────────────
// Ticket progress timeline (Received → Assigned → En route → Completed) with a
// scroll-in stagger and a pulsing beacon on the current stage.
export function RescueTimeline({
  labels = [],
  currentIndex = 0,
  closed = false,
  reduceMotion = false,
  className = ""
}) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;

  return (
    <div className={`tracker-steps rr-timeline ${className}`.trim()}>
      {labels.map((label, index) => {
        const done = !closed && index < currentIndex;
        const current = !closed && index === currentIndex;
        return (
          <motion.div
            key={label}
            className={`tracker-step ${done ? "done" : ""} ${current ? "current" : ""}`.trim()}
            initial={still ? false : { opacity: 0, y: 18 }}
            whileInView={still ? undefined : { opacity: 1, y: 0 }}
            viewport={VIEWPORT}
            transition={still ? { duration: 0 } : { duration: 0.5, delay: index * 0.09, ease: EASE }}
          >
            <span>{done ? "✓" : `0${index + 1}`}</span>
            <strong>{label}</strong>
            {current && <span className="tracker-beacon" aria-hidden="true" />}
          </motion.div>
        );
      })}
    </div>
  );
}

// ─── ImpactHeader ────────────────────────────────────────────────────────────
// The Food Partner "Surplus → Freshness → Sector Impact" header. Condenses as
// the page scrolls down using transform + opacity only.
export function ImpactHeader({ reduceMotion = false, className = "", children }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const { scrollY } = useScroll();
  const scale = useTransform(scrollY, [0, 420], [1, 0.955]);
  const opacity = useTransform(scrollY, [0, 420], [1, 0.74]);
  return (
    <div className={`rr-impact-header ${still ? "is-static" : ""} ${className}`.trim()}>
      <motion.div
        className="rr-impact-inner"
        style={still ? undefined : { scale, opacity }}
      >
        {children}
      </motion.div>
    </div>
  );
}

// ─── StickyTelemetryBar ──────────────────────────────────────────────────────
// Compact situational bar that pins to the top of the viewport once the reader
// scrolls past the hero KPIs and the sector pressure chart. Under reduced
// motion it renders as a plain, non-sticky, fully visible strip.
export function StickyTelemetryBar({ items = [], reduceMotion = false, className = "", label }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const { scrollY } = useScroll();
  const scale = useTransform(scrollY, [0, 520], [1, 0.985]);
  const opacity = useTransform(scrollY, [0, 520], [1, 0.93]);

  const body = items.map((item) => (
    <span className={`telem-chip ${item.tone || ""}`.trim()} key={item.label}>
      <span className="telem-chip-label">{item.label}</span>
      <strong className="telem-chip-value">{item.value}</strong>
    </span>
  ));

  if (still) {
    return <div className={`sticky-telemetry is-static ${className}`.trim()} aria-label={label} role="group">{body}</div>;
  }
  return (
    <motion.div
      className={`sticky-telemetry ${className}`.trim()}
      aria-label={label}
      role="group"
      style={{ scale, opacity }}
    >
      {body}
    </motion.div>
  );
}

// ─── StepRailList ────────────────────────────────────────────────────────────
// Home Advisor solution plan: a scroll-linked rail draws down the steps while
// each step reveals sequentially in depth.
export function StepRailList({ steps = [], reduceMotion = false, className = "" }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const count = Math.max(1, steps.length);

  return (
    <div className={`rr-step-rail ${className}`.trim()}>
      <ScrollRail count={count} reduceMotion={still} />
      <ol className="rr-step-list">
        {steps.map((step, index) => (
          <motion.li
            key={index}
            className="rr-step-row"
            initial={still ? false : { opacity: 0, y: 22 }}
            whileInView={still ? undefined : { opacity: 1, y: 0 }}
            viewport={VIEWPORT}
            transition={still ? { duration: 0 } : { duration: 0.55, delay: index * 0.07, ease: EASE }}
          >
            <span className="rr-step-node" aria-hidden="true">{`0${index + 1}`}</span>
            <p>{step?.text ?? step}</p>
          </motion.li>
        ))}
      </ol>
    </div>
  );
}

// ─── LedgerLink ──────────────────────────────────────────────────────────────
// "Immutable Chain of Trust": the vertical connector between two ledger blocks
// plus an emerald lock tick, both entering on scroll. The connector runs in the
// integrity column so it stays centred in both LTR and RTL.
export function LedgerLink({
  prevId = "",
  recordId = "",
  index = 0,
  state = "ok",
  first = false,
  last = false,
  reduceMotion = false
}) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const delay = still ? 0 : Math.min(index, 24) * 0.035;
  const handle = `#${short(prevId)} → #${short(recordId)}`;

  return (
    <span
      className={`ledger-link ledger-${state} ${first ? "is-first" : ""} ${last ? "is-last" : ""}`.trim()}
      title={handle}
    >
      <motion.span
        className="ledger-link-line"
        aria-hidden="true"
        initial={still ? false : { scaleY: 0 }}
        whileInView={still ? undefined : { scaleY: 1 }}
        viewport={VIEWPORT}
        transition={still ? { duration: 0 } : { duration: 0.5, delay, ease: EASE }}
      />
      <motion.span
        className="ledger-lock"
        aria-hidden="true"
        initial={still ? false : { opacity: 0, scale: 0.4, y: -5 }}
        whileInView={still ? undefined : { opacity: 1, scale: 1, y: 0 }}
        viewport={VIEWPORT}
        transition={still ? { duration: 0 } : { type: "spring", stiffness: 320, damping: 21, delay: delay + 0.1 }}
      >
        {state === "broken" ? "✕" : "✓"}
      </motion.span>
    </span>
  );
}
