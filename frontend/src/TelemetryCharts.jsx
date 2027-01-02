/**
 * TelemetryCharts — crisp, responsive, animated SVG data visualisations driven
 * by real backend snapshots (/api/requests, /api/resources, /api/donations,
 * /api/audit). No chart library, no CDN: hand-built SVG only.
 *
 * Every chart is reduced-motion aware — when motion is disabled the draw /
 * grow loops are replaced by their final resting state, never left mid-way.
 */

import { motion, useReducedMotion } from "framer-motion";
import { useState } from "react";

const EASE = [0.22, 1, 0.36, 1];
const SECTORS = ["Sector A", "Sector B", "Sector C", "Sector D"];

export function formatPkr(value) {
  return `PKR ${new Intl.NumberFormat("en-PK").format(Math.round(Number(value) || 0))}`;
}

function inSector(area, sector) {
  return String(area || "").toLowerCase().includes(sector.toLowerCase());
}

// ─── Needs Breakdown donut (redesigned) ──────────────────────────────────────
export function NeedsDonut({ requests = [], reduceMotion = false }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;

  const palette = [
    { key: "RESCUE", label: "Rescue", color: "#FF7A68" },
    { key: "MEDICAL", label: "Medical", color: "#EAD6B7" },
    { key: "FOOD", label: "Food & Water", color: "#44DFD0" },
    { key: "SHELTER", label: "Shelter", color: "#7AA2FF" }
  ];
  const total = requests.length;
  const cx = 110;
  const cy = 110;
  const r = 82;
  const circ = 2 * Math.PI * r;

  let acc = 0;
  const segments = palette.map((item) => {
    const count = requests.filter((rq) => rq.need === item.key).length;
    const frac = total ? count / total : 0;
    const seg = { ...item, count, frac, start: acc };
    acc += frac;
    return seg;
  });

  return (
    <div className="donut2-layout">
      <div className="donut2-well">
        <svg className="donut2-svg" viewBox="0 0 220 220" role="img" aria-label="Dynamic donut chart of rescue need types">
          <defs>
            <radialGradient id="donut2Glow" cx="50%" cy="50%" r="60%">
              <stop offset="0%" stopColor="rgba(255,122,104,0.20)" />
              <stop offset="70%" stopColor="rgba(20,33,61,0)" />
            </radialGradient>
            {segments.map((s) => (
              <linearGradient id={`donut2-${s.key}`} key={s.key} x1="0" y1="0" x2="1" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity="1" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.55" />
              </linearGradient>
            ))}
          </defs>

          <circle cx={cx} cy={cy} r={r + 14} fill="url(#donut2Glow)" />
          <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(5,9,20,0.7)" strokeWidth="16" />

          {/* tick ring */}
          {Array.from({ length: 48 }).map((_, i) => {
            const a = (i / 48) * Math.PI * 2;
            const r1 = r + 12;
            const r2 = r + 16;
            return (
              <line key={i}
                x1={cx + Math.cos(a) * r1} y1={cy + Math.sin(a) * r1}
                x2={cx + Math.cos(a) * r2} y2={cy + Math.sin(a) * r2}
                stroke={i % 4 === 0 ? "rgba(234,214,183,0.34)" : "rgba(234,214,183,0.13)"}
                strokeWidth={i % 4 === 0 ? 1.4 : 1}
              />
            );
          })}

          {total === 0 ? (
            <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(231,220,200,0.12)" strokeWidth="16" />
          ) : (
            segments.filter((s) => s.count > 0).map((s, i) => {
              const draw = s.frac * 0.94;
              const rotate = `rotate(${-90 + s.start * 360} ${cx} ${cy})`;
              if (still) {
                return (
                  <circle key={s.key} cx={cx} cy={cy} r={r} fill="none"
                    stroke={`url(#donut2-${s.key})`} strokeWidth="16" strokeLinecap="round"
                    strokeDasharray={`${(draw * circ).toFixed(1)} ${circ.toFixed(1)}`}
                    transform={rotate}>
                    <title>{`${s.label}: ${s.count} (${Math.round(s.frac * 100)}%)`}</title>
                  </circle>
                );
              }
              return (
                <motion.circle key={s.key} cx={cx} cy={cy} r={r} fill="none"
                  stroke={`url(#donut2-${s.key})`} strokeWidth="16" strokeLinecap="round"
                  transform={rotate}
                  initial={{ pathLength: 0 }}
                  whileInView={{ pathLength: draw }}
                  viewport={{ once: true, amount: 0.4 }}
                  transition={{ duration: 0.9, delay: i * 0.12, ease: EASE }}
                >
                  <title>{`${s.label}: ${s.count} (${Math.round(s.frac * 100)}%)`}</title>
                </motion.circle>
              );
            })
          )}

          <circle cx={cx} cy={cy} r="52" fill="#0C1628" stroke="rgba(234,214,183,0.16)" strokeWidth="1.5" />
          <text x={cx} y={cy - 6} textAnchor="middle" fill="#F7EBD6" fontSize="34" fontWeight="800"
            fontFamily="JetBrains Mono, monospace">
            {total}
          </text>
          <text x={cx} y={cy + 14} textAnchor="middle" fill="#90A0BE" fontSize="10" letterSpacing="0.16em">
            TICKETS
          </text>
        </svg>
      </div>

      <ul className="donut2-legend">
        {segments.map((s) => {
          const pct = total ? Math.round((s.count / total) * 100) : 0;
          return (
            <li key={s.key}>
              <span className="donut2-dot" style={{ background: s.color }} />
              <span className="donut2-name">{s.label}</span>
              <span className="donut2-track">
                <motion.i
                  style={{ background: s.color, transformOrigin: "left center" }}
                  initial={still ? false : { scaleX: 0 }}
                  whileInView={still ? undefined : { scaleX: 1 }}
                  viewport={{ once: true, amount: 0.6 }}
                  transition={{ duration: 0.7, delay: 0.1, ease: EASE }}
                >
                  <span style={{ width: `${pct}%` }} />
                </motion.i>
              </span>
              <strong className="mono">{s.count}</strong>
              <span className="muted small">{pct}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// ─── Sector Pressure chart (Command Desk) ────────────────────────────────────
export function SectorPressureChart({ requests = [], severity = 0, reduceMotion = false }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const [hover, setHover] = useState(null);

  const rows = SECTORS.map((name) => {
    const matches = requests.filter((rq) => inSector(rq.area, name));
    return {
      name: name.replace("Sector ", ""),
      total: matches.length,
      critical: matches.filter((rq) => Number(rq.priorityScore || 0) >= 80).length
    };
  });

  const w = 640;
  const h = 240;
  const padL = 42;
  const padR = 18;
  const padT = 26;
  const padB = 46;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const bandTop = padT;
  const bandH = plotH;
  const maxVal = Math.max(1, ...rows.map((d) => d.total));
  const groupW = plotW / rows.length;
  const barW = Math.min(30, groupW * 0.3);

  return (
    <div className="pressure-wrap">
      <div className="chart-well">
        <svg className="telemetry-svg" viewBox={`0 0 ${w} ${h}`} role="img"
          aria-label="Sector demand pressure and critical load chart">
          <defs>
            <linearGradient id="pressTotal" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#EAD6B7" stopOpacity="0.9" />
              <stop offset="100%" stopColor="#E0A96D" stopOpacity="0.35" />
            </linearGradient>
            <linearGradient id="pressCrit" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FF7A68" />
              <stop offset="100%" stopColor="#C84638" stopOpacity="0.5" />
            </linearGradient>
          </defs>

          {/* severity band 0..3 */}
          <g className="press-severity">
            {[0, 1, 2, 3].map((s) => {
              const y = bandTop + bandH - ((s + 0.5) / 4) * bandH;
              const active = Math.round(severity) === s;
              return (
                <g key={s}>
                  <rect x={padL} y={y - 8} width={plotW} height={16}
                    fill={active ? "rgba(255,122,104,0.12)" : "transparent"} rx="4" />
                  <text x={padL - 8} y={y + 4} textAnchor="end" fill={active ? "#FF9A8B" : "#6C7C99"}
                    fontSize="9" fontFamily="JetBrains Mono, monospace">
                    SEV{s}
                  </text>
                </g>
              );
            })}
          </g>

          {/* gridline */}
          <line x1={padL} y1={padT + plotH} x2={w - padR} y2={padT + plotH}
            stroke="rgba(231,220,200,0.14)" />

          {rows.map((d, i) => {
            const gx = padL + i * groupW + groupW / 2;
            const totalH = (d.total / maxVal) * plotH;
            const critH = (d.critical / maxVal) * plotH;
            const isHover = hover === i;
            return (
              <g key={d.name}
                onMouseEnter={() => setHover(i)}
                onMouseLeave={() => setHover(null)}>
                <rect x={padL + i * groupW} y={padT} width={groupW} height={plotH}
                  fill={isHover ? "rgba(234,214,183,0.05)" : "transparent"} />
                <motion.rect
                  x={gx - barW - 3} width={barW}
                  y={padT + plotH - totalH} height={Math.max(2, totalH)}
                  rx="4" fill="url(#pressTotal)"
                  style={{ transformBox: "fill-box", transformOrigin: "bottom" }}
                  initial={still ? false : { scaleY: 0 }}
                  whileInView={still ? undefined : { scaleY: 1 }}
                  viewport={{ once: true, amount: 0.4 }}
                  transition={{ duration: 0.7, delay: i * 0.08, ease: EASE }}
                />
                <motion.rect
                  x={gx + 3} width={barW}
                  y={padT + plotH - critH} height={Math.max(2, critH)}
                  rx="4" fill="url(#pressCrit)"
                  style={{ transformBox: "fill-box", transformOrigin: "bottom" }}
                  initial={still ? false : { scaleY: 0 }}
                  whileInView={still ? undefined : { scaleY: 1 }}
                  viewport={{ once: true, amount: 0.4 }}
                  transition={{ duration: 0.7, delay: i * 0.08 + 0.08, ease: EASE }}
                />
                <text x={gx} y={h - 18} textAnchor="middle" fill="#9EB0CE" fontSize="11"
                  fontWeight="700">{d.name}</text>
                <text x={gx} y={h - 5} textAnchor="middle" fill="#6C7C99" fontSize="9"
                  fontFamily="JetBrains Mono, monospace">{d.total} · {d.critical} crit</text>
              </g>
            );
          })}
        </svg>
      </div>
      <div className="chart-foot">
        <span className="chart-chip"><i className="swatch-dot gold" />Total requests</span>
        <span className="chart-chip"><i className="swatch-dot coral" />Critical (≥ 80)</span>
        <span className="muted small">Flood severity band SEV0–SEV3 overlaid · hover a sector</span>
      </div>
    </div>
  );
}

// ─── Fleet & Relief capacity gauges ──────────────────────────────────────────
function CapacityArc({ id, ratio, colorA, colorB, label, caption, still }) {
  const clamped = Math.max(0, Math.min(1, Number(ratio) || 0));
  const r = 60;
  const cx = 86;
  const cy = 86;
  const arcLen = Math.PI * r;
  const pct = Math.round(clamped * 100);
  const gid = `cap_${id}`;
  const d = `M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`;

  return (
    <div className="cap-arc">
      <svg viewBox="0 0 172 116" role="img" aria-label={caption}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={colorA} />
            <stop offset="100%" stopColor={colorB} />
          </linearGradient>
        </defs>
        <path d={d} fill="none" stroke="rgba(231,220,200,0.12)" strokeWidth="13" strokeLinecap="round" />
        {still ? (
          <path d={d} fill="none" stroke={`url(#${gid})`} strokeWidth="13" strokeLinecap="round"
            strokeDasharray={`${(clamped * arcLen).toFixed(1)} ${arcLen.toFixed(1)}`} />
        ) : (
          <motion.path d={d} fill="none" stroke={`url(#${gid})`} strokeWidth="13" strokeLinecap="round"
            initial={{ pathLength: 0 }}
            whileInView={{ pathLength: clamped }}
            viewport={{ once: true, amount: 0.5 }}
            transition={{ duration: 1, ease: EASE }} />
        )}
        <text x={cx} y={cy - 10} textAnchor="middle" fill="#F7EBD6" fontSize="24" fontWeight="800"
          fontFamily="JetBrains Mono, monospace">{pct}%</text>
        <text x={cx} y={cy + 10} textAnchor="middle" fill="#9EB0CE" fontSize="11">{label}</text>
      </svg>
      <span className="cap-caption">{caption}</span>
    </div>
  );
}

export function FleetCapacityGauges({ resources = [], donations = [], reduceMotion = false }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;

  const readyCount = resources.filter((r) => r.available).length;
  const readyRatio = resources.length ? readyCount / resources.length : 0;

  const totalBoxes = donations.reduce((s, d) => s + Number(d.totalBoxes ?? d.remainingBoxes ?? 0), 0);
  const remainingBoxes = donations.reduce((s, d) => s + Number(d.remainingBoxes ?? 0), 0);
  const foodRatio = totalBoxes ? remainingBoxes / totalBoxes : 0;

  return (
    <div className="cap-gauges">
      <CapacityArc id="fleet" ratio={readyRatio} colorA="#EAD6B7" colorB="#34D399"
        label="Fleet ready" caption={`${readyCount}/${resources.length || 0} units deployable`} still={still} />
      <CapacityArc id="food" ratio={foodRatio} colorA="#FF9A8B" colorB="#FF6B5B"
        label="Food stock" caption={`${remainingBoxes}/${totalBoxes || 0} boxes remaining`} still={still} />
    </div>
  );
}

// ─── PKR cost distribution bar (Home Help advisor) ───────────────────────────
export function PkrCostBar({ parts = 0, labour = 0, buffer = 0, reduceMotion = false }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;
  const safe = (n) => Math.max(0, Number(n) || 0);
  const total = safe(parts) + safe(labour) + safe(buffer);
  const segs = [
    { key: "parts", label: "Parts", value: safe(parts), color: "#E0A96D" },
    { key: "labour", label: "Labour", value: safe(labour), color: "#7AA2FF" },
    { key: "buffer", label: "Safety buffer", value: safe(buffer), color: "#34D399" }
  ];

  return (
    <div className="pkr-bar">
      <div className="pkr-track">
        {total > 0 && segs.map((s) => (
          <motion.span key={s.key} className="pkr-seg"
            style={{ background: s.color, transformOrigin: "left center" }}
            initial={still ? false : { scaleX: 0 }}
            whileInView={still ? undefined : { scaleX: 1 }}
            viewport={{ once: true, amount: 0.6 }}
            transition={{ duration: 0.7, ease: EASE }}>
            <i style={{ width: `${(s.value / total) * 100}%` }} />
          </motion.span>
        ))}
      </div>
      <ul className="pkr-legend">
        {segs.map((s) => (
          <li key={s.key}>
            <span className="pkr-dot" style={{ background: s.color }} />
            <span className="pkr-name">{s.label}</span>
            <strong className="mono">{formatPkr(s.value)}</strong>
            <span className="muted small">{total ? Math.round((s.value / total) * 100) : 0}%</span>
          </li>
        ))}
        <li className="pkr-total">
          <span className="pkr-name">Estimated total</span>
          <strong className="mono">{formatPkr(total)}</strong>
        </li>
      </ul>
    </div>
  );
}

// ─── Audit chain velocity sparkline (Logbook) ────────────────────────────────
export function AuditVelocitySparkline({ audit = [], reduceMotion = false }) {
  const systemReduced = useReducedMotion();
  const still = reduceMotion || systemReduced;

  const events = [...audit].sort((a, b) => new Date(a.at || a.timestamp || 0) - new Date(b.at || b.timestamp || 0)).slice(-14);
  const w = 320;
  const h = 96;
  const pad = 10;

  if (!events.length) {
    return (
      <div className="chart-well spark-well">
        <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Audit chain velocity">
          <text x={w / 2} y={h / 2 + 4} textAnchor="middle" fill="#6C7C99" fontSize="11">
            No ledger events yet.
          </text>
        </svg>
      </div>
    );
  }

  const buckets = events.map((_, i) => i + 1);
  const maxY = Math.max(...buckets);
  const stepX = events.length > 1 ? (w - pad * 2) / (events.length - 1) : 0;
  const pts = buckets.map((v, i) => ({
    x: pad + i * stepX,
    y: h - pad - (v / maxY) * (h - pad * 2)
  }));
  const lineD = pts.reduce((d, p, i) => {
    if (i === 0) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    const prev = pts[i - 1];
    const cx = ((prev.x + p.x) / 2).toFixed(1);
    return `${d} C ${cx} ${prev.y.toFixed(1)}, ${cx} ${p.y.toFixed(1)}, ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
  }, "");
  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${h - pad} L ${pts[0].x.toFixed(1)} ${h - pad} Z`;

  return (
    <div className="chart-well spark-well">
      <svg viewBox={`0 0 ${w} ${h}`} role="img" aria-label="Audit chain velocity sparkline">
        <defs>
          <linearGradient id="sparkArea" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#34D399" stopOpacity="0.35" />
            <stop offset="100%" stopColor="#34D399" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={areaD} fill="url(#sparkArea)" className="chart-area-fade" />
        <motion.path d={lineD} fill="none" stroke="#34D399" strokeWidth="2.4" strokeLinecap="round"
          initial={still ? false : { pathLength: 0 }}
          whileInView={still ? undefined : { pathLength: 1 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 1, ease: EASE }} />
        <circle cx={pts[pts.length - 1].x} cy={pts[pts.length - 1].y} r="3.6"
          fill="#A8F0CE" stroke="#0C1426" strokeWidth="1.4" />
      </svg>
      <span className="spark-caption muted small">Last {events.length} ledger events · cadence velocity</span>
    </div>
  );
}
