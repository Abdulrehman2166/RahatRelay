import { motion } from "framer-motion";
import { Badge, Button, Card, Metric } from "../components.jsx";

/**
 * Dedicated, role-specific landing hubs. Each hub is a focused, advanced
 * surface for one user type instead of the generic shared shell:
 *   - ResidentCareHub  → big simple resident actions + latest ticket
 *   - FoodPartnerPortal→ surplus posting, freshness timers, impact KPIs
 *   - FieldRunnerView  → open / active dispatch runs on mobile-friendly cards
 *
 * Hubs are purely presentational; they never call protected APIs directly and
 * navigate through the App's permission-aware `navigate()`.
 */

function ExpiryPill({ status, t }) {
  const tone = status === "EXPIRING_SOON" ? "soon" : status === "EXPIRED" ? "expired" : "ok";
  return <span className={`expiry-pill ${tone}`}>{t.relief.expiryBadge[status] || status}</span>;
}

export function ResidentCareHub({ t, latestTicket, onNavigate, onOpenDrawer, statusText, lang, reduceMotion }) {
  const copy = t.workspaces.resident;
  const actions = copy.actions;
  const tiles = [
    { key: "help", icon: "🛟", onClick: () => onNavigate("resident") },
    { key: "ai", icon: "✦", onClick: () => onOpenDrawer("ai") },
    { key: "repairs", icon: "🔧", onClick: () => onNavigate("homehelp") },
    { key: "track", icon: "📍", onClick: () => onNavigate("tracker") }
  ];

  return (
    <div className={`page-content hub-page ${lang === "ur" ? "citizen-rtl" : ""}`} dir={lang === "ur" ? "rtl" : "ltr"}>
      <div className="hub-hero">
        <p className="eyebrow">{t.workspaces.hubEyebrow}</p>
        <h1>{copy.hub.title}</h1>
        <p className="muted">{copy.hub.desc}</p>
      </div>

      <div className="hub-tile-grid">
        {tiles.map((tile) => (
          <motion.button
            key={tile.key}
            type="button"
            className="hub-tile"
            onClick={tile.onClick}
            whileHover={reduceMotion ? undefined : { y: -4 }}
            whileTap={reduceMotion ? undefined : { scale: 0.98 }}
            transition={{ duration: 0.18 }}
          >
            <span className="hub-tile-icon" aria-hidden="true">{tile.icon}</span>
            <strong>{actions[tile.key]}</strong>
          </motion.button>
        ))}
      </div>

      <Card>
        <div className="card-heading">
          <div>
            <p className="eyebrow">{copy.hub.latestTicket}</p>
            <h2>{latestTicket ? latestTicket.location : copy.hub.noTicket}</h2>
          </div>
          {latestTicket && <Badge tone="navy">{statusText(latestTicket.status)}</Badge>}
        </div>
        <div className="button-row">
          <Button onClick={() => onNavigate(latestTicket ? "tracker" : "resident")}>
            {latestTicket ? actions.track : actions.help}
          </Button>
        </div>
      </Card>
    </div>
  );
}

export function FoodPartnerPortal({ t, donations, onNavigate, onOpenDrawer, lang, reduceMotion }) {
  const copy = t.workspaces.donor;
  const actions = copy.actions;
  const totalBoxesSent = donations.reduce((sum, d) => sum + Number(d.totalBoxes || d.remainingBoxes || 0), 0);
  const remaining = donations.reduce((sum, d) => sum + Number(d.remainingBoxes || 0), 0);
  const fresh = donations.filter((d) => (d.expiryStatus || "OK") === "OK").length;
  const expiring = donations.filter((d) => d.expiryStatus === "EXPIRING_SOON").length;
  const batches = donations.slice(0, 6);

  return (
    <div className={`page-content hub-page ${lang === "ur" ? "citizen-rtl" : ""}`} dir={lang === "ur" ? "rtl" : "ltr"}>
      <div className="hub-hero">
        <p className="eyebrow">{t.workspaces.hubEyebrow}</p>
        <h1>{copy.hub.title}</h1>
        <p className="muted">{copy.hub.desc}</p>
      </div>

      <div className="metric-grid compact-grid">
        <Metric label={copy.hub.totalBoxesSent} value={totalBoxesSent} reduceMotion={reduceMotion} />
        <Metric label={copy.hub.remaining} value={remaining} reduceMotion={reduceMotion} />
        <Metric label={copy.hub.freshBatches} value={fresh} reduceMotion={reduceMotion} />
        <Metric label={copy.hub.expiringSoon} value={expiring} accent reduceMotion={reduceMotion} />
      </div>

      <div className="button-row">
        <Button onClick={() => onNavigate("relief")}>{actions.post}</Button>
        <Button tone="outline" onClick={() => onNavigate("relief")}>{actions.send}</Button>
        <Button tone="glass" onClick={() => onOpenDrawer("ai")}>{actions.ai}</Button>
      </div>

      <Card>
        <div className="card-heading">
          <div><p className="eyebrow">{copy.hub.overview}</p><h2>{t.relief.boardHeading}</h2></div>
          <Button tone="text" onClick={() => onNavigate("relief")}>{actions.board}</Button>
        </div>
        <div className="hub-batch-grid">
          {batches.map((d) => (
            <div className="hub-batch-card" key={d.id}>
              <div className="hub-batch-top">
                <strong>{d.donorName}</strong>
                <ExpiryPill status={d.expiryStatus || "OK"} t={t} />
              </div>
              <p className="muted">{d.category}</p>
              <div className="hub-batch-stat"><strong>{d.remainingBoxes}</strong><span>{t.relief.kpiAvailable}</span></div>
            </div>
          ))}
          {!batches.length && <p className="muted">{copy.hub.noBatches}</p>}
        </div>
      </Card>
    </div>
  );
}

export function FieldRunnerView({ t, requests, resources, onNavigate, onOpenDrawer, statusText, sectorText, needText, lang, reduceMotion }) {
  const copy = t.workspaces.volunteer;
  const actions = copy.actions;
  const openRuns = requests.filter((r) => r.status === "PENDING");
  const activeRuns = requests.filter((r) => r.status === "ASSIGNED" || r.status === "ENROUTE");
  const freeTeams = resources.filter((r) => r.available).length;

  const renderCards = (list, emptyText) => (
    <div className="hub-run-grid">
      {list.slice(0, 8).map((r) => (
        <div className="hub-run-card" key={r.id}>
          <div className="hub-run-top">
            <strong>{sectorText(r.area)}</strong>
            <Badge tone="navy">{statusText(r.status)}</Badge>
          </div>
          <p className="muted">{r.location}</p>
          <div className="hub-run-meta">
            <span>{needText(r.need)}</span>
            <span>{r.householdSize} · {r.priorityScore}</span>
          </div>
          <Button tone="outline" onClick={() => onNavigate("relief")}>{copy.hub.viewRequest}</Button>
        </div>
      ))}
      {!list.length && <p className="muted">{emptyText}</p>}
    </div>
  );

  return (
    <div className={`page-content hub-page ${lang === "ur" ? "citizen-rtl" : ""}`} dir={lang === "ur" ? "rtl" : "ltr"}>
      <div className="hub-hero">
        <p className="eyebrow">{t.workspaces.hubEyebrow}</p>
        <h1>{copy.hub.title}</h1>
        <p className="muted">{copy.hub.desc}</p>
      </div>

      <Card>
        <div className="card-heading">
          <div>
            <p className="eyebrow">{copy.hub.myStatus}</p>
            <h2>{freeTeams > 0 ? copy.hub.availableNow : copy.hub.onDuty}</h2>
          </div>
          <Badge tone={freeTeams > 0 ? "green" : "amber"}>{freeTeams} · {copy.hub.freeTeams}</Badge>
        </div>
        <div className="button-row">
          <Button onClick={() => onNavigate("relief")}>{actions.food}</Button>
          <Button tone="outline" onClick={() => onNavigate("hub")}>{actions.active}</Button>
          <Button tone="glass" onClick={() => onOpenDrawer("ai")}>{actions.ai}</Button>
        </div>
      </Card>

      <div className="content-grid two-col">
        <Card>
          <div className="card-heading"><div><p className="eyebrow">{copy.hub.openRuns}</p><h2>{openRuns.length}</h2></div></div>
          {renderCards(openRuns, copy.hub.noRuns)}
        </Card>
        <Card>
          <div className="card-heading"><div><p className="eyebrow">{copy.hub.activeRuns}</p><h2>{activeRuns.length}</h2></div></div>
          {renderCards(activeRuns, copy.hub.noRuns)}
        </Card>
      </div>
    </div>
  );
}

export default function WorkspaceHub(props) {
  const { workspaceId } = props;
  if (workspaceId === "donor") return <FoodPartnerPortal {...props} />;
  if (workspaceId === "volunteer") return <FieldRunnerView {...props} />;
  return <ResidentCareHub {...props} />;
}
