/**
 * FuturisticUI — reusable motion primitives for RahatRelay.
 *
 * Everything here is pure React + Framer Motion + CSS: no external 3D/chart
 * libraries and no CDN assets (100% offline-safe). Motion is restricted to
 * GPU-composited properties (transform / opacity) and SVG `pathLength`, and
 * every animated primitive short-circuits when `prefers-reduced-motion` or the
 * app "Reduce animations" toggle is on.
 */

import { motion, useReducedMotion, useScroll, useSpring, useTransform } from "framer-motion";
import { useRef } from "react";

const EASE = [0.22, 1, 0.36, 1];

// ─── ChamferButton ───────────────────────────────────────────────────────────
// Chamfered-corner button with a crisp bezel edge, pointer-tracking specular
// sheen, tap feedback, inline spinner and optional hotkey / telemetry badge.
export function ChamferButton({
  variant = "primary",
  size = "md",
  loading = false,
  badge,
  hotkey,
  reduceMotion = false,
  className = "",
  children,
  ...rest
}) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const ref = useRef(null);

  const track = (event) => {
    if (still) return;
    const el = ref.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    el.style.setProperty("--mx", `${(((event.clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
    el.style.setProperty("--my", `${(((event.clientY - rect.top) / rect.height) * 100).toFixed(1)}%`);
  };

  return (
    <motion.button
      ref={ref}
      type="button"
      onMouseMove={track}
      className={`chamfer-btn chamfer-${variant} chamfer-${size} ${className}`.trim()}
      whileHover={still ? undefined : { y: -1 }}
      whileTap={still ? undefined : { scale: 0.97 }}
      transition={{ type: "spring", stiffness: 420, damping: 28 }}
      aria-busy={loading || undefined}
      {...rest}
    >
      <span className="chamfer-border" aria-hidden="true" />
      <span className="chamfer-fill" aria-hidden="true" />
      <span className="chamfer-sheen" aria-hidden="true" />
      <span className="chamfer-content">
        {loading && <span className="chamfer-spin" aria-hidden="true" />}
        <span className="chamfer-label">{children}</span>
        {hotkey && <kbd className="chamfer-hotkey">{hotkey}</kbd>}
        {badge && <span className="chamfer-badge">{badge}</span>}
      </span>
    </motion.button>
  );
}

// ─── SignalPill ──────────────────────────────────────────────────────────────
export function SignalPill({ tone = "coral", pulse = false, className = "", children }) {
  const systemReduced = useReducedMotion();
  return (
    <span className={`signal-pill signal-${tone} ${className}`.trim()}>
      {(pulse && !systemReduced) && <i className="signal-pulse" aria-hidden="true" />}
      {children}
    </span>
  );
}

// ─── DepthCard ───────────────────────────────────────────────────────────────
// Layered bevel surface with a hairline glow border and optional corner
// brackets (for Command / AI panels).
export function DepthCard({ brackets = false, className = "", children, ...rest }) {
  return (
    <div className={`depth-card ${brackets ? "depth-brackets" : ""} ${className}`.trim()} {...rest}>
      {brackets && (
        <>
          <span className="depth-corner tl" aria-hidden="true" />
          <span className="depth-corner tr" aria-hidden="true" />
          <span className="depth-corner bl" aria-hidden="true" />
          <span className="depth-corner br" aria-hidden="true" />
        </>
      )}
      {children}
    </div>
  );
}

// ─── ScrollProgressRibbon ────────────────────────────────────────────────────
// Slim top-of-viewport reading progress bar. Spring-smoothed when motion is
// allowed, direct (unsmoothed) otherwise — it is informational, never a loop.
export function ScrollProgressRibbon({ reduceMotion = false }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const { scrollYProgress } = useScroll();
  const smooth = useSpring(scrollYProgress, { stiffness: 120, damping: 26, mass: 0.4 });
  return (
    <motion.div
      className="scroll-ribbon"
      style={still ? { scaleX: scrollYProgress } : { scaleX: smooth }}
      aria-hidden="true"
    />
  );
}

// ─── Reveal ──────────────────────────────────────────────────────────────────
// Viewport reveal that never leaves content stuck at opacity 0.
export function Reveal({ children, delay = 0, y = 26, className = "" }) {
  const systemReduced = useReducedMotion();
  if (systemReduced) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      initial={{ opacity: 0, y }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: "some", margin: "0px 0px -8% 0px" }}
      transition={{ duration: 0.6, delay, ease: EASE }}
    >
      {children}
    </motion.div>
  );
}

// ─── Parallax ────────────────────────────────────────────────────────────────
// Scroll-linked depth parallax for a container (GPU transform only).
export function Parallax({ children, distance = 70, className = "" }) {
  const systemReduced = useReducedMotion();
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start end", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [distance, -distance]);
  const ys = useSpring(y, { stiffness: 80, damping: 24, mass: 0.5 });
  return (
    <div ref={ref} className={className}>
      <motion.div style={systemReduced ? undefined : { y: ys }}>{children}</motion.div>
    </div>
  );
}

// ─── Stagger ─────────────────────────────────────────────────────────────────
export const staggerContainer = {
  hidden: {},
  show: { transition: { staggerChildren: 0.09, delayChildren: 0.05 } }
};
export const staggerItem = {
  hidden: { opacity: 0, y: 28 },
  show: { opacity: 1, y: 0, transition: { duration: 0.55, ease: EASE } }
};

export function StaggerGroup({ children, className = "", amount = "some" }) {
  const systemReduced = useReducedMotion();
  if (systemReduced) return <div className={className}>{children}</div>;
  return (
    <motion.div
      className={className}
      variants={staggerContainer}
      initial="hidden"
      whileInView="show"
      viewport={{ once: true, amount }}
    >
      {children}
    </motion.div>
  );
}

export function StaggerItem({ children, className = "" }) {
  const systemReduced = useReducedMotion();
  if (systemReduced) return <div className={className}>{children}</div>;
  return (
    <motion.div className={className} variants={staggerItem}>
      {children}
    </motion.div>
  );
}

// ─── ScrollCondense ──────────────────────────────────────────────────────────
// Sticky strip that subtly shrinks as the page scrolls down (Command Desk
// telemetry strip). Disabled under reduced motion.
export function ScrollCondense({ children, className = "", from = 0, to = 360 }) {
  const systemReduced = useReducedMotion();
  const { scrollY } = useScroll();
  const scale = useTransform(scrollY, [from, to], [1, 0.955]);
  const radius = useTransform(scrollY, [from, to], [18, 10]);
  return (
    <motion.div
      className={`scroll-condense ${className}`.trim()}
      style={systemReduced ? undefined : { scale, borderRadius: radius }}
    >
      {children}
    </motion.div>
  );
}

// ─── ScrollRail (DrawSVG step rail) ──────────────────────────────────────────
// A vertical connector whose path draws in, in sync with scroll progress. Used
// by the Home Help DIY step rail and the Activity Ledger block links.
export function ScrollRail({ count = 4, className = "", reduceMotion = false }) {
  const systemReduced = useReducedMotion();
  const ref = useRef(null);
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start center", "end center"] });
  const drawn = useSpring(scrollYProgress, { stiffness: 90, damping: 26, mass: 0.5 });
  const still = reduceMotion || systemReduced;
  const height = Math.max(1, count - 1) * 84 + 40;
  return (
    <div ref={ref} className={`scroll-rail ${className}`.trim()} aria-hidden="true">
      <svg viewBox={`0 0 8 ${height}`} preserveAspectRatio="none">
        <line x1="4" y1="8" x2="4" y2={height - 8} stroke="rgba(234,214,183,0.14)" strokeWidth="2" />
        <motion.line
          x1="4" y1="8" x2="4" y2={height - 8}
          stroke="url(#railGrad)" strokeWidth="2.5" strokeLinecap="round"
          style={still ? { pathLength: 1 } : { pathLength: drawn }}
        />
        <defs>
          <linearGradient id="railGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#FF7A68" />
            <stop offset="55%" stopColor="#E0A96D" />
            <stop offset="100%" stopColor="#34D399" />
          </linearGradient>
        </defs>
      </svg>
    </div>
  );
}
