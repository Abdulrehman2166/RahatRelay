import { Accordion } from "@animate-ui/react/primitives/base-ui/accordion";
import { motion } from "framer-motion";
import { useState } from "react";
import {
  formatGpsLocation,
  inferSectorFromPlace,
  inferSectorFromPoint,
  LOCATION_PRESETS,
  mapPoint,
  mergeGpsNotes,
  priorityBand,
  reverseGeocodeNominatim
} from "./domain.js";

export function Button({ tone = "solid", className = "", reduceMotion = false, ...props }) {
  return (
    <motion.button
      className={`button button-${tone} ${className}`.trim()}
      whileHover={reduceMotion ? undefined : { y: -2, scale: 1.015 }}
      whileTap={reduceMotion ? undefined : { y: 1, scale: 0.975 }}
      transition={{ type: "spring", stiffness: 420, damping: 27 }}
      {...props}
    />
  );
}

export function Card({ className = "", children, ...props }) {
  return <section className={`glass-card ${className}`.trim()} {...props}>{children}</section>;
}

export function Badge({ children, tone = "neutral" }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}

export function PageHeading({ eyebrow, title, description, image, children }) {
  return (
    <header className="page-heading">
      <div className="page-heading-copy">
        <p className="eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        {description && <p className="muted">{description}</p>}
        {children}
      </div>
      {image && <img className="page-illustration" src={image} alt="" />}
    </header>
  );
}

export function SectionTitle({ eyebrow, title, note }) {
  return (
    <div className="section-title-row">
      <div>
        {eyebrow && <p className="eyebrow">{eyebrow}</p>}
        <h2>{title}</h2>
      </div>
      {note && <span className="muted small">{note}</span>}
    </div>
  );
}

export function Message({ children, tone = "neutral" }) {
  if (!children) return null;
  return <p className={`message message-${tone}`} role="status" aria-live="polite">{children}</p>;
}

export function Metric({ label, value, detail, accent = false }) {
  return (
    <div className={`metric ${accent ? "metric-accent" : ""}`}>
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  );
}

const SECTOR_HUBS = {
  "Sector A": [162, 108],
  "Sector B": [478, 108],
  "Sector C": [162, 282],
  "Sector D": [478, 282]
};

export function SituationMap({ requests, resources, severity, routePlan }) {
  const pending = requests.filter((request) =>
    request.status === "PENDING" || request.status === "QUEUED_OFFLINE"
  );
  const lowZones = severity === "CALM" ? "" : ` flood-${severity.toLowerCase()}`;
  const activePairs = new Set();
  if (routePlan?.routeAvailable && Array.isArray(routePlan.path)) {
    for (let i = 0; i < routePlan.path.length - 1; i++) {
      activePairs.add(`${routePlan.path[i]}|${routePlan.path[i + 1]}`);
      activePairs.add(`${routePlan.path[i + 1]}|${routePlan.path[i]}`);
    }
  }

  return (
    <div className="map-frame">
      <svg
        className="zone-map"
        viewBox="0 0 640 360"
        role="img"
        aria-labelledby="zone-map-title zone-map-description"
      >
        <title id="zone-map-title">RahatRelay schematic flood response map</title>
        <desc id="zone-map-description">
          Illustrative map of four demo sectors with Dijkstra flood routing and request/resource markers.
        </desc>
        <rect className={`map-zone low-zone${lowZones}`} x="16" y="16" width="294" height="154" rx="22" />
        <rect className="map-zone" x="330" y="16" width="294" height="154" rx="22" />
        <rect className="map-zone" x="16" y="190" width="294" height="154" rx="22" />
        <rect className={`map-zone low-zone${lowZones}`} x="330" y="190" width="294" height="154" rx="22" />
        <path className="map-river" d="M22 179 C122 148 193 224 312 183 S497 145 618 184" />
        <text className="map-zone-label" x="36" y="49">SECTOR A</text>
        <text className="map-zone-label" x="350" y="49">SECTOR B</text>
        <text className="map-zone-label" x="36" y="223">SECTOR C</text>
        <text className="map-zone-label" x="350" y="223">SECTOR D</text>
        <text className="map-risk-label" x="36" y="68">LOW-LYING ZONE</text>
        <text className="map-risk-label" x="350" y="242">LOW-LYING ZONE</text>
        {Array.isArray(routePlan?.roads) && routePlan.roads.map((road) => {
          const p1 = SECTOR_HUBS[road.from];
          const p2 = SECTOR_HUBS[road.to];
          if (!p1 || !p2) return null;
          const isActive = !road.blocked && activePairs.has(`${road.from}|${road.to}`);
          const mx = (p1[0] + p2[0]) / 2;
          const my = (p1[1] + p2[1]) / 2;
          return (
            <g key={road.id}>
              <line
                x1={p1[0]}
                y1={p1[1]}
                x2={p2[0]}
                y2={p2[1]}
                className={`map-road-edge ${road.blocked ? "blocked" : isActive ? "active" : "passable"}`}
              >
                <title>{`${road.name} (${road.from} ↔ ${road.to}, w=${road.weight}) — ${road.blocked ? "FLOODED" : "Passable"}`}</title>
              </line>
              {road.blocked && (
                <g transform={`translate(${mx} ${my})`} className="road-blocked-mark">
                  <circle r="9" />
                  <text y="3.5">✕</text>
                </g>
              )}
            </g>
          );
        })}
        {pending.map((request, index) => {
          const point = mapPoint(request.area, index);
          const band = priorityBand(request.priorityScore);
          const pinTone = band.className === "critical" ? "critical" : band.className === "high" ? "high" : "normal";
          return (
            <g
              key={`request-${request.id}`}
              className={`map-pin map-request ${pinTone}`}
              transform={`translate(${point.x} ${point.y})`}
              aria-label={`${band.label} request, ${request.area}: ${request.location}`}
            >
              <title>{`${band.label} request — ${request.area}: ${request.location} (${request.priorityScore || 0})`}</title>
              <circle r="12" />
              <text y="4">{pinTone === "critical" ? "!" : pinTone === "high" ? "H" : "R"}</text>
            </g>
          );
        })}
        {resources.map((resource, index) => {
          const point = mapPoint(resource.area, index, true);
          return (
            <g
              key={`resource-${resource.id}`}
              className={`map-pin map-resource ${resource.available ? "available" : "unavailable"}`}
              transform={`translate(${point.x} ${point.y})`}
              aria-label={`${resource.name}, ${resource.available ? "available" : "assigned"}, ${resource.area}`}
            >
              <title>{`${resource.name} — ${resource.available ? "available" : "assigned"} — ${resource.area}`}</title>
              <circle r="10" />
              <text y="4">{resource.type === "BOAT" ? "B" : resource.type === "MEDICAL_TEAM" ? "M" : "T"}</text>
            </g>
          );
        })}
      </svg>
      <div className={`route-banner ${routePlan ? (routePlan.routeAvailable ? "valid" : "blocked") : ""}`} role="status" aria-live="polite">
        {routePlan
          ? routePlan.routeAvailable
            ? <><strong>Dijkstra route ({routePlan.from} → {routePlan.to}):</strong> {routePlan.path.join(" → ")} · Distance <code>{routePlan.distance}</code> · {routePlan.blockedRoads?.length || 0} flooded road(s) avoided (Level {routePlan.floodLevel}).</>
            : <><strong>Route alert:</strong> No passable road between <strong>{routePlan.from}</strong> and <strong>{routePlan.to}</strong> at flood level {routePlan.floodLevel} — consider boat / helicopter dispatch.</>
          : "Select a ticket or change flood level to preview Dijkstra safest path."}
      </div>
      <div className="map-legend" aria-label="Map legend">
        <span><i className="legend-dot critical" />Critical request</span>
        <span><i className="legend-dot high" />High request</span>
        <span><i className="legend-dot normal" />Other pending</span>
        <span><i className="legend-dot resource" />Available team</span>
        <span><i className="legend-zone" />Low-lying zone</span>
        <span><i className="map-legend-route" />Dijkstra safe path</span>
        <span><i className="map-legend-blocked" />Flooded road</span>
      </div>
      <p className="muted small">Illustrative demo locations only. This map is not GPS or a live flood map.</p>
    </div>
  );
}

export function GuideAccordion({ reduceMotion }) {
  const sections = [
    {
      value: "community",
      title: "I need help",
      body: "Open Request help, enter a nearby landmark and the number of people, choose the main need, then send. Your ticket appears in Track request. No account is needed."
    },
    {
      value: "team",
      title: "I am on the response team",
      body: "Sign in with an authorized team account. Review the priority queue, select a pending request, then assign a free team or use Recommended Team. The server checks your permission."
    },
    {
      value: "offline",
      title: "The connection is unreliable",
      body: "Use Go Offline to demonstrate local ticket storage. When online again, Sync Outbox sends queued requests with their original UUIDs, avoiding duplicate tickets."
    },
    {
      value: "demo",
      title: "I am presenting the project",
      body: "Run the non-destructive Crisis Surge, show the live map and queue, verify the activity ledger, then explain that this is a local demo and does not contact emergency services."
    }
  ];

  return (
    <Accordion.Root className="guide-accordion" multiple>
      {sections.map((section) => (
        <Accordion.Item key={section.value} value={section.value} className="guide-item">
          <Accordion.Header className="guide-header">
            <Accordion.Trigger className="guide-trigger" data-reduce-motion={reduceMotion}>
              <span>{section.title}</span><span className="guide-chevron" aria-hidden="true">+</span>
            </Accordion.Trigger>
          </Accordion.Header>
          <Accordion.Panel className="guide-panel">
            <p>{section.body}</p>
          </Accordion.Panel>
        </Accordion.Item>
      ))}
    </Accordion.Root>
  );
}

export function TrendChart({ requests }) {
  const sorted = [...requests].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const series = sorted.slice(-12);

  if (!series.length) {
    return (
      <div className="chart-well">
        <svg className="telemetry-svg" viewBox="0 0 640 220" role="img" aria-label="Dynamic request priority curve">
          <text x="320" y="114" textAnchor="middle" fill="#90A0BE" fontSize="13">
            No requests yet — add demo data to animate the curve.
          </text>
        </svg>
      </div>
    );
  }

  const w = 640;
  const h = 220;
  const padL = 42;
  const padR = 20;
  const padT = 22;
  const padB = 34;
  const plotW = w - padL - padR;
  const plotH = h - padT - padB;
  const stepX = series.length > 1 ? plotW / (series.length - 1) : 0;

  const pts = series.map((r, i) => {
    const score = Math.max(0, Math.min(100, Number(r.priorityScore || 0)));
    return {
      id: r.id,
      x: series.length > 1 ? padL + i * stepX : padL + plotW / 2,
      y: padT + plotH - (score / 100) * plotH,
      score,
      area: r.area || "Zone",
      need: r.need || ""
    };
  });

  const avgPts = pts.map((p, i) => {
    const slice = pts.slice(Math.max(0, i - 2), i + 1);
    const avg = slice.reduce((sum, item) => sum + item.score, 0) / slice.length;
    return { x: p.x, y: padT + plotH - (avg / 100) * plotH };
  });

  const smoothPath = (arr) =>
    arr.reduce((d, p, i) => {
      if (i === 0) return `M ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
      const prev = arr[i - 1];
      const cx = ((prev.x + p.x) / 2).toFixed(1);
      return `${d} C ${cx} ${prev.y.toFixed(1)}, ${cx} ${p.y.toFixed(1)}, ${p.x.toFixed(1)} ${p.y.toFixed(1)}`;
    }, "");

  const lineD = smoothPath(pts);
  const areaD = `${lineD} L ${pts[pts.length - 1].x.toFixed(1)} ${(padT + plotH).toFixed(1)} L ${pts[0].x.toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
  const avgD = smoothPath(avgPts);
  const avgScore = Math.round(pts.reduce((s, p) => s + p.score, 0) / pts.length);
  const peak = Math.max(...pts.map((p) => p.score));

  return (
    <>
      <div className="chart-well">
        <svg className="telemetry-svg" viewBox="0 0 640 220" role="img" aria-label="Dynamic request priority and volume trend chart">
          <defs>
            <linearGradient id="reactCoralAreaGrad" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor="#FF6B5B" stopOpacity="0.46" />
              <stop offset="70%" stopColor="#FF6B5B" stopOpacity="0.08" />
              <stop offset="100%" stopColor="#FF6B5B" stopOpacity="0" />
            </linearGradient>
            <linearGradient id="reactCoralLineGrad" x1="0" y1="0" x2="1" y2="0">
              <stop offset="0%" stopColor="#E0A96D" />
              <stop offset="45%" stopColor="#FF6B5B" />
              <stop offset="100%" stopColor="#FF9A8B" />
            </linearGradient>
          </defs>
          {[0, 25, 50, 75, 100].map((val) => {
            const y = padT + plotH - (val / 100) * plotH;
            return (
              <g key={val}>
                <line x1={padL} y1={y} x2={w - padR} y2={y} stroke="rgba(231,220,200,0.09)" strokeDasharray="4 6" />
                <text x={padL - 8} y={y + 4} textAnchor="end" fill="#8C9DBB" fontSize="10" fontFamily="Martian Mono, monospace">
                  {val}
                </text>
              </g>
            );
          })}
          <path d={areaD} fill="url(#reactCoralAreaGrad)" className="chart-area-fade" />
          <path d={avgD} fill="none" stroke="rgba(224,169,109,0.72)" strokeWidth="2" strokeDasharray="5 5" />
          <path d={lineD} fill="none" stroke="url(#reactCoralLineGrad)" strokeWidth="3.2" strokeLinecap="round" className="chart-line-draw" />
          {pts.map((p) => (
            <g className="chart-node" key={p.id}>
              <title>{`${p.area} · ${p.need} · Score ${p.score}/100`}</title>
              <circle cx={p.x} cy={p.y} r="7" fill="rgba(255,107,91,0.22)" />
              <circle cx={p.x} cy={p.y} r="3.6" fill="#FF8C7D" stroke="#0C1426" strokeWidth="1.6" />
            </g>
          ))}
        </svg>
      </div>
      <div className="chart-foot">
        <span className="chart-chip"><i className="swatch-dot coral" />Priority score curve</span>
        <span className="chart-chip"><i className="swatch-dot gold" />Moving baseline</span>
        <span className="muted small">Avg {avgScore} · Peak {peak} · Last {series.length} plotted</span>
      </div>
    </>
  );
}

export function NeedDonutChart({ requests }) {
  const palette = [
    { key: "RESCUE", label: "Rescue", color: "#FF6B5B" },
    { key: "MEDICAL", label: "Medical", color: "#E0A96D" },
    { key: "FOOD", label: "Food & Water", color: "#44DFD0" },
    { key: "SHELTER", label: "Shelter", color: "#7AA2FF" }
  ];
  const counts = palette.map((item) => ({
    ...item,
    count: requests.filter((r) => r.need === item.key).length
  }));
  const total = requests.length;
  const r = 68;
  const cx = 100;
  const cy = 100;
  const circumference = 2 * Math.PI * r;
  let offset = 0;

  return (
    <div className="donut-layout">
      <div className="donut-well">
        <svg className="donut-svg" viewBox="0 0 200 200" role="img" aria-label="Dynamic donut chart of rescue need types">
          <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(5,9,20,0.65)" strokeWidth="26" />
          {total === 0 ? (
            <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(231,220,200,0.12)" strokeWidth="22" />
          ) : (
            counts
              .filter((item) => item.count > 0)
              .map((item) => {
                const frac = item.count / total;
                const len = Math.max(0, frac * circumference - 3);
                const dashOffset = -offset;
                offset += frac * circumference;
                return (
                  <circle
                    key={item.key}
                    cx={cx}
                    cy={cy}
                    r={r}
                    fill="none"
                    stroke={item.color}
                    strokeWidth="22"
                    strokeLinecap="round"
                    strokeDasharray={`${len.toFixed(1)} ${circumference.toFixed(1)}`}
                    strokeDashoffset={dashOffset.toFixed(1)}
                    transform={`rotate(-90 ${cx} ${cy})`}
                    className="donut-arc"
                  >
                    <title>{`${item.label}: ${item.count} (${Math.round(frac * 100)}%)`}</title>
                  </circle>
                );
              })
          )}
          <circle cx={cx} cy={cy} r="49" fill="#0F182B" stroke="rgba(231,220,200,0.14)" strokeWidth="1.5" />
          <text x={cx} y={cy - 4} textAnchor="middle" fill="#F4EDE0" fontSize="26" fontWeight="700" fontFamily="Martian Mono, monospace">
            {total}
          </text>
          <text x={cx} y={cy + 16} textAnchor="middle" fill="#90A0BE" fontSize="10" letterSpacing="0.12em">
            TICKETS
          </text>
        </svg>
      </div>
      <ul className="donut-legend">
        {counts.map((item) => {
          const pct = total ? Math.round((item.count / total) * 100) : 0;
          return (
            <li key={item.key}>
              <span className="donut-dot" style={{ background: item.color }} />
              <span className="donut-name">{item.label}</span>
              <strong className="mono">{item.count}</strong>
              <span className="muted small">{pct}%</span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function SectorLoadBars({ requests }) {
  const sectors = ["Sector A", "Sector B", "Sector C", "Sector D"];
  const rows = sectors.map((sec) => {
    const matches = requests.filter((r) => String(r.area || "").toLowerCase().includes(sec.toLowerCase()));
    return {
      name: sec,
      total: matches.length,
      open: matches.filter((r) => r.status === "PENDING" || r.status === "QUEUED_OFFLINE").length
    };
  });
  const other = requests.filter(
    (r) => !sectors.some((sec) => String(r.area || "").toLowerCase().includes(sec.toLowerCase()))
  );
  if (other.length > 0) {
    rows.push({
      name: "Other",
      total: other.length,
      open: other.filter((r) => r.status === "PENDING" || r.status === "QUEUED_OFFLINE").length
    });
  }
  const maxVal = Math.max(1, ...rows.map((d) => d.total));

  return (
    <div className="sector-bars">
      {rows.map((d) => (
        <div className="sector-bar-row" key={d.name}>
          <div className="sector-bar-meta">
            <span>{d.name}</span>
            <span className="mono">
              {d.total} total · <em style={{ color: "#FF8C7D", fontStyle: "normal" }}>{d.open} open</em>
            </span>
          </div>
          <div className="sector-bar-track">
            <i style={{ width: `${Math.round((d.total / maxVal) * 100)}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function RadialGauge({ id, ratio, colorA, colorB, label, caption }) {
  const clamped = Math.max(0, Math.min(1, Number(ratio || 0)));
  const r = 64;
  const cx = 90;
  const cy = 92;
  const arcLen = Math.PI * r;
  const dash = (clamped * arcLen).toFixed(1);
  const pct = Math.round(clamped * 100);
  const gid = `react_rg_${id}`;

  return (
    <div className="radial-well">
      <svg className="radial-svg" viewBox="0 0 180 116" role="img" aria-label={caption}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="0">
            <stop offset="0%" stopColor={colorA} />
            <stop offset="100%" stopColor={colorB} />
          </linearGradient>
        </defs>
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="rgba(231,220,200,0.12)"
          strokeWidth="14"
          strokeLinecap="round"
        />
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={`url(#${gid})`}
          strokeWidth="14"
          strokeLinecap="round"
          strokeDasharray={`${dash} ${arcLen.toFixed(1)}`}
          className="radial-arc"
        />
        <text x={cx} y={cy - 18} textAnchor="middle" fill="#F4EDE0" fontSize="22" fontWeight="700" fontFamily="Martian Mono, monospace">
          {pct}%
        </text>
        <text x={cx} y={cy} textAnchor="middle" fill="#9EB0CE" fontSize="11">
          {label}
        </text>
      </svg>
      <span className="radial-caption">{caption}</span>
    </div>
  );
}

export function LocationPicker({
  location,
  area,
  notes,
  online,
  labels,
  onLocationChange,
  onSelectLocation,
  onNotify
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [locating, setLocating] = useState(false);
  const [gpsInfo, setGpsInfo] = useState(null);
  const [statusMessage, setStatusMessage] = useState(
    "Open Location to detect GPS automatically, tap a sector on the pad, or pick a nearby landmark."
  );
  const [statusTone, setStatusTone] = useState("neutral");
  const [pin, setPin] = useState({ x: 145, y: 58, area: area || "Sector A" });

  async function detectCurrentLocation(openDrawerToo = false) {
    if (openDrawerToo) setDrawerOpen(true);
    if (!navigator?.geolocation) {
      setDrawerOpen(true);
      setStatusTone("warning");
      setStatusMessage("Browser geolocation is not available here. Tap a sector or landmark below.");
      onNotify?.("Geolocation is unavailable on this browser; pick a sector or landmark below.", "warning");
      return;
    }

    setLocating(true);
    setStatusTone("neutral");
    setStatusMessage("Requesting current location permission from your device…");

    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const accuracy = pos.coords.accuracy;
        const placeName = await reverseGeocodeNominatim(lat, lng, online);
        const formatted = formatGpsLocation(lat, lng, accuracy, placeName);
        const nextArea = inferSectorFromPlace(placeName, area);
        const nextNotes = mergeGpsNotes(notes, lat, lng, accuracy);

        const fracX = Math.abs(Math.round(lng * 1000)) % 250;
        const fracY = Math.abs(Math.round(lat * 1000)) % 88;
        const sectorMatch = nextArea.match(/([ABCD])$/)?.[1] || "A";
        const baseOrigins = { A: [24, 16], B: [344, 16], C: [24, 134], D: [344, 134] };
        const [bx, by] = baseOrigins[sectorMatch];
        const nextPin = { x: bx + fracX, y: by + fracY, area: nextArea };

        const gpsRecord = { lat, lng, accuracy, placeName, formatted };
        setGpsInfo(gpsRecord);
        setPin(nextPin);
        setLocating(false);
        setStatusTone("success");
        setStatusMessage(
          placeName
            ? `Current location selected: ${formatted}`
            : `Current GPS selected: ${lat.toFixed(5)}, ${lng.toFixed(5)}${accuracy ? ` (±${Math.round(accuracy)}m)` : ""}`
        );
        onSelectLocation({ location: formatted, area: nextArea, notes: nextNotes });
        onNotify?.("Current location selected and added to your request.");
      },
      (err) => {
        setLocating(false);
        setDrawerOpen(true);
        setStatusTone("warning");
        const reason =
          err?.code === 1
            ? "Location permission denied. Allow location in your browser bar or select a spot below."
            : err?.code === 3
              ? "GPS lookup timed out. Move near a window or pick a nearby spot below."
              : "Could not read GPS signal. Tap any sector or landmark below.";
        setStatusMessage(reason);
        onNotify?.(reason, "warning");
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 }
    );
  }

  function applyGpsRecord() {
    if (!gpsInfo) {
      detectCurrentLocation(true);
      return;
    }
    const nextNotes = mergeGpsNotes(notes, gpsInfo.lat, gpsInfo.lng, gpsInfo.accuracy);
    const nextArea = inferSectorFromPlace(gpsInfo.placeName, area);
    onSelectLocation({ location: gpsInfo.formatted, area: nextArea, notes: nextNotes });
    onNotify?.("Applied detected current GPS location.");
  }

  function handlePadClick(event) {
    const svg = event.currentTarget;
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const x = Math.max(16, Math.min(624, Math.round(((event.clientX - rect.left) / rect.width) * 640)));
    const y = Math.max(16, Math.min(224, Math.round(((event.clientY - rect.top) / rect.height) * 240)));
    const pickedArea = inferSectorFromPoint(x, y);
    const label = `${pickedArea} Pin (${Math.round((x / 640) * 100)}%, ${Math.round((y / 240) * 100)}%)`;
    setPin({ x, y, area: pickedArea });
    setStatusTone("success");
    setStatusMessage(`Pinned ${label}`);
    onSelectLocation({ location: label, area: pickedArea });
  }

  function pickPreset(preset) {
    setPin({ x: preset.x, y: preset.y, area: preset.area });
    setStatusTone("success");
    setStatusMessage(`Selected ${preset.label} (${preset.area})`);
    onSelectLocation({ location: preset.label, area: preset.area });
  }

  return (
    <div className="field field-wide location-field">
      <div className="location-header">
        <label htmlFor="resident-location-input">{labels?.whereLabel || "Where are you?"} <b>*</b></label>
        <div className="location-action-bar">
          <button
            type="button"
            className="loc-pill-btn primary"
            onClick={() => detectCurrentLocation(false)}
            disabled={locating}
          >
            <span aria-hidden="true">⌖</span>
            {locating ? "Detecting location…" : (labels?.useCurrentLoc || "Use current location")}
          </button>
          <button
            type="button"
            className="loc-pill-btn"
            aria-expanded={drawerOpen}
            onClick={() => setDrawerOpen((value) => !value)}
          >
            <span aria-hidden="true">◎</span>
            {drawerOpen ? (labels?.closeLocation || "Close location") : (labels?.openLocation || "Open location")}
          </button>
        </div>
      </div>

      <input
        id="resident-location-input"
        value={location}
        maxLength={80}
        required
        placeholder={labels?.wherePlaceholder || "Street, village, nearby landmark — or tap Use current location"}
        onChange={(event) => onLocationChange(event.target.value)}
      />

      {gpsInfo && (
        <div className="gps-chip">
          <span>
            GPS lock: <strong>{gpsInfo.lat.toFixed(5)}, {gpsInfo.lng.toFixed(5)}</strong>
            {gpsInfo.accuracy ? ` (±${Math.round(gpsInfo.accuracy)}m)` : ""}
          </span>
          <a
            href={`https://www.openstreetmap.org/?mlat=${gpsInfo.lat}&mlon=${gpsInfo.lng}#map=16/${gpsInfo.lat}/${gpsInfo.lng}`}
            target="_blank"
            rel="noreferrer"
          >
            View on OpenStreetMap ↗
          </a>
        </div>
      )}

      {drawerOpen && (
        <div className="location-drawer" role="region" aria-label="Interactive location picker">
          <div className="location-gps-bar">
            <div className={`location-status-text tone-${statusTone}`}>{statusMessage}</div>
            <div className="button-row">
              <button
                type="button"
                className="loc-pill-btn primary"
                onClick={() => detectCurrentLocation(true)}
                disabled={locating}
              >
                {locating ? "Finding GPS…" : gpsInfo ? "Refresh current location" : "Select current location"}
              </button>
              {gpsInfo && (
                <button type="button" className="loc-pill-btn" onClick={applyGpsRecord}>
                  Apply GPS to form
                </button>
              )}
            </div>
          </div>

          <p className="muted small" style={{ margin: "2px 0 8px" }}>
            Click anywhere on the sector pad to drop a pin, or tap a nearby landmark chip:
          </p>

          <svg
            className="location-map-pad"
            viewBox="0 0 640 240"
            role="img"
            aria-label="Interactive Sector A to D pin selector"
            onClick={handlePadClick}
          >
            <rect className="loc-pad-zone" x="10" y="10" width="305" height="106" rx="14" />
            <rect className="loc-pad-zone" x="325" y="10" width="305" height="106" rx="14" />
            <rect className="loc-pad-zone" x="10" y="124" width="305" height="106" rx="14" />
            <rect className="loc-pad-zone" x="325" y="124" width="305" height="106" rx="14" />
            <text className="loc-pad-title" x="26" y="34">Sector A · North Low-lying</text>
            <text className="loc-pad-title" x="341" y="34">Sector B · River Bridge</text>
            <text className="loc-pad-title" x="26" y="148">Sector C · Highland Route</text>
            <text className="loc-pad-title" x="341" y="148">Sector D · Block D Drainage</text>
            <g className="location-pin-group" transform={`translate(${pin.x}, ${pin.y})`}>
              <circle r="15" className="location-pin-pulse" />
              <circle r="6" fill="#FF6B5B" stroke="#F4EDE0" strokeWidth="2" />
            </g>
          </svg>

          <div className="location-presets">
            {LOCATION_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={`location-preset-chip ${location === preset.label ? "active" : ""}`}
                onClick={() => pickPreset(preset)}
              >
                <span>{preset.area}</span>
                <strong>{preset.label}</strong>
              </button>
            ))}
          </div>

          <div className="location-drawer-foot">
            <span className="muted small">Active sector: <strong style={{ color: "var(--gold)" }}>{area}</strong></span>
            <button type="button" className="loc-pill-btn" onClick={() => setDrawerOpen(false)}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
