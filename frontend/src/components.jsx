import { Accordion } from "@animate-ui/react/primitives/base-ui/accordion";
import { motion } from "framer-motion";
import { mapPoint, priorityBand } from "./domain.js";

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

export function SituationMap({ requests, resources, severity }) {
  const pending = requests.filter((request) =>
    request.status === "PENDING" || request.status === "QUEUED_OFFLINE"
  );
  const lowZones = severity === "CALM" ? "" : ` flood-${severity.toLowerCase()}`;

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
          Illustrative map of four demo sectors. Pins show local requests and resources, not GPS locations.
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
      <div className="map-legend" aria-label="Map legend">
        <span><i className="legend-dot critical" />Critical request</span>
        <span><i className="legend-dot high" />High request</span>
        <span><i className="legend-dot normal" />Other pending</span>
        <span><i className="legend-dot resource" />Available team</span>
        <span><i className="legend-zone" />Low-lying zone</span>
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
