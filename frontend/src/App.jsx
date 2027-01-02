import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "framer-motion";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  AnimatedNumber,
  Badge,
  Button,
  Card,
  GuideAccordion,
  LocationPicker,
  Message,
  Metric,
  PageHeading,
  SkeletonCard,
  SkeletonRow,
  SituationMap
} from "./components.jsx";
import { extractGpsCoords, parseSmsPayload, priorityBand, requestStatus, scoreTriage } from "./domain.js";
import { CITIZEN_I18N, getUiText } from "./i18n.js";
import { buildRescuePassPayload, renderQrSvgMarkup } from "./qr.js";
import { matchVoiceCommand, parseVoiceTranscript, prefersReducedMotion, speakText } from "./voice.js";
import HeroStage from "./HeroStage.jsx";
import ScrollStory from "./ScrollStory.jsx";
import { AiDrawers, GreetingBanner, HomeHelpPage, ProviderPortalPage } from "./DualMode.jsx";
import ToastRail from "./ToastRail.jsx";
import CommandPalette from "./CommandPalette.jsx";
import { dismissToast, enqueueToast, TOAST_DEFAULT_DURATION } from "./toastRail.js";
import { buildPaletteItems } from "./commandPalette.js";
import { ChamferButton, Parallax, ScrollProgressRibbon, SignalPill } from "./FuturisticUI.jsx";
import {
  ImpactHeader,
  LedgerLink,
  RescueLifeline,
  RescueTimeline,
  StickyTelemetryBar
} from "./PageScrollStory.jsx";
import { AuditVelocitySparkline, FleetCapacityGauges, SectorPressureChart } from "./TelemetryCharts.jsx";
import { buildWorkspaceNav, getWorkspace, landingPageForRole, workspaceForRole } from "./workspaces/registry.js";
import WorkspaceHeader from "./workspaces/WorkspaceHeader.jsx";
import WorkspaceHub from "./workspaces/hubs.jsx";

import floodIllustration from "./assets/images/flood-response.jpg";
import requestIllustration from "./assets/images/request-help.jpg";
import trackerIllustration from "./assets/images/track-request.jpg";
import dispatchIllustration from "./assets/images/dispatch-team.jpg";
import reliefIllustration from "./assets/images/relief-supplies.jpg";
import guideIllustration from "./assets/images/help-guide.jpg";
import accountIllustration from "./assets/images/team-account.jpg";
import auditIllustration from "./assets/images/activity-record.jpg";

const OUTBOX_KEY = "rahatrelay_outbox_v1";
const LAST_TICKET_KEY = "rr_last_ticket_id";
const RECENT_TICKETS_KEY = "rr_recent_ticket_ids";
const MY_EMAIL_KEY = "rr_my_email";
const API_BASE_KEY = "rr_api_base";

function normalizeApiBase(raw) {
  const value = String(raw || "").trim().replace(/\/+$/, "");
  if (!value) return "";
  if (!/^https?:\/\/[^/\s]+/i.test(value)) return "";
  return value;
}
// Only network failures and 5xx mean "server unavailable"; 4xx is a validation error.
const isRetryableError = (error) =>
  !error || error.status === undefined || error.status === 0 || error.status >= 500;

const escapeCsvCell = (value) => {
  let text = String(value ?? "");
  if (/^[=+\-@\t\r]/.test(text)) text = "'" + text;
  return `"${text.replaceAll('"', '""')}"`;
};

const PAGE_KEYS = ["hub", "home", "resident", "tracker", "command", "relief", "homehelp", "provider", "guide", "account", "logbook"];
// Clean, focused navigation. "Sign in / Account" is pinned at the TOP of the
// top bar so it is visible on every page; the sidebar only holds the pages that
// belong to the signed-in user's dedicated workspace (built by buildWorkspaceNav).
// Every label is bilingual via the whole-app dictionary.
// Page-level access policy. Empty list => public page (anyone can open it).
// Non-empty => the signed-in user must hold at least one of the listed codes.
// The Hotels & Marts food hub is public so any visitor can see available food;
// posting food requires a one-tap sign-in (hotel, mart or volunteer).
const PAGE_ACCESS = {
  hub: [],
  home: [],
  resident: [],
  tracker: [],
  homehelp: [],
  guide: [],
  account: [],
  relief: [],
  command: ["requests.assign"],
  logbook: ["audit.read"],
  provider: ["listings.create", "home.requests.manage"]
};
const SEVERITY = {
  CALM: { value: 28, floodLevel: 0 },
  WATCH: { value: 50, floodLevel: 1 },
  WARNING: { value: 72, floodLevel: 2 },
  EMERGENCY: { value: 90, floodLevel: 3 }
};
const INITIAL_REQUEST = {
  location: "",
  householdSize: 4,
  // No silent default: the citizen must see an explicit area (or use GPS). The
  // old "Sector A" default silently overwrote every location they typed.
  area: "",
  need: "RESCUE",
  medical: false,
  children: false,
  elderly: false,
  notes: "",
  // Private tracking contact. Guards the ticket so only its owner (or dispatch
  // staff) can look it up — never the whole public queue of strangers.
  email: ""
};
const SMS_SAMPLE = "RR#GULSHAN#5#MED,KID#NEED_WATER";

function createId() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (character) => {
    const random = Math.random() * 16 | 0;
    const value = character === "x" ? random : (random & 0x3 | 0x8);
    return value.toString(16);
  });
}

function readOutbox() {
  try {
    const items = JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]");
    return Array.isArray(items) ? items : [];
  } catch {
    return [];
  }
}

function shortId(id) {
  if (!id) return "—";
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

function timeLabel(value) {
  if (!value) return "—";
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "—"
    : date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function TableMessage({ children, columns }) {
  return <tr><td className="table-empty" colSpan={columns}>{children}</td></tr>;
}

function ScoreBadge({ score, breakdown }) {
  const band = priorityBand(score);
  return (
    <span className={`score-badge score-${band.className}`} title={breakdown?.join(" · ") || ""}>
      <span>{band.label}</span><strong>{Number(score) || 0}</strong>
    </span>
  );
}

function StatusBadge({ status, label }) {
  const tone = {
    PENDING: "coral",
    ASSIGNED: "navy",
    ENROUTE: "navy",
    COMPLETED: "green",
    QUEUED_OFFLINE: "amber",
    EXPIRED: "muted",
    REJECTED: "muted"
  }[status] || "muted";
  return <Badge tone={tone}>{label || requestStatus(status)}</Badge>;
}

function PageImage({ src, alt = "" }) {
  return <img className="page-illustration" src={src} alt={alt} loading="lazy" decoding="async" />;
}

export default function App() {
  const [page, setPage] = useState("home");
  const [severity, setSeverity] = useState("CALM");
  const [online, setOnline] = useState(true);
  const [requests, setRequests] = useState([]);
  const [resources, setResources] = useState([]);
  const [donations, setDonations] = useState([]);
  const [audit, setAudit] = useState([]);
  const [outbox, setOutbox] = useState(readOutbox);
  const outboxRef = useRef(outbox);
  const [auth, setAuth] = useState(() => ({
    token: localStorage.getItem("rr_token") || "",
    username: "",
    role: "",
    permissions: []
  }));
  const [lastTicketId, setLastTicketId] = useState(
    () => localStorage.getItem(LAST_TICKET_KEY) || ""
  );
  // Every ticket the person submitted from this device, newest first. The
  // tracker prefers these over any random ticket from the shared queue.
  const [recentTicketIds, setRecentTicketIds] = useState(() => {
    try {
      const raw = localStorage.getItem(RECENT_TICKETS_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      const list = Array.isArray(parsed) ? parsed.filter((item) => typeof item === "string" && item) : [];
      const stored = localStorage.getItem(LAST_TICKET_KEY);
      if (stored && !list.includes(stored)) list.unshift(stored);
      return list.slice(0, 8);
    } catch {
      return [];
    }
  });
  const [ticketSearch, setTicketSearch] = useState("");
  const [ticketSearchNotice, setTicketSearchNotice] = useState(null);
  // The email this device last submitted a flood request with. Used to scope
  // the private tracker lookup so a resident only ever sees their own tickets.
  const [myEmail, setMyEmail] = useState(() => localStorage.getItem(MY_EMAIL_KEY) || "");
  const myEmailRef = useRef(myEmail);
  const [refreshing, setRefreshing] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(0);
  const [toasts, setToasts] = useState([]);
  const [commandOpen, setCommandOpen] = useState(false);
  const [ledgerSweep, setLedgerSweep] = useState(null);
  const [busy, setBusy] = useState({});
  const [loadError, setLoadError] = useState("");
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [requestForm, setRequestForm] = useState(INITIAL_REQUEST);
  const [requestNotice, setRequestNotice] = useState(null);
  const [smsText, setSmsText] = useState(SMS_SAMPLE);
  const [smsNotice, setSmsNotice] = useState(null);
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [loginNotice, setLoginNotice] = useState(null);
  const [authTab, setAuthTab] = useState("signin");
  const [showLoginPass, setShowLoginPass] = useState(false);
  const [showRegPass, setShowRegPass] = useState(false);
  const [regForm, setRegForm] = useState({ fullName: "", username: "", phone: "", password: "", confirm: "", role: "RESIDENT" });
  const [regErrors, setRegErrors] = useState({});
  const [regNotice, setRegNotice] = useState(null);
  const [welcome, setWelcome] = useState(null);
  const [auditCheck, setAuditCheck] = useState(null);
  const [surgeStatus, setSurgeStatus] = useState(null);
  const [surgeMessage, setSurgeMessage] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  // Hotels & Marts food hub state.
  const [foodForm, setFoodForm] = useState({ partner: 0, donorName: "", category: 0, boxes: 30, hours: 6, targetArea: "ALL" });
  const [foodNotice, setFoodNotice] = useState(null);
  const [dispatchArea, setDispatchArea] = useState("ALL");
  const [dispatchNote, setDispatchNote] = useState("");
  const [assignRequestId, setAssignRequestId] = useState("");
  const [assignResourceId, setAssignResourceId] = useState("");
  const [assignMessage, setAssignMessage] = useState(null);
  const [recommendationMessage, setRecommendationMessage] = useState("");
  const [apiBase, setApiBase] = useState(
    () => normalizeApiBase(localStorage.getItem(API_BASE_KEY) || import.meta.env.VITE_API_BASE_URL || "")
  );
  const [backendInput, setBackendInput] = useState(
    () => normalizeApiBase(localStorage.getItem(API_BASE_KEY) || import.meta.env.VITE_API_BASE_URL || "")
  );
  const [connectionNotice, setConnectionNotice] = useState(null);
  const [lang, setLang] = useState(() => (localStorage.getItem("rr_lang") === "ur" ? "ur" : "en"));
  const [routePlan, setRoutePlan] = useState(null);
  const [voiceMode, setVoiceMode] = useState(null);
  const [voiceTranscriptNote, setVoiceTranscriptNote] = useState("");
  const [printModal, setPrintModal] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const recognitionRef = useRef(null);
  const authTokenRef = useRef(auth.token);
  const slaAlertRef = useRef(0);
  authTokenRef.current = auth.token;
  // Motion follows the operating system / browser "reduce motion" setting only.
  const systemReducedMotion = useReducedMotion();
  const reduceMotion = systemReducedMotion;
  const motionReduced = systemReducedMotion;
  const citizenDict = CITIZEN_I18N[lang] || CITIZEN_I18N.en;
  const t = getUiText(lang);
  const en = getUiText("en");
  // Each role resolves to a dedicated workspace (resident/donor/volunteer/
  // coordinator/provider/governance). Signed-out visitors use the resident
  // workspace. The sidebar only renders the pages that belong to this workspace.
  const workspaceId = workspaceForRole(auth.role);
  const wsText = t.workspaces?.[getWorkspace(workspaceId).id] || {};
  const navGroups = useMemo(() => buildWorkspaceNav(workspaceId, t), [workspaceId, t]);
  const needText = (need) => citizenDict.needs[need] || need || "—";
  const statusText = (status) => citizenDict.statuses[status] || requestStatus(status);
  const sectorText = (area) => t.sectors[area] || area || "—";
  const severityLabel = (key) => t.severity[key] || key;

  const isSignedIn = Boolean(auth.token && auth.username);
  const hasPermission = useCallback(
    (permission) => auth.permissions.includes(permission),
    [auth.permissions]
  );
  const canAssign = isSignedIn && hasPermission("requests.assign");
  const canClaim = isSignedIn && hasPermission("donations.claim");
  const canVerify = isSignedIn && hasPermission("audit.verify");
  const canRunSurge = isSignedIn && hasPermission("demo.surge");
  const canViewPage = useCallback(
    (key) => {
      const required = PAGE_ACCESS[key] || [];
      if (required.length === 0) return true;
      return isSignedIn && required.some((permission) => auth.permissions.includes(permission));
    },
    [auth.permissions, isSignedIn]
  );

  const apiUrl = useCallback(
    (path) => (apiBase ? `${apiBase}${path}` : path),
    [apiBase]
  );

  const api = useCallback(async (path, options = {}) => {
    const headers = { Accept: "application/json", ...(options.headers || {}) };
    if (options.body && !headers["Content-Type"]) headers["Content-Type"] = "application/json";
    if (authTokenRef.current) headers.Authorization = `Bearer ${authTokenRef.current}`;
    const response = await fetch(apiUrl(path), { ...options, headers });
    const text = await response.text();
    let data = {};
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        throw new Error(`Unexpected non-JSON response (${response.status})`);
      }
    }
    if (!response.ok) {
      const error = new Error(data.error || `Request failed (${response.status})`);
      error.status = response.status;
      throw error;
    }
    return data;
  }, [apiUrl]);

  const notify = useCallback((message, tone = "success", options = {}) => {
    const id = createId();
    const duration = options.duration || TOAST_DEFAULT_DURATION;
    setToasts((current) => enqueueToast(current, {
      id,
      message,
      tone,
      title: options.title,
      action: options.action,
      duration,
      shake: options.shake ?? tone === "error"
    }));
    window.setTimeout(() => {
      setToasts((current) => dismissToast(current, id));
    }, duration);
  }, []);

  const dismissToastById = useCallback((id) => {
    setToasts((current) => dismissToast(current, id));
  }, []);

  // Remember the exact ticket the person just created/opened so the tracker and
  // Rescue Pass always show THEIR request first — never a random demo ticket.
  const recordTicketId = useCallback((rawId) => {
    const id = String(rawId || "").trim();
    if (!id) return;
    setLastTicketId(id);
    setRecentTicketIds((current) => {
      const next = [id, ...current.filter((item) => item !== id)].slice(0, 8);
      try { localStorage.setItem(RECENT_TICKETS_KEY, JSON.stringify(next)); } catch {}
      return next;
    });
  }, []);

  // Runs an async action while marking its button as busy (guards double-clicks).
  const runBusy = useCallback(async (key, task) => {
    setBusy((current) => ({ ...current, [key]: true }));
    try {
      return await task();
    } finally {
      setBusy((current) => {
        const next = { ...current };
        delete next[key];
        return next;
      });
    }
  }, []);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      // Privacy: only dispatch staff read the full queue. Everyone else fetches
      // ONLY their own tickets, scoped by the email they submitted with.
      const isStaff = canViewPage("command");
      const mineEmail = myEmailRef.current;
      const requestsUrl = isStaff
        ? "/api/requests"
        : (mineEmail ? `/api/requests?email=${encodeURIComponent(mineEmail)}` : null);
      // Teams/fleet and the audit trail are staff-only now; a 403 here must not
      // break the whole desk for residents and guests.
      const [requestData, resourceData, donationData, auditData] = await Promise.all([
        requestsUrl ? api(requestsUrl) : Promise.resolve({ items: [] }),
        api("/api/resources").catch(() => ({ items: [] })),
        api("/api/donations").catch(() => ({ items: [] })),
        api("/api/audit").catch(() => ({ items: [] }))
      ]);
      const serverRequests = (requestData.items || []).map((request) => ({
        ...request,
        status: request.status || "PENDING",
        priorityScore: Number(request.priorityScore || 0)
      }));
      const serverIds = new Set(serverRequests.map((request) => request.id));
      const localRequests = outboxRef.current
        .filter((request) => !serverIds.has(request.id))
        .map((request) => {
          const triage = scoreTriage(request);
          return {
            ...request,
            status: "QUEUED_OFFLINE",
            createdAt: request.queuedAt,
            assignedResourceId: null,
            priorityScore: triage.score,
            scoreBreakdown: triage.scoreBreakdown
          };
        });
      const combinedRequests = [...serverRequests, ...localRequests];
      setRequests(combinedRequests);
      setResources(resourceData.items || []);
      setDonations(donationData.items || []);
      setAudit(auditData.items || []);
      setLastUpdated(Date.now());
      setLoadError("");
      return combinedRequests;
    } catch (error) {
      setLoadError(`Could not load the local response desk: ${error.message}`);
      throw error;
    } finally {
      setLoading(false);
    }
  }, [api, canViewPage]);

  // Manual "Refresh" used across Track Request, the resident desk and the
  // activity log. Shows a spinner on the button and re-fetches every feed.
  const refreshAll = useCallback(async () => {
    if (refreshing) return;
    setRefreshing(true);
    try {
      await loadAll();
    } catch {
      /* loadError already surfaced by loadAll */
    } finally {
      setRefreshing(false);
    }
  }, [loadAll, refreshing]);

  const refreshSurgeStatus = useCallback(async () => {
    if (!canRunSurge) return;
    try {
      setSurgeStatus(await api("/api/demo/surge/status"));
    } catch (error) {
      setSurgeMessage(`Could not load surge status: ${error.message}`);
    }
  }, [api, canRunSurge]);

  useEffect(() => {
    let active = true;
    let source = null;
    let pollTimer = null;

    async function bootstrap() {
      try {
        const [health] = await Promise.all([
          api("/api/health").catch(() => null),
          loadAll()
        ]);
        if (!active) return;
        if (health) {
          setLive(true);
        }
        if (health && health.sseSupported === false) {
          pollTimer = window.setInterval(() => {
            if (document.visibilityState === "visible") {
              loadAll().catch(() => {});
            }
          }, 12000);
        } else {
          source = new EventSource(apiUrl("/api/events"));
          source.addEventListener("update", () => {
            if (!active) return;
            setLive(true);
            loadAll().catch(() => {});
            refreshSurgeStatus();
          });
          source.onopen = () => {
            if (active) setLive(true);
          };
          source.onerror = () => {
            if (active) setLive(false);
          };
        }
      } catch {
        if (active) setLive(false);
      }
    }

    bootstrap();

    return () => {
      active = false;
      if (source) source.close();
      if (pollTimer) window.clearInterval(pollTimer);
    };
  }, [api, apiUrl, loadAll, refreshSurgeStatus]);

  useEffect(() => {
    if (!auth.token) return;
    let active = true;
    api("/api/me")
      .then((me) => {
        if (!active) return;
        setAuth((current) => ({
          ...current,
          username: me.username,
          role: me.role,
          permissions: me.permissions || [],
          displayName: me.displayName || me.username,
          greeting: me.greeting || "",
          urduGreeting: me.urduGreeting || "",
          subtitle: me.subtitle || "",
          urduSubtitle: me.urduSubtitle || ""
        }));
        // Restored session: land the user in their dedicated workspace.
        setPage(resolveLandingPage({ role: me.role, permissions: me.permissions }));
      })
      .catch(async () => {
        if (!active) return;
        // A transient 401 from a different Vercel instance must not kick the
        // user out; retry once before treating the token as invalid.
        try {
          const retry = await api("/api/me");
          if (!active) return;
          setAuth((current) => ({
            ...current,
            username: retry.username,
            role: retry.role,
            permissions: retry.permissions || [],
            displayName: retry.displayName || retry.username,
            greeting: retry.greeting || "",
            urduGreeting: retry.urduGreeting || "",
            subtitle: retry.subtitle || "",
            urduSubtitle: retry.urduSubtitle || ""
          }));
          setPage(resolveLandingPage({ role: retry.role, permissions: retry.permissions }));
        } catch {
          if (!active) return;
          localStorage.removeItem("rr_token");
          setAuth({ token: "", username: "", role: "", permissions: [] });
        }
      });
    return () => { active = false; };
  }, [api, auth.token]);

  useEffect(() => {
    if (!canRunSurge) return undefined;
    refreshSurgeStatus();
    const timer = window.setInterval(refreshSurgeStatus, 4000);
    return () => window.clearInterval(timer);
  }, [canRunSurge, refreshSurgeStatus]);

  useEffect(() => {
    document.body.classList.toggle("reduce-motion", systemReducedMotion);
  }, [systemReducedMotion]);

  useEffect(() => {
    outboxRef.current = outbox;
  }, [outbox]);

  useEffect(() => {
    try {
      if (lastTicketId) localStorage.setItem(LAST_TICKET_KEY, lastTicketId);
      else localStorage.removeItem(LAST_TICKET_KEY);
    } catch {}
  }, [lastTicketId]);

  useEffect(() => {
    myEmailRef.current = myEmail;
    try {
      if (myEmail) localStorage.setItem(MY_EMAIL_KEY, myEmail);
    } catch {}
  }, [myEmail]);

  useEffect(() => {
    try { localStorage.setItem("rr_lang", lang); } catch {}
    // Whole-project bilingual & RTL: set the document language and direction
    // once so every page, drawer, form, dialog and toast inherits them.
    document.documentElement.lang = lang === "ur" ? "ur" : "en";
    document.documentElement.dir = getUiText(lang).dir;
    document.title = lang === "ur"
      ? "راحت ریلے — سیلاب امداد، ہوٹل و مارٹ خوراک اور گھریلو مرمت"
      : "RahatRelay — Flood response & year-round home help";
  }, [lang]);

  useEffect(() => {
    const normalizeSec = (raw, fallback = "Sector A") => {
      const m = String(raw || "").toUpperCase().match(/(?:SECTOR\s*)?([ABCD])\b/);
      return m ? `Sector ${m[1]}` : fallback;
    };
    const targetReq = requests.find((r) => r.id === assignRequestId)
      || requests.find((r) => r.status === "PENDING" || r.status === "ASSIGNED");
    const targetRes = resources.find((r) => r.id === assignResourceId)
      || resources.find((r) => targetReq?.assignedResourceId && r.id === targetReq.assignedResourceId)
      || resources.find((r) => r.available && normalizeSec(r.area, "") !== normalizeSec(targetReq?.area, ""))
      || resources[0];
    const toSector = normalizeSec(targetReq?.area, "Sector D");
    const fromSector = normalizeSec(targetRes?.area, toSector === "Sector A" ? "Sector B" : "Sector A");
    const floodLevel = SEVERITY[severity]?.floodLevel ?? 0;

    let cancelled = false;
    api(`/api/routes/shortest?from=${encodeURIComponent(fromSector)}&to=${encodeURIComponent(toSector)}&floodLevel=${floodLevel}`)
      .then((plan) => {
        if (!cancelled) setRoutePlan(plan);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [api, assignRequestId, assignResourceId, requests, resources, severity]);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch {}
      }
    };
  }, []);

  useEffect(() => {
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  }, [page, reduceMotion]);

  useEffect(() => {
    const handleShortcut = (event) => {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "g") {
        event.preventDefault();
        if (canViewPage("command")) setPage("command");
      }
      if ((event.ctrlKey || event.metaKey) && key === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [canViewPage]);

  useEffect(() => {
    if (!canViewPage(page)) setPage("home");
  }, [page, canViewPage]);

  useEffect(() => {
    const fonts = [
      ["Plus Jakarta Sans", '16px "Plus Jakarta Sans"', "BESbswy"],
      ["Inter", '16px "Inter"', "BESbswy"],
      ["JetBrains Mono", '16px "JetBrains Mono"', "0123456789"],
      ["Noto Naskh Arabic", '16px "Noto Naskh Arabic"', "اردو"]
    ];
    fonts.forEach(async ([, query, sample]) => {
      try { await document.fonts.load(query, sample); } catch { /* fallback fonts remain available */ }
    });
  }, []);

  const previewTriage = useMemo(() => scoreTriage(requestForm), [requestForm]);
  const smsPreview = useMemo(() => {
    try {
      return { parsed: parseSmsPayload(smsText), error: "" };
    } catch (error) {
      return { parsed: null, error: error.message };
    }
  }, [smsText]);
  const pendingRequests = useMemo(
    () => requests.filter((request) => request.status === "PENDING"),
    [requests]
  );
  const availableResources = useMemo(
    () => resources.filter((resource) => resource.available),
    [resources]
  );
  const filteredRequests = useMemo(() => requests
    .filter((request) => statusFilter === "ALL" || request.status === statusFilter)
    .sort((left, right) =>
      Number(right.priorityScore || 0) - Number(left.priorityScore || 0) ||
      new Date(left.createdAt) - new Date(right.createdAt)
    ), [requests, statusFilter]);
  // The ticket the person actually cares about: their explicitly selected one,
  // then any of their recently-submitted tickets, then NOTHING. It must never
  // silently fall back to an unrelated ticket from the shared queue.
  const latestTicket = useMemo(() => {
    const findById = (id) => (id ? requests.find((request) => request.id === id) : undefined);
    const direct = findById(lastTicketId);
    if (direct) return direct;
    for (const id of recentTicketIds) {
      const match = findById(id);
      if (match) return match;
    }
    return null;
  }, [lastTicketId, recentTicketIds, requests]);

  // Only THIS device's own tickets, in submission order — the resident desk must
  // never present a stranger's request as "your waybills".
  const myRecentRequests = useMemo(() => {
    const own = [];
    const seen = new Set();
    recentTicketIds.forEach((id) => {
      const match = requests.find((request) => request.id === id);
      if (match && !seen.has(match.id)) { own.push(match); seen.add(match.id); }
    });
    return own;
  }, [recentTicketIds, requests]);

  // QUEUED_OFFLINE rows mirror the outbox; count them once via outbox.length.
  const pendingCount = requests.filter((request) => request.status === "PENDING").length;
  const assignedCount = requests.filter((request) => request.status === "ASSIGNED").length;
  const completedCount = requests.filter((request) => request.status === "COMPLETED").length;
  const freeResourceCount = resources.filter((resource) => resource.available).length;
  const criticalCount = requests.filter((request) => Number(request.priorityScore || 0) >= 80 && request.status !== "COMPLETED").length;
  const foodBoxCount = donations.reduce((total, donation) => total + Number(donation.remainingBoxes || 0), 0);
  const totalFoodBoxes = donations.reduce(
    (total, donation) => total + Number(donation.totalBoxes || donation.remainingBoxes || 0),
    0
  );

  async function saveBackendConnection(event) {
    event.preventDefault();
    const trimmed = backendInput.trim().replace(/\/+$/, "");
    if (trimmed && !/^https?:\/\/[^/\s]+/i.test(trimmed)) {
      setConnectionNotice({ tone: "error", text: "Enter a valid http:// or https:// server address, or leave it empty." });
      return;
    }
    try {
      if (trimmed) {
        localStorage.setItem(API_BASE_KEY, trimmed);
      } else {
        localStorage.removeItem(API_BASE_KEY);
      }
      localStorage.removeItem("rr_token");
      setAuth({ token: "", username: "", role: "", permissions: [] });
      setApiBase(trimmed);
      setConnectionNotice({
        tone: "success",
        text: trimmed ? `Connected to ${trimmed}.` : t.common.resetDefaultApi
      });
      notify(t.common.backendUpdated);
    } catch (err) {
      setConnectionNotice({ tone: "error", text: err.message });
    }
  }

  const pageHistoryRef = useRef([]);
  function navigate(nextPage) {
    if (!PAGE_KEYS.includes(nextPage)) return;
    if (!canViewPage(nextPage)) return;
    setPage((current) => {
      if (current && current !== nextPage) {
        pageHistoryRef.current = [...pageHistoryRef.current, current].slice(-12);
      }
      return nextPage;
    });
  }

  function goBack() {
    const history = [...pageHistoryRef.current];
    while (history.length) {
      const prev = history.pop();
      if (prev && prev !== page && canViewPage(prev)) {
        pageHistoryRef.current = history;
        setPage(prev);
        return;
      }
    }
    pageHistoryRef.current = [];
    setPage(resolveLandingPage(auth));
  }

  function goTo(nextPage) {
    return () => navigate(nextPage);
  }

  // Resolve the permission-checked landing page for a role so a coordinator
  // lands on the Command Center and a resident on their Care Hub, never on a
  // page they are not allowed to open.
  function resolveLandingPage(authLike) {
    const landing = landingPageForRole(authLike?.role);
    const required = PAGE_ACCESS[landing] || [];
    const allowed = required.length === 0 || required.some((permission) => (authLike?.permissions || []).includes(permission));
    return allowed ? landing : "home";
  }

  const paletteItems = useMemo(
    () => buildPaletteItems({
      pageGroups: navGroups,
      canViewPage,
      requests,
      permissions: auth.permissions,
      labels: t.palette
    }),
    [canViewPage, navGroups, requests, auth.permissions, t.palette]
  );

  function handlePaletteSelect(item) {
    setCommandOpen(false);
    const target = item?.target;
    if (!target) return;
    if (target.type === "page") {
      navigate(target.page);
    } else if (target.type === "ticket") {
      recordTicketId(target.id);
      navigate("tracker");
    } else if (target.type === "action") {
      if (target.action === "rahat-ai") setDrawer("ai");
      else if (target.action === "copilot" && canAssign) setDrawer("copilot");
      else if (target.action === "verify-ledger" && canVerify) { navigate("logbook"); verifyLedger(); }
      else if (target.action === "crisis-surge" && canRunSurge) { navigate("command"); runSurge(); }
    }
  }

  function handleWorkspaceAction(action) {
    if (!action) return;
    if (action.kind === "page") {
      navigate(action.target);
    } else if (action.kind === "drawer") {
      setDrawer(action.target);
    } else if (action.kind === "action") {
      if (action.target === "verify" && canVerify) { navigate("logbook"); verifyLedger(); }
      else if (action.target === "surge" && canRunSurge) { navigate("command"); runSurge(); }
    }
  }

  function handleToastAction(toast) {
    const action = toast?.action;
    if (!action) {
      dismissToastById(toast.id);
      return;
    }
    // Selecting the exact ticket makes the destination page focus/highlight it.
    if (action.ticketId) {
      recordTicketId(action.ticketId);
      if (action.page === "command") setAssignRequestId(action.ticketId);
    }
    if (action.page && canViewPage(action.page)) navigate(action.page);
    dismissToastById(toast.id);
  }

  function persistOutbox(nextOutbox) {
    outboxRef.current = nextOutbox;
    setOutbox(nextOutbox);
    try {
      localStorage.setItem(OUTBOX_KEY, JSON.stringify(nextOutbox));
    } catch (error) {
      notify(`Could not persist the offline outbox in this browser: ${error.message}`, "error");
    }
  }

  function queueLocalTicket(payload) {
    const queuedAt = new Date().toISOString();
    if (payload.email) setMyEmail(String(payload.email).trim().toLowerCase());
    const alreadyQueued = outboxRef.current.some((item) => item.id === payload.id);
    if (!alreadyQueued) {
      persistOutbox([...outboxRef.current, { ...payload, queuedAt }]);
    }
    const localScore = scoreTriage(payload);
    setRequests((current) => current.some((request) => request.id === payload.id)
      ? current
      : [{
          ...payload,
          status: "QUEUED_OFFLINE",
          createdAt: queuedAt,
          assignedResourceId: null,
          priorityScore: localScore.score,
          scoreBreakdown: localScore.scoreBreakdown
        }, ...current]);
    recordTicketId(payload.id);
  }

  async function submitRequest(event) {
    event.preventDefault();
    const email = String(requestForm.email || "").trim().toLowerCase();
    const payload = {
      id: createId(),
      ...requestForm,
      email,
      location: requestForm.location.trim(),
      householdSize: Number(requestForm.householdSize),
      notes: requestForm.notes.trim()
    };
    if (payload.location.length < 3) {
      setRequestNotice({ tone: "error", text: "Please enter a clear location (at least 3 characters)." });
      return;
    }
    if (payload.householdSize < 1 || payload.householdSize > 30) {
      setRequestNotice({ tone: "error", text: "Household size must be between 1 and 30." });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setRequestNotice({ tone: "error", text: citizenDict.emailInvalid });
      return;
    }
    setMyEmail(email);

    if (!online) {
      queueLocalTicket(payload);
      setRequestNotice({ tone: "warning", text: `Saved locally as ticket ${payload.id}. Reconnect and sync it from Dispatch.` });
      notify("Request saved to the local outbox.", "warning");
      navigate("tracker");
      return;
    }

    try {
      const result = await api("/api/requests", {
        method: "POST",
        body: JSON.stringify(payload)
      });
      recordTicketId(result.request.id);
      setRequestNotice({ tone: "success", text: `Your request #${shortId(result.request.id)} has been sent to the RahatRelay Command Desk (Coordinator/Admin). Track it anytime using your email (${email}) and Ticket ID.` });
      setRequestForm(INITIAL_REQUEST);
      notify("Request sent to the RahatRelay Command Desk.");
      await loadAll();
      navigate("tracker");
    } catch (error) {
      if (isRetryableError(error)) {
        queueLocalTicket(payload);
        setRequestNotice({ tone: "warning", text: `The server could not accept this ticket (${error.message}). It is saved locally as ${payload.id}.` });
        notify("Server unavailable. Ticket saved in the local outbox.", "warning");
        navigate("tracker");
      } else {
        setRequestNotice({ tone: "error", text: error.message });
        notify(error.message, "error");
      }
    }
  }

  async function submitSms() {
    let parsed;
    try {
      parsed = parseSmsPayload(smsText);
    } catch (error) {
      setSmsNotice({ tone: "error", text: error.message });
      return;
    }
    const payload = { id: createId(), ...parsed, source: "SMS_BRIDGE", smsPayload: smsText.trim() };
    if (!online) {
      queueLocalTicket(payload);
      setSmsNotice({ tone: "warning", text: "SMS request saved locally. Sync it when the connection returns." });
      navigate("tracker");
      return;
    }
    try {
      const response = await api("/api/sms-bridge", {
        method: "POST",
        body: JSON.stringify({ id: payload.id, message: payload.smsPayload })
      });
      recordTicketId(response.request.id);
      setSmsNotice({ tone: "success", text: `Request created: ${response.request.id}.` });
      notify("Field SMS request created.");
      await loadAll();
      navigate("tracker");
    } catch (error) {
      if (isRetryableError(error)) {
        queueLocalTicket(payload);
        setSmsNotice({ tone: "warning", text: `Could not reach the server (${error.message}); the request is queued locally.` });
        navigate("tracker");
      } else {
        setSmsNotice({ tone: "error", text: error.message });
      }
    }
  }

  async function syncOutbox() {
    if (!outbox.length) {
      notify("The offline outbox is empty.", "warning");
      return;
    }
    if (!online) {
      notify("Reconnect before syncing the outbox.", "warning");
      return;
    }
    let synced = 0;
    let firstSyncedId = "";
    const remaining = [];
    for (const item of outbox) {
      try {
        if (item.source === "SMS_BRIDGE" && item.smsPayload) {
          await api("/api/sms-bridge", {
            method: "POST",
            body: JSON.stringify({ id: item.id, message: item.smsPayload })
          });
        } else {
          await api("/api/requests", { method: "POST", body: JSON.stringify(item) });
        }
        synced += 1;
        if (!firstSyncedId) firstSyncedId = item.id;
      } catch (error) {
        if (error.status === 409 || /duplicate request id/i.test(error.message)) { synced += 1; if (!firstSyncedId) firstSyncedId = item.id; }
        else if (!isRetryableError(error)) { /* drop invalid 4xx item */ }
        else remaining.push(item);
      }
    }
    if (firstSyncedId) recordTicketId(firstSyncedId);
    persistOutbox(remaining);
    notify(`${synced} request(s) synced; ${remaining.length} still waiting.`, remaining.length ? "warning" : "success");
    await loadAll();
  }

  function greetAloud(g) {
    if (!g || !speakText) return;
    const text = lang === "ur"
      ? `${g.urduGreeting || g.greeting || ""} ${g.urduSubtitle || g.subtitle || ""}`.trim()
      : `${g.greeting || ""} ${g.subtitle || ""}`.trim();
    if (text) speakText(text, lang === "ur" ? "ur" : "auto", { reducedMotion: reduceMotion || prefersReducedMotion() });
  }

  function applyAuthSession(result) {
    const nextAuth = {
      token: result.token,
      username: result.username,
      role: result.role,
      permissions: result.permissions || [],
      displayName: result.displayName || result.fullName || result.username,
      greeting: result.greeting || "",
      urduGreeting: result.urduGreeting || "",
      subtitle: result.subtitle || "",
      urduSubtitle: result.urduSubtitle || ""
    };
    setAuth(nextAuth);
    setWelcome(nextAuth);
    localStorage.setItem("rr_token", nextAuth.token);
    greetAloud(nextAuth);
    // Auto-route straight into the role's dedicated workspace landing page.
    setPage(resolveLandingPage(nextAuth));
    return nextAuth;
  }

  function validateReg() {
    const errors = {};
    if (regForm.fullName.trim().length < 2) errors.fullName = "Enter your full name (at least 2 characters).";
    if (!/^[A-Za-z0-9._-]{3,32}$/.test(regForm.username.trim())) errors.username = "Use 3–32 letters, digits, dots, underscores or hyphens.";
    if (regForm.phone.trim() && !/^\+?[0-9]{7,15}$/.test(regForm.phone.trim().replace(/[\s()-]/g, ""))) errors.phone = "Use 7–15 digits, optional leading +.";
    if (regForm.password.length < 8) errors.password = "Password must be at least 8 characters.";
    if (regForm.password !== regForm.confirm) errors.confirm = "Passwords do not match.";
    return errors;
  }

  async function submitRegister(event) {
    event.preventDefault();
    const errors = validateReg();
    setRegErrors(errors);
    if (Object.keys(errors).length) {
      setRegNotice({ tone: "error", text: "Please correct the highlighted fields." });
      return;
    }
    setRegNotice({ tone: "neutral", text: "Creating your account…" });
    try {
      const result = await api("/api/register", {
        method: "POST",
        body: JSON.stringify({
          fullName: regForm.fullName.trim(),
          username: regForm.username.trim(),
          phone: regForm.phone.trim(),
          password: regForm.password,
          role: regForm.role
        })
      });
      applyAuthSession(result);
      setRegNotice({ tone: "success", text: `${result.greeting || "Welcome!"} Your account is ready.` });
      setRegForm({ fullName: "", username: "", phone: "", password: "", confirm: "", role: "RESIDENT" });
      setAuthTab("signin");
      notify(result.greeting || `Welcome, ${result.username}.`);
      await loadAll();
    } catch (error) {
      setRegNotice({ tone: "error", text: error.message || "Could not create account." });
      notify(`Registration failed: ${error.message}`, "error");
    }
  }

  async function submitLogin(event) {
    event.preventDefault();
    setLoginNotice({ tone: "neutral", text: "Signing in…" });
    try {
      const result = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({
          username: loginForm.username.trim(),
          password: loginForm.password
        })
      });
      applyAuthSession(result);
      setLoginForm((current) => ({ ...current, password: "" }));
      setLoginNotice({ tone: "success", text: `${result.greeting || `Signed in as ${result.username}`} (${result.role}).` });
      notify(result.greeting || `Welcome, ${result.username}.`);
      await loadAll();
    } catch (error) {
      setLoginNotice({ tone: "error", text: error.message || "Sign-in failed." });
      notify(`Sign-in failed: ${error.message}`, "error");
    }
  }

  async function logout() {
    let message = "Signed out.";
    try {
      if (auth.token) await api("/api/logout", { method: "POST", body: "{}" });
    } catch (error) {
      message = `Local sign-out complete; server session could not be revoked: ${error.message}`;
    }
    localStorage.removeItem("rr_token");
    setAuth({ token: "", username: "", role: "", permissions: [], displayName: "", greeting: "" });
    setWelcome(null);
    setLoginNotice({ tone: "success", text: message });
    notify(message, message === "Signed out." ? "success" : "warning");
    await loadAll().catch(() => {});
  }

  async function assignSelected(requestId = assignRequestId, resourceId = assignResourceId) {
    if (!canAssign) {
      navigate("account");
      notify("Sign in as an authorized coordinator to assign resources.", "warning");
      return false;
    }
    if (!requestId || !resourceId) {
      setAssignMessage({ tone: "error", text: "Select a pending request and an available resource." });
      return false;
    }
    setAssignMessage({ tone: "neutral", text: "Assigning team…" });
    try {
      await api("/api/assign", {
        method: "POST",
        body: JSON.stringify({
          requestId,
          resourceId
        })
      });
      setAssignMessage({ tone: "success", text: `Assigned ${shortId(requestId)} to ${resourceId}.` });
      setRecommendationMessage("");
      setAssignRequestId("");
      setAssignResourceId("");
      notify("Team assignment recorded.");
      await loadAll();
      return true;
    } catch (error) {
      setAssignMessage({ tone: "error", text: error.message });
      notify(`Assignment failed: ${error.message}`, "error");
      await loadAll();
      return false;
    }
  }

  async function recommendAndAssign() {
    if (!canAssign) {
      navigate("account");
      notify("Sign in as a coordinator to use team recommendations.", "warning");
      return;
    }
    if (!assignRequestId) {
      setRecommendationMessage("Select a pending request first.");
      return;
    }
    setRecommendationMessage("Finding the best available team…");
    try {
      const result = await api(`/api/requests/${encodeURIComponent(assignRequestId)}/recommend-resource`);
      if (!result.recommendation) {
        setRecommendationMessage("No available resource can be recommended right now.");
        return;
      }
      const recommendation = result.recommendation;
      setAssignResourceId(recommendation.id);
      setRecommendationMessage(`${recommendation.name} — ${recommendation.reason}`);
      await assignSelected(assignRequestId, recommendation.id);
    } catch (error) {
      setRecommendationMessage(`Recommendation unavailable: ${error.message}`);
    }
  }

  async function completeRequest(requestId) {
    if (!canAssign) {
      navigate("account");
      notify("Sign in as a coordinator to complete requests.", "warning");
      return;
    }
    try {
      await api(`/api/requests/${encodeURIComponent(requestId)}/complete`, {
        method: "POST",
        body: "{}"
      });
      notify(`Marked ${shortId(requestId)} completed and released its team.`);
      await loadAll();
    } catch (error) {
      notify(`Could not complete request: ${error.message}`, "error");
      await loadAll();
    }
  }

  /** One-tap demo sign-in used by the food hub and account page quick buttons. */
  async function quickLogin(username, password) {
    setFoodNotice({ tone: "neutral", text: t.common.loading });
    try {
      const result = await api("/api/login", {
        method: "POST",
        body: JSON.stringify({ username, password })
      });
      applyAuthSession(result);
      setLoginForm({ username, password: "" });
      setFoodNotice({ tone: "success", text: result.greeting || t.common.signedInAs.replace("{name}", result.username) });
      notify(result.greeting || t.common.signedInAs.replace("{name}", result.username));
      await loadAll();
    } catch (error) {
      setFoodNotice({ tone: "error", text: error.message || t.common.signInFailed });
      notify(`${t.common.signInFailed}: ${error.message}`, "error");
    }
  }

  /** Hotels / marts / volunteers post a fresh food or supply batch. */
  async function postFood(event) {
    event.preventDefault();
    if (!isSignedIn) {
      setFoodNotice({ tone: "warning", text: t.relief.signInPromptDesc });
      return;
    }
    const boxes = Number(foodForm.boxes);
    if (!(boxes > 0)) {
      setFoodNotice({ tone: "error", text: t.relief.boxesLabel });
      return;
    }
    const donorName = foodForm.donorName.trim() || auth.displayName || auth.username;
    try {
      await api("/api/donations", {
        method: "POST",
        body: JSON.stringify({
          donorName,
          partnerType: en.relief.partnerTypes[foodForm.partner],
          category: en.relief.categoryPresets[foodForm.category],
          boxes,
          expiresInMinutes: Number(foodForm.hours) * 60,
          targetArea: foodForm.targetArea === "ALL" ? "" : foodForm.targetArea
        })
      });
      setFoodNotice({ tone: "success", text: t.relief.foodPostedMsg });
      notify(t.relief.foodPostedMsg);
      setFoodForm((current) => ({ ...current, donorName: "", boxes: 30, hours: 6 }));
      await loadAll();
    } catch (error) {
      setFoodNotice({ tone: "error", text: error.message });
      notify(`${t.relief.postFoodBtn}: ${error.message}`, "error");
    }
  }

  /** Sends (dispatches) food boxes from a batch to an affected flood sector. */
  async function dispatchFood(donationId, boxes) {
    if (!canClaim) {
      navigate("account");
      notify(t.relief.signInPromptTitle, "warning");
      return;
    }
    const areaLabel = dispatchArea === "ALL" ? t.relief.allSectorsLabel : dispatchArea;
    try {
      await api("/api/claim-food", {
        method: "POST",
        body: JSON.stringify({
          donationId,
          boxes,
          targetArea: dispatchArea === "ALL" ? "" : dispatchArea,
          recipientNote: dispatchNote.trim()
        })
      });
      notify(t.relief.foodSentMsg.replace("{boxes}", boxes).replace("{id}", shortId(donationId)).replace("{area}", areaLabel));
      await loadAll();
    } catch (error) {
      notify(`${t.common.dispatchFailed}: ${error.message}`, "error");
      await loadAll();
    }
  }

  async function verifyLedger() {
    if (!canVerify) {
      navigate("account");
      notify(t.common.signInLedger, "warning");
      return;
    }
    setLedgerSweep(null);
    setAuditCheck({ state: "checking", message: t.common.checkingChain });
    try {
      const result = await api("/api/audit/verify");
      setAuditCheck({
        state: result.valid ? "valid" : "invalid",
        message: `${result.message} (${result.totalRecords} records${result.brokenAtId ? `; broken at ${result.brokenAtId}` : ""})`
      });
      // The real /api/audit/verify response drives the sweep + seal state — never faked.
      setLedgerSweep({
        state: result.valid ? "valid" : "invalid",
        brokenAtId: result.brokenAtId || null,
        startedAt: Date.now()
      });
    } catch (error) {
      setAuditCheck({ state: "invalid", message: `Could not verify ledger: ${error.message}` });
      setLedgerSweep({ state: "invalid", brokenAtId: null, startedAt: Date.now() });
    }
  }

  async function runSurge() {
    if (!canRunSurge) {
      navigate("account");
      notify("Sign in as an authorized coordinator to run a crisis surge drill.", "warning");
      return;
    }
    setSurgeMessage("Starting the crisis surge…");
    try {
      setSurgeStatus(await api("/api/demo/surge", {
        method: "POST",
        body: "{}"
      }));
      setSurgeMessage("");
      await loadAll();
    } catch (error) {
      setSurgeMessage(`Crisis surge could not start: ${error.message}`);
      notify(`Crisis surge failed: ${error.message}`, "error");
    }
  }

  async function loadSampleScenario() {
    const samples = [
      {
        location: "Canal View Street 9",
        area: "Sector A",
        householdSize: 7,
        need: "MEDICAL",
        medical: true,
        children: true,
        elderly: true,
        notes: "Pregnant woman and children on roof"
      },
      {
        location: "School Road Shelter Point",
        area: "Sector D",
        householdSize: 4,
        need: "RESCUE",
        medical: false,
        children: true,
        elderly: false,
        notes: "Water entering house"
      }
    ];
    let added = 0;
    const failures = [];
    for (const sample of samples) {
      const payload = { id: createId(), ...sample };
      try {
        if (!online) queueLocalTicket(payload);
        else await api("/api/requests", { method: "POST", body: JSON.stringify(payload) });
        added += 1;
      } catch (error) {
        failures.push(error.message);
      }
    }
    await loadAll();
    notify(
      failures.length
        ? `Added ${added} of ${samples.length} sample requests. ${failures[0]}`
        : `${added} sample requests added without replacing existing records.`,
      failures.length ? "warning" : "success"
    );
    navigate("command");
  }

  function exportCsv() {
    const rows = [[
      "id", "location", "area", "householdSize", "need", "medical", "children",
      "elderly", "status", "priorityScore", "createdAt", "assignedResourceId"
    ]];
    for (const request of requests) {
      rows.push([
        request.id, request.location, request.area, request.householdSize,
        request.need, request.medical, request.children, request.elderly,
        request.status, request.priorityScore, request.createdAt,
        request.assignedResourceId || ""
      ]);
    }
    const csv = rows.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "rahatrelay-requests.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    notify("Request list exported as CSV.");
  }

  const openSitrep = useCallback(async () => {
    if (!canAssign && !canVerify) {
      navigate("account");
      notify("Sign in as coordinator or admin to generate a SITREP.", "warning");
      return;
    }
    let auditVerify = { valid: null, totalRecords: audit.length, message: "Not verified" };
    try { auditVerify = await api("/api/audit/verify"); } catch (e) { auditVerify.message = e.message; }
    let surge = { slaAlerts: 0, message: "None active" };
    if (canRunSurge) {
      try { surge = await api("/api/demo/surge/status"); } catch {}
    }
    setPrintModal({
      type: "sitrep",
      title: "RahatRelay Situation Report (SITREP)",
      auditVerify,
      surge,
      generatedAt: new Date().toISOString()
    });
  }, [api, audit.length, canAssign, canRunSurge, canVerify]);

  const openRescuePass = useCallback((ticket) => {
    if (!ticket) {
      notify("Select or submit a ticket first.", "warning");
      return;
    }
    const payload = buildRescuePassPayload(ticket);
    const qrSvg = renderQrSvgMarkup(payload, 196);
    setPrintModal({
      type: "pass",
      title: "Printable Rescue Waybill (QR Pass)",
      ticket,
      payload,
      qrSvg
    });
  }, []);

  // Let anyone paste/type a ticket ID and jump straight to it. Matches full IDs
  // and the short 8-char codes shown around the UI.
  function submitTicketSearch(event) {
    if (event) event.preventDefault();
    const query = ticketSearch.trim();
    if (!query) {
      setTicketSearchNotice({ tone: "warning", text: citizenDict.ticketSearchEmpty });
      return;
    }
    const lower = query.toLowerCase();
    const found = requests.find((request) => request.id === query)
      || requests.find((request) => shortId(request.id).toLowerCase() === lower)
      || requests.find((request) => request.id.toLowerCase().startsWith(lower));
    if (!found) {
      setTicketSearchNotice({ tone: "warning", text: citizenDict.ticketSearchMissing.replace("{id}", query) });
      return;
    }
    recordTicketId(found.id);
    setTicketSearch("");
    setTicketSearchNotice({ tone: "success", text: citizenDict.ticketSearchFound.replace("{id}", shortId(found.id)) });
  }

  const stopSpeechCapture = useCallback(() => {
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch {}
      recognitionRef.current = null;
    }
    setVoiceMode(null);
  }, []);

  const startSpeechCapture = useCallback((mode) => {
    if (voiceMode === mode) {
      stopSpeechCapture();
      return;
    }
    stopSpeechCapture();
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      if (mode === "intake") {
        setVoiceTranscriptNote("Browser SpeechRecognition is unavailable here (try Chrome/Edge). You can still type or use GPS location.");
      }
      notify("Speech recognition is not supported by this browser.", "warning");
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "en-US";
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    recognitionRef.current = rec;
    setVoiceMode(mode);
    if (mode === "intake") {
      setVoiceTranscriptNote('Listening… say e.g. "6 people trapped in Sector B, children and urgent medicine"');
    }

    let finalTranscript = "";
    rec.onresult = (event) => {
      let interim = "";
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const chunk = event.results[i][0].transcript;
        if (event.results[i].isFinal) finalTranscript += ` ${chunk}`;
        else interim += ` ${chunk}`;
      }
      const heard = `${finalTranscript} ${interim}`.trim();
      if (mode === "intake" && heard) setVoiceTranscriptNote(`Heard: "${heard}"`);
      if (finalTranscript.trim()) {
        const clean = finalTranscript.trim();
        if (mode === "intake") {
          const parsed = parseVoiceTranscript(clean);
          setRequestForm((prev) => ({
            ...prev,
            area: parsed.area || prev.area,
            householdSize: parsed.householdSize || prev.householdSize,
            need: parsed.need || prev.need,
            medical: parsed.medical,
            children: parsed.children,
            elderly: parsed.elderly,
            location: !prev.location.trim() && parsed.locationHint ? parsed.locationHint : prev.location,
            notes: parsed.notes
          }));
          setVoiceTranscriptNote(`Voice filled: "${parsed.notes}" — review fields and click Send request.`);
          notify("Voice request parsed into form — review before sending.");
        } else {
          const cmd = matchVoiceCommand(clean);
          if (cmd.type === "NAVIGATE") {
            navigate(cmd.page);
            notify(`Voice command: ${cmd.label}`);
          } else if (cmd.type === "SET_FLOOD") {
            setSeverity(cmd.severity);
            notify(`Voice command: ${cmd.label}`);
          } else if (cmd.type === "RUN_SURGE") {
            if (!canRunSurge) {
              navigate("account");
              notify("Voice blocked by RBAC: sign in as coordinator/admin to run surge.", "warning");
            } else {
              navigate("command");
              runSurge();
            }
          } else if (cmd.type === "VERIFY_LEDGER") {
            navigate("logbook");
            if (!canVerify) notify("Opened Logbook. Sign in with audit.verify permission to verify.", "warning");
            else verifyLedger();
          } else if (cmd.type === "GENERATE_SITREP") {
            openSitrep();
          } else {
            notify(`Voice command not recognized: "${cmd.raw}"`, "warning");
          }
        }
      }
    };
    rec.onerror = () => stopSpeechCapture();
    rec.onend = () => stopSpeechCapture();
    try {
      rec.start();
    } catch (error) {
      stopSpeechCapture();
      notify(`Could not start microphone: ${error.message}`, "warning");
    }
  }, [canRunSurge, canVerify, openSitrep, stopSpeechCapture, voiceMode]);

  const currentSeverity = SEVERITY[severity] || SEVERITY.CALM;
  const currentTicket = latestTicket;
  const steps = ["PENDING", "ASSIGNED", "ENROUTE", "COMPLETED"];
  const isTerminalClosed = currentTicket?.status === "EXPIRED" || currentTicket?.status === "REJECTED";
  const currentStep = isTerminalClosed
    ? -1
    : currentTicket?.status === "QUEUED_OFFLINE"
      ? 0
      : Math.max(0, steps.indexOf(currentTicket?.status || "PENDING"));
  const pageAnimation = motionReduced
    ? { initial: false, animate: { opacity: 1 }, exit: { opacity: 1 }, transition: { duration: 0 } }
    : { initial: { opacity: 0, y: 8 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.2, ease: [0.22, 1, 0.36, 1] } };

  return (
    <MotionConfig reducedMotion={motionReduced ? "always" : "user"}>
    <div className="app-shell" data-severity={severity}>
      <ScrollProgressRibbon reduceMotion={motionReduced} />
      <div className="severity-glow" aria-hidden="true" />
      <a className="skip-link" href="#main-content">{t.common.skipLink}</a>
      <aside className="sidebar">
        <button className="brand-lockup" type="button" onClick={goTo("home")} aria-label={`RahatRelay ${t.nav.pages.home}`}>
          <span className="brand-mark">RR<span>.</span></span>
          <span className="brand-word">Rahat<span>Relay</span><small>{t.brandFootnote}</small></span>
        </button>

        <div className="tide-card">
          <div className="tide-card-head"><span>{t.nav.floodLevel}</span><span className="tide-pulse" /></div>
          <div className="tide-meter" role="meter" aria-label={t.nav.floodLevel} aria-valuemin="0" aria-valuemax="100" aria-valuenow={currentSeverity.value}>
            <motion.div
              className="tide-fill"
              animate={{ height: `${currentSeverity.value}%` }}
              transition={{ duration: reduceMotion ? 0 : 0.8 }}
            />
          </div>
          <div className="tide-readout"><strong>{currentSeverity.value}%</strong><span>{severityLabel(severity)}</span></div>
        </div>

        <nav className="primary-nav" aria-label="Main navigation">
          {navGroups.map((group) => {
            const visiblePages = group.pages.filter(([key]) => canViewPage(key));
            if (visiblePages.length === 0) return null;
            return (
              <div className="nav-group" key={group.label}>
                <p>{group.label}</p>
                {visiblePages.map(([key, label]) => (
                  <motion.button
                    type="button"
                    key={key}
                    data-page={key}
                    className={`nav-link ${page === key ? "active" : ""}`}
                    onClick={goTo(key)}
                    aria-label={label}
                    title={label}
                    aria-current={page === key ? "page" : undefined}
                    whileHover={reduceMotion ? undefined : { x: 3 }}
                    whileTap={reduceMotion ? undefined : { scale: 0.97 }}
                    transition={{ duration: 0.16 }}
                  >
                    {page === key && <motion.span className="nav-active-glow" layoutId="activeNavPill" />}
                    <span>{label}</span>
                    {key === "command" && pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}
                  </motion.button>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className={`sidebar-connection ${live ? "connected" : ""}`} title={live ? t.common.connected : t.common.offline}>
            <span className="connection-dot" />
            <span>{live ? t.common.connected : t.common.loading}</span>
          </div>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div>
            <p className="topbar-kicker">{t.topbar.kicker}</p>
            <strong>{page === "hub" ? wsText.hubLabel : (t.nav.pages[page] || wsText.title)}</strong>
          </div>
          <div className="topbar-actions">
            <button type="button" className="loc-pill-btn rr-ai-launch" onClick={() => setDrawer("ai")} title={t.nav.askAi}>✦ {t.nav.askAi}</button>
            {canViewPage("command") && (
              <>
                <button type="button" className="loc-pill-btn rr-copilot-launch" onClick={() => setDrawer("copilot")} title={t.nav.copilot}>▤ {t.nav.copilot}</button>
                <button
                  type="button"
                  className={`loc-pill-btn ${voiceMode === "command" ? "voice-listening" : ""}`}
                  aria-pressed={voiceMode === "command"}
                  onClick={() => startSpeechCapture("command")}
                  title={t.nav.voiceCmd}
                >
                  <span aria-hidden="true">{voiceMode === "command" ? "◉" : "🎙"}</span>
                  {voiceMode === "command" ? t.nav.listening : t.nav.voiceCmd}
                </button>
                <label className="severity-control">
                  <span className="severity-icon" aria-hidden="true">≋</span>
                  <span className="sr-only">{t.nav.floodLevel}</span>
                  <select aria-label={t.nav.floodLevel} value={severity} onChange={(event) => setSeverity(event.target.value)}>
                    {Object.entries(SEVERITY).map(([key, value]) => (
                      <option value={key} key={key}>{severityLabel(key)}</option>
                    ))}
                  </select>
                </label>
              </>
            )}
            <button type="button" className="loc-pill-btn" onClick={() => setLang((v) => (v === "ur" ? "en" : "ur"))} aria-label="Toggle English or Urdu">
              {citizenDict.toggleLabel}
            </button>
            <span className={`network-status ${online ? "online" : "offline"}`}><i />{online ? t.nav.online : t.nav.offline}</span>
            <button type="button" className={`user-chip ${isSignedIn ? "signed-in" : ""}`} onClick={goTo("account")}>
              <span className="user-avatar">{isSignedIn ? (auth.displayName || auth.username).slice(0, 1).toUpperCase() : "G"}</span>
              {isSignedIn ? auth.displayName || auth.username : t.nav.signInChip}
            </button>
          </div>
        </header>

        <main id="main-content" className="main-content">
          {loadError && <div className="global-error" role="alert">{loadError} <Button tone="text" onClick={() => loadAll().catch(() => {})}>{t.common.retry}</Button></div>}
          <GreetingBanner
            auth={auth} lang={lang} api={api} notify={notify} loadAll={loadAll}
            onAuthUpdated={(g) => setAuth((current) => ({
              ...current, displayName: g.displayName || current.displayName,
              greeting: g.greeting || current.greeting, urduGreeting: g.urduGreeting || current.urduGreeting,
              subtitle: g.subtitle || current.subtitle, urduSubtitle: g.urduSubtitle || current.urduSubtitle
            }))}
            onNavigate={(dest) => dest === "ai" || dest === "copilot" ? setDrawer(dest) : goTo(dest)}
          />
          <WorkspaceHeader
            workspaceId={workspaceId}
            auth={auth}
            lang={lang}
            t={t}
            reduceMotion={motionReduced}
            onAction={handleWorkspaceAction}
          />
          <div className="page-back-row">
            <button type="button" className="page-back-btn" onClick={goBack} aria-label={t.common.back} title={t.common.back}>
              <span className="page-back-icon" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M15 18l-6-6 6-6" />
                  <path d="M9 12h10" />
                </svg>
              </span>
              <span className="page-back-label">{t.common.back}</span>
            </button>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={page} className="page-container" {...pageAnimation}>
              {page === "hub" && (
                <WorkspaceHub
                  workspaceId={workspaceId}
                  t={t}
                  lang={lang}
                  reduceMotion={motionReduced}
                  requests={requests}
                  resources={resources}
                  donations={donations}
                  latestTicket={currentTicket}
                  statusText={statusText}
                  sectorText={sectorText}
                  needText={needText}
                  onNavigate={navigate}
                  onOpenDrawer={setDrawer}
                />
              )}

              {page === "home" && (
                <div className="page-content home-page">
                  <div className="demo-notice">
                    <span className="notice-icon">!</span>
                    <p dir={citizenDict.dir}><strong>{t.home.eyebrow}.</strong> {t.home.disclaimer}</p>
                  </div>

                  <HeroStage
                    pendingCount={pendingCount}
                    assignedCount={assignedCount}
                    freeResourceCount={freeResourceCount}
                    foodBoxCount={foodBoxCount}
                    auditCount={audit.length}
                    isSignedIn={isSignedIn}
                    username={auth.username}
                    displayName={auth.displayName || auth.username}
                    lang={lang}
                    live={live}
                    onNavigate={navigate}
                    onOpenVoice={() => startSpeechCapture("command")}
                    reduceMotion={reduceMotion}
                  />

                  <ScrollStory
                    auditCount={audit.length}
                    foodBoxCount={foodBoxCount}
                    lang={lang}
                    onNavigate={navigate}
                    onOpenVoice={() => setDrawer("ai")}
                    reduceMotion={reduceMotion}
                  />
                </div>
              )}

              {page === "resident" && (
                <div className={`page-content ${lang === "ur" ? "citizen-rtl" : ""}`} dir={citizenDict.dir}>
                  <PageHeading eyebrow={citizenDict.residentEyebrow} title={citizenDict.residentTitle} description={citizenDict.residentDesc} image={requestIllustration} />
                  <div className="content-grid form-layout">
                    <Card>
                      <div className="card-heading">
                        <div><p className="eyebrow">{t.resident.newWaybill}</p><h2>{citizenDict.formHeading}</h2></div>
                        <div className="location-action-bar">
                          <button
                            type="button"
                            className={`loc-pill-btn primary ${voiceMode === "intake" ? "voice-listening" : ""}`}
                            aria-pressed={voiceMode === "intake"}
                            onClick={() => startSpeechCapture("intake")}
                          >
                            <span aria-hidden="true">{voiceMode === "intake" ? "◉" : "🎙"}</span>
                            {voiceMode === "intake" ? citizenDict.listeningBtn : citizenDict.speakBtn}
                          </button>
                          <Badge tone="green">{citizenDict.savedOfflineBadge}</Badge>
                        </div>
                      </div>
                      {voiceTranscriptNote && <div className="voice-transcript-banner active" role="status" aria-live="polite">{voiceTranscriptNote}</div>}
                      <RescueLifeline
                        reduceMotion={motionReduced}
                        stages={[
                          citizenDict.locationCol,
                          citizenDict.peopleLabel,
                          citizenDict.extraHelpLegend,
                          t.resident.triageEyebrow,
                          citizenDict.sendBtn
                        ]}
                      >
                      <form className="form-grid" onSubmit={submitRequest}>
                        <LocationPicker
                          location={requestForm.location}
                          area={requestForm.area}
                          notes={requestForm.notes}
                          online={online}
                          labels={citizenDict}
                          onLocationChange={(nextLocation) => setRequestForm((prev) => ({ ...prev, location: nextLocation }))}
                          onSelectLocation={({ location: nextLoc, area: nextArea, notes: nextNotes }) =>
                            setRequestForm((prev) => ({
                              ...prev,
                              location: nextLoc ?? prev.location,
                              area: nextArea ?? prev.area,
                              notes: nextNotes ?? prev.notes
                            }))
                          }
                          onNotify={notify}
                        />
                        <label className="field field-wide"><span>{citizenDict.emailLabel} <b>*</b></span><input type="email" required value={requestForm.email} placeholder={citizenDict.emailPlaceholder} autoComplete="email" onChange={(event) => setRequestForm({ ...requestForm, email: event.target.value })} /></label>
                        <label className="field"><span>{citizenDict.peopleLabel} <b>*</b></span><input type="number" min="1" max="30" value={requestForm.householdSize} required onChange={(event) => setRequestForm({ ...requestForm, householdSize: Number(event.target.value) })} /></label>
                        <label className="field"><span>{citizenDict.areaLabel} <b>*</b></span><select value={requestForm.area} required onChange={(event) => setRequestForm({ ...requestForm, area: event.target.value })}><option value="" disabled>{citizenDict.areaPlaceholder}</option>{Object.entries(t.sectors).map(([area, label]) => <option key={area} value={area}>{label}</option>)}</select></label>
                        <label className="field field-wide"><span>{citizenDict.mainNeedLabel}</span><select value={requestForm.need} onChange={(event) => setRequestForm({ ...requestForm, need: event.target.value })}><option value="RESCUE">{citizenDict.needs.RESCUE}</option><option value="MEDICAL">{citizenDict.needs.MEDICAL}</option><option value="FOOD">{citizenDict.needs.FOOD}</option><option value="SHELTER">{citizenDict.needs.SHELTER}</option></select></label>
                        <fieldset className="field field-wide check-field">
                          <legend>{citizenDict.extraHelpLegend}</legend>
                          <label><input type="checkbox" checked={requestForm.medical} onChange={(event) => setRequestForm({ ...requestForm, medical: event.target.checked })} /><span>{citizenDict.medicalCheck}</span></label>
                          <label><input type="checkbox" checked={requestForm.children} onChange={(event) => setRequestForm({ ...requestForm, children: event.target.checked })} /><span>{citizenDict.childrenCheck}</span></label>
                          <label><input type="checkbox" checked={requestForm.elderly} onChange={(event) => setRequestForm({ ...requestForm, elderly: event.target.checked })} /><span>{citizenDict.elderlyCheck}</span></label>
                        </fieldset>
                        <label className="field field-wide"><span>{citizenDict.notesLabel} <small>{citizenDict.optionalLabel}</small></span><textarea rows="3" maxLength={400} value={requestForm.notes} placeholder={citizenDict.notesPlaceholder} onChange={(event) => setRequestForm({ ...requestForm, notes: event.target.value })} /></label>
                        <div className="triage-preview field-wide">
                          <div><span className="eyebrow">{t.resident.triageEyebrow}</span><ScoreBadge score={previewTriage.score} breakdown={previewTriage.scoreBreakdown} /></div>
                          <ul>{previewTriage.scoreBreakdown.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                          <p>{t.resident.triageFootnote}</p>
                        </div>
                        <div className="form-footer field-wide">
                          <p className="muted small">{online ? t.resident.onlineNote : t.resident.offlineNote}</p>
                          <div className="button-row">
                            <Button type="button" tone="outline" reduceMotion={reduceMotion} onClick={() => { setRequestForm(INITIAL_REQUEST); setRequestNotice(null); setVoiceTranscriptNote(""); }}>{citizenDict.clearBtn}</Button>
                            <Button type="submit" reduceMotion={reduceMotion}>{citizenDict.sendBtn} <span aria-hidden="true">→</span></Button>
                          </div>
                        </div>
                        <div className="field-wide"><Message tone={requestNotice?.tone}>{requestNotice?.text}</Message></div>
                      </form>
                      </RescueLifeline>
                    </Card>
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">{t.resident.yourWaybills}</p><h2>{citizenDict.recentHeading}</h2></div><Button tone="text" aria-busy={refreshing} disabled={refreshing} onClick={refreshAll}>{refreshing ? citizenDict.refreshingBtn : citizenDict.refreshBtn}</Button></div>
                      <div className="table-scroll">
                        <table><thead><tr><th>{t.resident.ticketCol}</th><th>{citizenDict.locationCol}</th><th>{citizenDict.needCol}</th><th>{citizenDict.priorityCol}</th><th>{citizenDict.statusCol}</th></tr></thead>
                          <tbody>{myRecentRequests.slice(0, 8).map((request) => (
                            <tr key={request.id}><td className="mono">{shortId(request.id)}</td><td>{request.location}</td><td>{needText(request.need)}</td><td><ScoreBadge score={request.priorityScore} breakdown={request.scoreBreakdown} /></td><td><Badge tone="navy">{statusText(request.status)}</Badge></td></tr>
                          ))}{!myRecentRequests.length && <TableMessage columns={5}>{citizenDict.emptyTickets}</TableMessage>}</tbody>
                        </table>
                      </div>
                    </Card>
                  </div>
                  <Card className="sms-card">
                    <div className="card-heading"><div><p className="eyebrow">{t.resident.smsEyebrow}</p><h2>{t.resident.smsTitle}</h2><p className="muted">{t.resident.smsDesc}</p></div><Badge tone="amber">{t.resident.smsBadge}</Badge></div>
                    <label className="field"><span>{t.resident.smsMessageLabel} <small>{t.resident.smsMessageHint}</small></span><textarea rows="2" maxLength={160} spellCheck="false" value={smsText} onChange={(event) => setSmsText(event.target.value)} /></label>
                    <div className={`sms-preview ${smsPreview.parsed ? "valid" : "invalid"}`} role="status" aria-live="polite">
                      {smsPreview.parsed
                        ? <>{t.resident.smsParsedPrefix} <strong>{smsPreview.parsed.area}</strong> · {smsPreview.parsed.householdSize} · {needText(smsPreview.parsed.need)} · {scoreTriage(smsPreview.parsed).score}/100</>
                        : `${t.resident.smsCannotParse} ${smsPreview.error}`}
                    </div>
                    <div className="button-row"><Button tone="outline" onClick={() => { setSmsText(SMS_SAMPLE); setSmsNotice(null); }}>{t.resident.loadSampleBtn}</Button><Button disabled={!smsPreview.parsed} onClick={submitSms}>{t.resident.createRequestBtn}</Button></div>
                    <Message tone={smsNotice?.tone}>{smsNotice?.text}</Message>
                  </Card>
                </div>
              )}

              {page === "tracker" && (
                <div className={`page-content ${lang === "ur" ? "citizen-rtl" : ""}`} dir={citizenDict.dir}>
                  <PageHeading eyebrow={citizenDict.trackerEyebrow} title={citizenDict.trackerTitle} description={citizenDict.trackerDesc} image={trackerIllustration} />
                  <Card className="tracker-search-card">
                    <form className="ticket-search" onSubmit={submitTicketSearch}>
                      <label className="field">
                        <span>{citizenDict.ticketSearchLabel}</span>
                        <input
                          value={ticketSearch}
                          onChange={(event) => { setTicketSearch(event.target.value); setTicketSearchNotice(null); }}
                          placeholder={citizenDict.ticketSearchPlaceholder}
                          spellCheck="false"
                          autoComplete="off"
                        />
                      </label>
                      <Button type="submit">{citizenDict.ticketSearchBtn}</Button>
                    </form>
                    {ticketSearchNotice && <Message tone={ticketSearchNotice.tone}>{ticketSearchNotice.text}</Message>}
                    {recentTicketIds.length > 0 && (
                      <div className="ticket-recent">
                        <span className="eyebrow">{citizenDict.ticketRecentLabel}</span>
                        <div className="ticket-recent-row">
                          {recentTicketIds.slice(0, 5).map((id) => (
                            <button
                              key={id}
                              type="button"
                              className={`ticket-chip ${currentTicket?.id === id ? "is-active" : ""}`}
                              onClick={() => { recordTicketId(id); setTicketSearchNotice(null); }}
                            >
                              {shortId(id)}
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </Card>
                  <Card className="tracker-card">
                    {!currentTicket ? (
                      <div className="empty-panel"><span className="empty-emblem">RR</span><h2>{citizenDict.trackerEmptyTitle}</h2><p>{citizenDict.trackerEmptyCopy}</p><Button onClick={goTo("resident")}>{citizenDict.requestHelpCta}</Button></div>
                    ) : (
                      <>
                        <div className="waybill-head"><div><span className="eyebrow">{citizenDict.ticketLabel}</span><strong className="waybill-id">{currentTicket.id}</strong></div><Badge tone="navy">{statusText(currentTicket.status)}</Badge></div>
                        <div className="waybill-facts">
                          <div><span>{citizenDict.locationCol}</span><strong>{currentTicket.location || "—"}</strong></div>
                          <div><span>{citizenDict.areaFactLabel}</span><strong>{sectorText(currentTicket.area)}</strong></div>
                          <div><span>{citizenDict.needCol}</span><strong>{citizenDict.needs[currentTicket.need] || needLabel(currentTicket.need)}</strong></div>
                          <div><span>{citizenDict.priorityCol}</span><ScoreBadge score={currentTicket.priorityScore} breakdown={currentTicket.scoreBreakdown} /></div>
                          <div><span>{citizenDict.statusCol}</span><strong>{statusText(currentTicket.status)}</strong></div>
                          <div><span>{citizenDict.assignedTeamCol}</span><strong>{currentTicket.assignedResourceId ? citizenDict.teamAssignedValue : "—"}</strong></div>
                        </div>
                        <RescueTimeline
                          labels={citizenDict.steps}
                          currentIndex={currentStep}
                          closed={isTerminalClosed}
                          reduceMotion={motionReduced}
                        />
                        <p className="muted">{currentTicket.notes || t.tracker.noNotes}</p>
                        {(() => {
                          const gps = extractGpsCoords(`${currentTicket.location || ""} ${currentTicket.notes || ""}`);
                          return (
                            <div className="tracker-actions">
                              <div className="button-row">
                                <Button tone="outline" aria-busy={refreshing} disabled={refreshing} onClick={refreshAll}>
                                  {refreshing ? <><span className="btn-spinner" aria-hidden="true" />{citizenDict.refreshingBtn}</> : citizenDict.refreshBtn}
                                </Button>
                                <Button tone="glass" onClick={() => openRescuePass(currentTicket)}>{citizenDict.viewPassBtn}</Button>
                                {gps && (
                                  <a
                                    className="button button-glass"
                                    href={`https://www.openstreetmap.org/?mlat=${gps.lat}&mlon=${gps.lng}#map=16/${gps.lat}/${gps.lng}`}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {t.tracker.openGps} ({gps.lat.toFixed(4)}, {gps.lng.toFixed(4)}) ↗
                                  </a>
                                )}
                              </div>
                              {lastUpdated ? (
                                <span className="updated-stamp">{citizenDict.updatedJustNow} · {new Date(lastUpdated).toLocaleTimeString()}</span>
                              ) : null}
                            </div>
                          );
                        })()}
                      </>
                    )}
                  </Card>
                </div>
              )}

              {page === "command" && (
                <div className="page-content">
                  <PageHeading eyebrow={t.command.eyebrow} title={t.command.title} description={t.command.desc} image={dispatchIllustration}>
                    <div className="button-row heading-actions">
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} onClick={loadSampleScenario}>{t.command.addSampleBtn}</ChamferButton>
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} aria-pressed={!online} onClick={() => setOnline((value) => !value)}>{online ? t.command.goOfflineBtn : t.command.goOnlineBtn}</ChamferButton>
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} badge={outbox.length} onClick={syncOutbox}>{t.command.syncOutboxBtn}</ChamferButton>
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} onClick={exportCsv}>{t.command.exportCsvBtn}</ChamferButton>
                      <ChamferButton variant="primary" size="sm" reduceMotion={motionReduced} disabled={!canAssign && !canVerify} onClick={openSitrep}>{t.command.sitrepBtn}</ChamferButton>
                    </div>
                  </PageHeading>

                  <div className="metric-grid compact-grid">
                    <Metric label={t.command.metrics.total} value={requests.length} detail={t.command.metrics.totalDetail} reduceMotion={motionReduced} />
                    <Metric label={t.command.metrics.pending} value={pendingCount} detail={t.command.metrics.pendingDetail} accent reduceMotion={motionReduced} />
                    <Metric label={t.command.metrics.critical} value={criticalCount} detail={t.command.metrics.criticalDetail} reduceMotion={motionReduced} />
                    <Metric label={t.command.metrics.assigned} value={assignedCount} detail={t.command.metrics.assignedDetail} reduceMotion={motionReduced} />
                    <Metric label={t.command.metrics.completed} value={completedCount} detail={t.command.metrics.completedDetail} reduceMotion={motionReduced} />
                    <Metric label={t.command.metrics.unitsReady} value={freeResourceCount} detail={t.command.availableOf.replace("{free}", freeResourceCount).replace("{total}", resources.length)} reduceMotion={motionReduced} />
                    <Metric label={t.command.metrics.food} value={foodBoxCount} detail={t.command.metrics.foodDetail} reduceMotion={motionReduced} />
                    <Metric label={t.command.metrics.outbox} value={outbox.length} detail={t.command.metrics.outboxDetail} reduceMotion={motionReduced} />
                  </div>

                  <section className="telemetry-grid compact-telemetry" aria-label={t.command.sectorChartTitle}>
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">{t.command.sectorChartEyebrow}</p><h2>{t.command.sectorChartTitle}</h2></div>
                        <SignalPill tone="navy">{t.command.sevOverlay.replace("{level}", currentSeverity.floodLevel)}</SignalPill>
                      </div>
                      <SectorPressureChart requests={requests} severity={currentSeverity.floodLevel} reduceMotion={motionReduced} />
                    </Card>
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">{t.command.fleetChartEyebrow}</p><h2>{t.command.fleetChartTitle}</h2></div>
                        <SignalPill tone="emerald" pulse>{t.command.realtimePill}</SignalPill>
                      </div>
                      <FleetCapacityGauges resources={resources} donations={donations} reduceMotion={motionReduced} />
                    </Card>
                  </section>

                  <StickyTelemetryBar
                    reduceMotion={motionReduced}
                    label={t.command.eyebrow}
                    items={[
                      { label: t.command.metrics.pending, value: pendingCount, tone: "amber" },
                      { label: `${t.command.metrics.critical} ≥80`, value: criticalCount, tone: "coral" },
                      { label: t.command.fleetTitle, value: t.command.availableOf.replace("{free}", freeResourceCount).replace("{total}", resources.length), tone: "emerald" },
                      { label: t.nav.floodLevel, value: `${currentSeverity.value}% · ${severityLabel(severity)}`, tone: "navy" }
                    ]}
                  />

                  <Card className="surge-card">
                    <div className="surge-copy"><p className="eyebrow">{t.command.surgeEyebrow}</p><h2>{t.command.surgeTitle}</h2><p>{t.command.surgeCopy}</p></div>
                    <div className="surge-controls">
                      <Button tone="coral" disabled={!canRunSurge || Boolean(surgeStatus?.active)} onClick={runSurge}>{surgeStatus?.active ? t.command.surgeRunning : t.command.runSurge}</Button>
                      {!canRunSurge && <span className="muted small">{t.command.surgePermission}</span>}
                    </div>
                    <div className={`surge-status ${surgeStatus?.slaAlerts ? "is-alert" : surgeStatus?.active ? "is-running" : ""}`} role="status" aria-live="polite">
                      {surgeMessage || (surgeStatus
                        ? t.command.surgeStatusLine.replace("{message}", surgeStatus.message).replace("{submitted}", surgeStatus.submitted).replace("{planned}", surgeStatus.planned).replace("{alerts}", surgeStatus.slaAlerts)
                        : canRunSurge ? t.command.surgeReady : t.command.surgeSignIn)}
                    </div>
                  </Card>

                  <Parallax distance={26}>
                    <Card className="map-card">
                      <div className="card-heading"><div><p className="eyebrow">{t.command.mapEyebrow}</p><h2>{t.command.mapTitle}</h2><p className="muted">{t.command.mapDesc}</p></div><Badge tone={live ? "green" : "amber"}>{live ? t.command.liveBadge : t.command.localBadge}</Badge></div>
                      <SituationMap requests={requests} resources={resources} severity={severity} routePlan={routePlan} reduceMotion={motionReduced} />
                    </Card>
                  </Parallax>

                  <div className="content-grid dispatch-grid">
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">{t.command.queueEyebrow}</p><h2>{t.command.queueTitle}</h2></div><select className="compact-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="ALL">{t.command.filterAll}</option><option value="PENDING">{t.command.filterPending}</option><option value="ASSIGNED">{t.command.filterAssigned}</option><option value="COMPLETED">{t.command.filterCompleted}</option><option value="QUEUED_OFFLINE">{t.command.filterQueuedOffline}</option><option value="EXPIRED">{t.command.filterExpired}</option><option value="REJECTED">{t.command.filterRejected}</option></select></div>
                      <div className="table-scroll">
                        <table><thead><tr><th>{t.command.thScore}</th><th>{t.command.thTicket}</th><th>{t.command.thArea}</th><th>{t.command.thLocation}</th><th>{t.command.thNeed}</th><th>{t.command.thPeople}</th><th>{t.command.thStatus}</th><th>{t.command.thAction}</th></tr></thead>
                          <tbody>
                            {loading && !filteredRequests.length && <SkeletonRow columns={8} rows={5} />}
                            {filteredRequests.map((request, index) => (
                              <motion.tr
                                key={request.id}
                                layout={!motionReduced}
                                variants={{
                                  hidden: { opacity: 0, y: 14 },
                                  show: {
                                    opacity: 1,
                                    y: 0,
                                    transition: { duration: 0.42, delay: Math.min(index, 10) * 0.03, ease: [0.22, 1, 0.36, 1] }
                                  }
                                }}
                                initial={motionReduced ? false : "hidden"}
                                whileInView={motionReduced ? undefined : "show"}
                                viewport={{ once: true, amount: "some" }}
                                className={assignRequestId === request.id ? "selected-row" : ""}
                                transition={{ type: "spring", stiffness: 380, damping: 32 }}
                              >
                                <td><ScoreBadge score={request.priorityScore} breakdown={request.scoreBreakdown} /></td>
                                <td className="mono"><button type="button" className="select-ticket" disabled={request.status !== "PENDING"} aria-pressed={assignRequestId === request.id} aria-label={t.command.selectTicketAria.replace("{id}", shortId(request.id))} onClick={() => setAssignRequestId(request.id)}>{shortId(request.id)}</button></td>
                                <td>{request.area || "—"}</td>
                                <td>{request.location}</td>
                                <td>{needText(request.need)}</td>
                                <td>{request.householdSize}</td>
                                <td><StatusBadge status={request.status} label={statusText(request.status)} /></td>
                                <td>{request.status === "ASSIGNED" ? <div className="button-row"><Button tone="text" onClick={() => openRescuePass(request)}>{t.command.rescuePassBtn}</Button><Button tone="outline" disabled={!canAssign || busy[`complete:${request.id}`]} onClick={() => runBusy(`complete:${request.id}`, () => completeRequest(request.id))}>{busy[`complete:${request.id}`] ? <><span className="btn-spinner" aria-hidden="true" />{t.command.completingBusy}</> : t.command.completeBtn}</Button></div> : "—"}</td>
                              </motion.tr>
                            ))}
                            {!loading && !filteredRequests.length && <TableMessage columns={8}>{t.command.noMatch}</TableMessage>}
                          </tbody>
                        </table>
                      </div>
                    </Card>

                    <Card className="assign-card">
                      <div className="card-heading"><div><p className="eyebrow">{t.command.assignEyebrow}</p><h2>{t.command.assignTitle}</h2></div><Badge tone={canAssign ? "green" : "amber"}>{canAssign ? auth.role : t.command.signInToAssign}</Badge></div>
                      <label className="field"><span>{t.command.pendingRequestLabel}</span><select value={assignRequestId} onChange={(event) => setAssignRequestId(event.target.value)}><option value="">{t.command.chooseRequest}</option>{pendingRequests.map((request) => <option value={request.id} key={request.id}>{shortId(request.id)} · {sectorText(request.area)} · {needText(request.need)} · {request.priorityScore}</option>)}</select></label>
                      <label className="field"><span>{t.command.availableTeamLabel}</span><select value={assignResourceId} onChange={(event) => setAssignResourceId(event.target.value)}><option value="">{t.command.chooseTeam}</option>{availableResources.map((resource) => <option value={resource.id} key={resource.id}>{resource.name} · {resource.type} · {resource.area}</option>)}</select></label>
                      <label className="field"><span>{t.command.actorLabel}</span><input value={isSignedIn ? `${auth.username} (${auth.role})` : t.command.notSignedIn} readOnly /></label>
                      <div className="recommendation-box"><span className="eyebrow">{t.command.recommendedEyebrow}</span><p>{recommendationMessage || t.command.recommendedHint}</p><Button tone="outline" disabled={!canAssign || !assignRequestId || busy.recommend} onClick={() => runBusy("recommend", () => recommendAndAssign())}>{busy.recommend ? <><span className="btn-spinner" aria-hidden="true" />{t.command.recommendBusy}</> : t.command.recommendBtn}</Button></div>
                      <Button disabled={!canAssign || busy.assign} onClick={() => runBusy("assign", () => assignSelected())}>{busy.assign ? <><span className="btn-spinner" aria-hidden="true" />{t.command.assignBusy}</> : (canAssign ? t.command.assignBtn : t.command.signInToAssign)}</Button>
                      <Message tone={assignMessage?.tone}>{assignMessage?.text}</Message>
                      <div className="fleet-list"><div className="card-heading"><h3>{t.command.fleetTitle}</h3><span className="muted small">{t.command.availableOf.replace("{free}", freeResourceCount).replace("{total}", resources.length)}</span></div>
                        {resources.map((resource) => <div className="fleet-row" key={resource.id}><span className={`fleet-icon ${resource.available ? "free" : ""}`}>{resource.type === "BOAT" ? "B" : resource.type === "MEDICAL_TEAM" ? "M" : "T"}</span><div><strong>{resource.name}</strong><small>{resource.id} · {resource.type} · {resource.area}</small></div><Badge tone={resource.available ? "green" : "muted"}>{resource.available ? t.command.freeBadge : t.command.inUseBadge}</Badge></div>)}
                      </div>
                    </Card>
                  </div>
                </div>
              )}

              {page === "relief" && (
                <div className={`page-content ${lang === "ur" ? "citizen-rtl" : ""}`} dir={citizenDict.dir}>
                  <ImpactHeader reduceMotion={motionReduced} className="relief-impact">
                    <PageHeading eyebrow={t.relief.eyebrow} title={t.relief.title} description={t.relief.desc} image={reliefIllustration} />

                    <div className="metric-grid compact-grid">
                      <Metric label={t.relief.kpiAvailable} value={foodBoxCount} reduceMotion={motionReduced} />
                      <Metric label={t.relief.kpiDispatched} value={Math.max(0, totalFoodBoxes - foodBoxCount)} reduceMotion={motionReduced} />
                      <Metric label={t.relief.kpiExpiringSoon} value={donations.filter((d) => d.expiryStatus === "EXPIRING_SOON").reduce((s, d) => s + Number(d.remainingBoxes || 0), 0)} accent reduceMotion={motionReduced} />
                      <Metric label={t.relief.kpiPartners} value={donations.length} reduceMotion={motionReduced} />
                    </div>
                  </ImpactHeader>

                  <div className="content-grid two-to-one">
                    <Card>
                      <div className="card-heading">
                        <div><p className="eyebrow">{t.relief.eyebrow}</p><h2>{t.relief.donateHeading}</h2><p className="muted">{t.relief.donateSub}</p></div>
                        <Badge tone={isSignedIn ? "green" : "amber"}>{isSignedIn ? auth.role : t.account.guestBadge}</Badge>
                      </div>
                      {!isSignedIn && (
                        <div className="recommendation-box">
                          <span className="eyebrow">{t.relief.signInPromptTitle}</span>
                          <p>{t.relief.signInPromptDesc}</p>
                          <div className="button-row">
                            <Button tone="outline" onClick={() => quickLogin("hotel", "hotel123")}>{t.relief.quickHotelBtn}</Button>
                            <Button tone="outline" onClick={() => quickLogin("mart", "mart123")}>{t.relief.quickMartBtn}</Button>
                            <Button tone="outline" onClick={() => quickLogin("volunteer", "vol123")}>{t.relief.quickVolBtn}</Button>
                            <Button tone="text" onClick={goTo("account")}>{t.relief.goSignInBtn}</Button>
                          </div>
                        </div>
                      )}
                      <form className="form-grid" onSubmit={(event) => runBusy("foodPost", () => postFood(event))}>
                        <label className="field"><span>{t.relief.partnerTypeLabel}</span><select value={foodForm.partner} onChange={(event) => setFoodForm({ ...foodForm, partner: Number(event.target.value) })}>{t.relief.partnerTypes.map((label, index) => <option value={index} key={label}>{label}</option>)}</select></label>
                        <label className="field"><span>{t.relief.donorNameLabel}</span><input value={foodForm.donorName} placeholder={t.relief.donorNamePlaceholder} maxLength={80} onChange={(event) => setFoodForm({ ...foodForm, donorName: event.target.value })} /></label>
                        <label className="field field-wide"><span>{t.relief.categoryLabel}</span><select value={foodForm.category} onChange={(event) => setFoodForm({ ...foodForm, category: Number(event.target.value) })}>{t.relief.categoryPresets.map((label, index) => <option value={index} key={label}>{label}</option>)}</select></label>
                        <label className="field"><span>{t.relief.boxesLabel}</span><input type="number" min="1" max="5000" value={foodForm.boxes} onChange={(event) => setFoodForm({ ...foodForm, boxes: Number(event.target.value) })} /></label>
                        <label className="field"><span>{t.relief.hoursLabel}</span><input type="number" min="1" max="168" value={foodForm.hours} onChange={(event) => setFoodForm({ ...foodForm, hours: Number(event.target.value) })} /></label>
                        <label className="field field-wide"><span>{t.relief.targetSectorLabel}</span><select value={foodForm.targetArea} onChange={(event) => setFoodForm({ ...foodForm, targetArea: event.target.value })}><option value="ALL">{t.relief.allSectorsLabel}</option>{Object.entries(t.sectors).map(([area, label]) => <option value={area} key={area}>{label}</option>)}</select></label>
                        <div className="field-wide button-row">
                          <Button type="submit" disabled={!isSignedIn || busy.foodPost}>{busy.foodPost ? t.relief.postingBtn : t.relief.postFoodBtn}</Button>
                        </div>
                        <div className="field-wide"><Message tone={foodNotice?.tone}>{foodNotice?.text}</Message></div>
                      </form>
                    </Card>
                    <Card>
                      <p className="eyebrow">{t.relief.boardHeading}</p>
                      <h2>{t.relief.stockCardTitle}</h2>
                      <p className="muted">{t.relief.stockCardCopy}</p>
                      <div className="supply-stat"><strong>{foodBoxCount}</strong><span>{t.relief.kpiAvailable}</span></div>
                      <Button tone="outline" onClick={goTo("logbook")}>{t.nav.pages.logbook}</Button>
                    </Card>
                  </div>

                  <Card>
                    <div className="card-heading">
                      <div><p className="eyebrow">{t.relief.boardHeading}</p><h2>{t.relief.dispatchTitle}</h2></div>
                      <Badge tone={canClaim ? "green" : "amber"}>{canClaim ? auth.role : t.command.signInToAssign}</Badge>
                    </div>
                    <div className="content-grid two-col">
                      <label className="field"><span>{t.relief.dispatchAreaLabel}</span><select value={dispatchArea} onChange={(event) => setDispatchArea(event.target.value)}><option value="ALL">{t.relief.allSectorsLabel}</option>{Object.entries(t.sectors).map(([area, label]) => <option value={area} key={area}>{label}</option>)}</select></label>
                      <label className="field"><span>{t.relief.dispatchNoteLabel}</span><input value={dispatchNote} placeholder={t.relief.dispatchNotePlaceholder} maxLength={120} onChange={(event) => setDispatchNote(event.target.value)} /></label>
                    </div>
                    <div className="table-scroll">
                      <table>
                        <thead><tr><th>{t.relief.cols.batch}</th><th>{t.relief.cols.from}</th><th>{t.relief.cols.items}</th><th>{t.relief.cols.left}</th><th>{t.relief.cols.freshness}</th><th>{t.relief.cols.sendTo}</th></tr></thead>
                        <tbody>
                          {loading && !donations.length && <SkeletonRow columns={6} rows={4} />}
                          {donations.map((donation, index) => {
                            const exp = donation.expiryStatus || "OK";
                            const isExpired = exp === "EXPIRED";
                            const expTone = exp === "EXPIRING_SOON" ? "soon" : isExpired ? "expired" : "ok";
                            const remaining = Number(donation.remainingBoxes || 0);
                            const total = Number(donation.totalBoxes || donation.remainingBoxes) || 1;
                            const stockRatio = Math.max(0, Math.min(1, remaining / total));
                            const preparedAt = new Date(donation.preparedAt || 0).getTime();
                            const expiresAt = new Date(donation.expiresAt || 0).getTime();
                            const windowMs = Math.max(1, expiresAt - preparedAt);
                            const leftMs = donation.remainingSeconds != null
                              ? Number(donation.remainingSeconds) * 1000
                              : Math.max(0, expiresAt - Date.now());
                            const freshnessRatio = isExpired ? 0 : Math.max(0, Math.min(1, leftMs / windowMs));
                            const barOrigin = citizenDict.dir === "rtl" ? "right center" : "left center";
                            const barDelay = motionReduced ? 0 : Math.min(index, 8) * 0.04;
                            const rowBusy = busy[`claim:${donation.id}`];
                            return (
                              <motion.tr
                                key={donation.id}
                                className={isExpired ? "row-expired" : ""}
                                initial={motionReduced ? false : { opacity: 0, y: 20 }}
                                whileInView={motionReduced ? undefined : { opacity: 1, y: 0 }}
                                viewport={{ once: true, amount: "some" }}
                                transition={motionReduced ? { duration: 0 } : { duration: 0.5, delay: barDelay, ease: [0.22, 1, 0.36, 1] }}
                              >
                                <td className="mono">{donation.id}</td>
                                <td>{donation.donorName}</td>
                                <td>{donation.category}</td>
                                <td>
                                  <strong>{donation.remainingBoxes}</strong>
                                  <span className="stock-bar-track" aria-hidden="true"><motion.i className="stock-bar-fill" style={{ transformOrigin: barOrigin }} initial={motionReduced ? false : { scaleX: 0 }} whileInView={motionReduced ? undefined : { scaleX: stockRatio }} viewport={{ once: true, amount: "some" }} transition={motionReduced ? { duration: 0 } : { type: "spring", stiffness: 220, damping: 30, delay: barDelay }} /></span>
                                </td>
                                <td>
                                  <span className={`expiry-pill ${expTone}`}>{t.relief.expiryBadge[exp] || exp}</span>
                                  <span className="freshness-bar-track" aria-hidden="true"><motion.i className={`freshness-bar-fill ${expTone}`} style={{ transformOrigin: barOrigin }} initial={motionReduced ? false : { scaleX: 0 }} whileInView={motionReduced ? undefined : { scaleX: freshnessRatio }} viewport={{ once: true, amount: "some" }} transition={motionReduced ? { duration: 0 } : { duration: 0.7, delay: barDelay + 0.06, ease: [0.22, 1, 0.36, 1] }} /></span>
                                </td>
                                <td>
                                  <div className="button-row">
                                    <Button tone="outline" disabled={!canClaim || isExpired || remaining < 5 || rowBusy} title={isExpired ? t.relief.expiryBadge.EXPIRED : ""} onClick={() => runBusy(`claim:${donation.id}`, () => dispatchFood(donation.id, 5))}>{rowBusy ? <><span className="btn-spinner" aria-hidden="true" />{t.relief.postingBtn}</> : isExpired ? t.relief.expiryBadge.EXPIRED : t.relief.claimFiveBtn}</Button>
                                    <Button tone="outline" disabled={!canClaim || isExpired || remaining < 10 || rowBusy} title={isExpired ? t.relief.expiryBadge.EXPIRED : ""} onClick={() => runBusy(`claim:${donation.id}`, () => dispatchFood(donation.id, 10))}>{t.relief.claimTenBtn}</Button>
                                  </div>
                                </td>
                              </motion.tr>
                            );
                          })}
                          {!loading && !donations.length && <TableMessage columns={6}>{t.relief.stockCardCopy}</TableMessage>}
                        </tbody>
                      </table>
                    </div>
                    {!canClaim && <Message tone="neutral">{isSignedIn ? t.relief.signInPromptDesc : t.relief.guestNote}</Message>}
                  </Card>
                </div>
              )}

              {page === "homehelp" && (
                <HomeHelpPage api={api} auth={auth} lang={lang} notify={notify} loadAll={loadAll} />
              )}

              {page === "provider" && (
                <ProviderPortalPage api={api} auth={auth} hasPermission={hasPermission} notify={notify} loadAll={loadAll} lang={lang} />
              )}

              {page === "guide" && (
                <div className={`page-content ${lang === "ur" ? "citizen-rtl" : ""}`} dir={citizenDict.dir}>
                  <PageHeading eyebrow={t.guide.eyebrow} title={t.guide.title} description={t.guide.desc} image={guideIllustration} />
                  <Card><p className="eyebrow">{t.guide.startHere}</p><h2>{t.guide.whatToDo}</h2><GuideAccordion reduceMotion={reduceMotion} lang={lang} /></Card>
                  <div className="feature-grid guide-feature-grid">
                    <Card><span className="feature-number">01</span><h3>{t.guide.f1Title}</h3><p>{t.guide.f1Desc}</p></Card>
                    <Card><span className="feature-number">02</span><h3>{t.guide.f2Title}</h3><p>{t.guide.f2Desc}</p></Card>
                    <Card><span className="feature-number">03</span><h3>{t.guide.f3Title}</h3><p>{t.guide.f3Desc}</p></Card>
                  </div>
                </div>
              )}

              {page === "account" && (
                <div className="page-content">
                  <PageHeading eyebrow={t.account.eyebrow} title={t.account.title} description={t.account.desc} image={accountIllustration} />
                  <div className="content-grid two-col">
                    <Card className="rr-auth-shell">
                      <div className="card-heading"><div><p className="eyebrow">{t.account.sessionEyebrow}</p><h2>{t.account.welcomeTitle}</h2></div><Badge tone={isSignedIn ? "green" : "muted"}>{isSignedIn ? auth.role : t.account.guestBadge}</Badge></div>
                      <div className="rr-auth-tabs" role="tablist" aria-label={t.account.eyebrow}>
                        <button type="button" role="tab" aria-selected={authTab === "signin"} className={`rr-auth-tab ${authTab === "signin" ? "active" : ""}`} onClick={() => setAuthTab("signin")}>{t.account.tabSignIn}</button>
                        <button type="button" role="tab" aria-selected={authTab === "register"} className={`rr-auth-tab ${authTab === "register" ? "active" : ""}`} onClick={() => setAuthTab("register")}>{t.account.tabSignUp}</button>
                      </div>
                      {welcome && (
                        <div className="rr-welcome-banner" role="status" aria-live="polite">
                          <span className="rr-welcome-glyph">✦</span>
                          <div><strong dir={lang === "ur" ? "rtl" : "ltr"}>{lang === "ur" ? welcome.urduGreeting || welcome.greeting : welcome.greeting}</strong><p dir={lang === "ur" ? "rtl" : "ltr"}>{lang === "ur" ? welcome.urduSubtitle || welcome.subtitle : welcome.subtitle}</p></div>
                        </div>
                      )}
                      {authTab === "signin" ? (
                        <form className="form-grid rr-auth-form" onSubmit={submitLogin} noValidate>
                          <label className="field field-wide"><span>{t.account.usernameLabel}</span><input autoComplete="username" value={loginForm.username} placeholder={t.account.usernamePlaceholder} onChange={(event) => setLoginForm({ ...loginForm, username: event.target.value })} /></label>
                          <label className="field field-wide"><span>{t.account.passwordLabel}</span><span className="rr-pass-wrap"><input type={showLoginPass ? "text" : "password"} autoComplete="current-password" value={loginForm.password} placeholder={t.account.passwordPlaceholder} onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })} /><button type="button" className="rr-pass-toggle" aria-label={showLoginPass ? t.account.passwordPlaceholder : t.account.passwordLabel} onClick={() => setShowLoginPass((v) => !v)}>{showLoginPass ? "🙈" : "👁"}</button></span></label>
                          <div className="field-wide button-row"><Button type="submit">{t.account.signInBtn}</Button><Button type="button" tone="outline" onClick={logout}>{t.account.signOutBtn}</Button></div>
                          <div className="field-wide"><Message tone={loginNotice?.tone}>{loginNotice?.text}</Message></div>
                        </form>
                      ) : (
                        <form className="form-grid rr-auth-form" onSubmit={submitRegister} noValidate>
                          <label className="field field-wide"><span>{t.account.fullNameLabel} <b>*</b></span><input autoComplete="name" value={regForm.fullName} placeholder={t.account.fullNamePlaceholder} maxLength={80} onChange={(event) => setRegForm({ ...regForm, fullName: event.target.value })} />{regErrors.fullName && <small className="rr-field-error">{regErrors.fullName}</small>}</label>
                          <div className="field field-wide rr-reg-split">
                            <label className="field"><span>{t.account.usernameLabel} <b>*</b></span><input autoComplete="username" value={regForm.username} placeholder={t.account.usernamePlaceholder} maxLength={32} onChange={(event) => setRegForm({ ...regForm, username: event.target.value })} />{regErrors.username && <small className="rr-field-error">{regErrors.username}</small>}</label>
                            <label className="field"><span>{t.account.phoneLabel} <small>({t.common.optional})</small></span><input autoComplete="tel" value={regForm.phone} placeholder={t.account.phonePlaceholder} maxLength={20} onChange={(event) => setRegForm({ ...regForm, phone: event.target.value })} />{regErrors.phone && <small className="rr-field-error">{regErrors.phone}</small>}</label>
                          </div>
                          <div className="field field-wide rr-reg-split">
                            <label className="field"><span>{t.account.passwordLabel} <b>*</b></span><span className="rr-pass-wrap"><input type={showRegPass ? "text" : "password"} autoComplete="new-password" value={regForm.password} placeholder={t.account.passwordSignUpHint} onChange={(event) => setRegForm({ ...regForm, password: event.target.value })} /><button type="button" className="rr-pass-toggle" aria-label={showRegPass ? t.account.passwordSignUpHint : t.account.passwordLabel} onClick={() => setShowRegPass((v) => !v)}>{showRegPass ? "🙈" : "👁"}</button></span>{regErrors.password && <small className="rr-field-error">{regErrors.password}</small>}</label>
                            <label className="field"><span>{t.account.confirmLabel} <b>*</b></span><input type="password" autoComplete="new-password" value={regForm.confirm} placeholder={t.account.confirmPlaceholder} onChange={(event) => setRegForm({ ...regForm, confirm: event.target.value })} />{regErrors.confirm && <small className="rr-field-error">{regErrors.confirm}</small>}</label>
                          </div>
                          <label className="field field-wide"><span>{t.account.roleLabel}</span><select value={regForm.role} onChange={(event) => setRegForm({ ...regForm, role: event.target.value })}><option value="RESIDENT">{t.account.roleResident}</option><option value="VOLUNTEER">{t.account.roleVolunteer}</option></select><small>{t.account.adminNote}</small></label>
                          <div className="field-wide"><Button type="submit">{t.account.createBtn}</Button></div>
                          <div className="field-wide"><Message tone={regNotice?.tone}>{regNotice?.text}</Message></div>
                        </form>
                      )}
                      <div className="demo-credentials"><strong>{t.account.starterTitle}</strong><span><code>hotel</code> / <code>hotel123</code></span><span><code>mart</code> / <code>mart123</code></span><span><code>volunteer</code> / <code>vol123</code></span><span><code>coord</code> / <code>coord123</code></span><span><code>admin</code> / <code>admin123</code></span></div>
                    </Card>
                  </div>

                  <details className="advanced-details">
                    <summary>{t.account.advancedTitle}</summary>
                    <div className="content-grid two-col">
                      <Card>
                        <p className="eyebrow">{t.account.sessionEyebrow}</p><h2>{isSignedIn ? t.account.sessionWelcome.replace("{name}", auth.displayName || auth.username) : t.account.sessionGuest}</h2>
                        <div className="session-facts"><div><span>{t.account.sessionStatus}</span><strong>{isSignedIn ? t.account.sessionSignedIn : t.account.sessionNotSignedIn}</strong></div><div><span>{t.account.sessionRole}</span><strong>{auth.role || "—"}</strong></div><div><span>{t.account.sessionPerms}</span><strong>{auth.permissions.length ? auth.permissions.join(", ") : t.account.sessionGuestPerms}</strong></div></div>
                        <div className="role-explainer"><h3>{t.account.roleExplainerTitle}</h3>{t.account.roleExplainerLines.map((line, index) => <p key={line}>{line}</p>)}</div>
                      </Card>
                      <Card>
                        <div className="card-heading">
                          <div><p className="eyebrow">{t.account.dbEyebrow}</p><h2>{t.account.dbTitle}</h2></div>
                          <Badge tone={live ? "green" : "amber"}>
                            {live ? t.common.connected : t.common.offline}
                          </Badge>
                        </div>
                        <form className="form-grid" onSubmit={saveBackendConnection}>
                          <label className="field field-wide">
                            <span>{t.common.externalJavaUrl} <small>{t.common.externalJavaHint}</small></span>
                            <input
                              value={backendInput}
                              placeholder={t.common.externalJavaPlaceholder}
                              onChange={(event) => setBackendInput(event.target.value)}
                            />
                          </label>
                          <div className="field-wide button-row">
                            <Button type="submit">{t.common.applyEndpoint}</Button>
                            <Button type="button" tone="outline" onClick={() => { setBackendInput(""); localStorage.removeItem(API_BASE_KEY); localStorage.removeItem("rr_token"); setAuth({ token: "", username: "", role: "", permissions: [] }); setApiBase(""); setConnectionNotice({ tone: "success", text: t.common.resetDefaultApi }); }}>{t.common.resetDefaultApi}</Button>
                          </div>
                          <div className="field-wide"><Message tone={connectionNotice?.tone}>{connectionNotice?.text}</Message></div>
                        </form>
                      </Card>
                    </div>
                  </details>
                </div>
              )}

              {page === "logbook" && (
                <div className="page-content">
                  <PageHeading eyebrow={t.logbook.eyebrow} title={t.logbook.title} description={t.logbook.desc} image={auditIllustration}>
                    <div className="button-row heading-actions">
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} onClick={refreshAll}>{refreshing ? <><span className="btn-spinner" aria-hidden="true" />{t.logbook.refreshingLogBtn}</> : t.logbook.refreshLogBtn}</ChamferButton>
                      {lastUpdated ? <span className="updated-stamp">{citizenDict.updatedJustNow} · {new Date(lastUpdated).toLocaleTimeString()}</span> : null}
                      <ChamferButton variant="primary" size="sm" reduceMotion={motionReduced} disabled={!canVerify} onClick={verifyLedger}>{t.logbook.verifyBtn}</ChamferButton>
                    </div>
                  </PageHeading>
                  {auditCheck && <div className={`verification-banner ${auditCheck.state}`} role="status" aria-live="polite"><span>{auditCheck.state === "valid" ? "✓" : auditCheck.state === "checking" ? "…" : "!"}</span><div><strong>{auditCheck.state === "valid" ? t.logbook.verifiedTitle : auditCheck.state === "checking" ? t.logbook.checkingTitle : t.logbook.attentionTitle}</strong><p>{auditCheck.message}</p></div></div>}
                  {!canVerify && <Message tone="warning">{t.logbook.permWarning}</Message>}
                  <Card>
                    <div className="card-heading"><div><p className="eyebrow">{t.logbook.activityEyebrow}</p><h2>{t.logbook.activityTitle}</h2></div><SignalPill tone="navy">{t.logbook.entries.replace("{n}", audit.length)}</SignalPill></div>
                    <div className="audit-velocity-row">
                      <AuditVelocitySparkline audit={audit} reduceMotion={motionReduced} />
                    </div>
                    <div className="table-scroll"><table><thead><tr><th aria-label="Integrity" /><th>{t.logbook.thTime}</th><th>{t.logbook.thActor}</th><th>{t.logbook.thAction}</th><th>{t.logbook.thDetails}</th></tr></thead>
                      <tbody>
                        {loading && !audit.length && <SkeletonRow columns={5} rows={6} />}
                        {audit.slice(0, 50).map((entry, index, shown) => {
                          const verified = ledgerSweep?.state === "valid";
                          const broken = ledgerSweep?.state === "invalid" && ledgerSweep.brokenAtId === entry.id;
                          return (
                            <tr
                              key={`${entry.id}-${ledgerSweep?.startedAt || 0}`}
                              className={`audit-row ${verified ? "row-verified" : ""} ${broken ? "row-broken" : ""}`.trim()}
                            >
                              <td className="audit-scan-cell">
                                <LedgerLink
                                  prevId={shown[index + 1]?.id}
                                  recordId={entry.id}
                                  index={index}
                                  state={broken ? "broken" : verified ? "verified" : "ok"}
                                  first={index === 0}
                                  last={index === shown.length - 1}
                                  reduceMotion={motionReduced}
                                />
                                <span className="audit-scan-dot" style={{ animationDelay: motionReduced ? "0ms" : `${Math.min(index, 50) * 55}ms` }} />
                              </td>
                              <td className="mono">{timeLabel(entry.at)}</td>
                              <td>{entry.actor}</td>
                              <td><strong>{entry.action}</strong></td>
                              <td>{entry.details || "—"}</td>
                            </tr>
                          );
                        })}
                        {!loading && !audit.length && <TableMessage columns={5}>{t.logbook.noEvents}</TableMessage>}
                      </tbody></table></div>
                    {ledgerSweep?.state === "valid" && (
                      <motion.div
                        key={ledgerSweep.startedAt}
                        className="ledger-seal"
                        role="status"
                        initial={motionReduced ? { opacity: 1 } : { opacity: 0, scale: 1.6, rotate: -16 }}
                        animate={{ opacity: 1, scale: 1, rotate: -8 }}
                        transition={motionReduced ? { duration: 0 } : { type: "spring", stiffness: 300, damping: 18, delay: Math.min(audit.length, 50) * 0.055 }}
                      >
                        <span className="ledger-seal-ring" aria-hidden="true" />{t.logbook.verifiedTitle} ✓
                      </motion.div>
                    )}
                  </Card>
                </div>
              )}

            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="app-footer"><span><strong>RahatRelay</strong> · {t.nav.footerLeft}</span><span>{t.nav.footerRight}</span></footer>
      </div>

      {printModal && (
        <div className="print-modal-backdrop" id="printModalBackdrop" role="dialog" aria-modal="true" aria-label={printModal.title} onClick={(e) => { if (e.target === e.currentTarget) setPrintModal(null); }}>
          <div className="print-modal-sheet" id="printSheet">
            <div className="print-modal-actions no-print">
              <strong style={{ color: "var(--gold)" }}>{printModal.type === "sitrep" ? t.print.sitrepTitle : t.print.passTitle}</strong>
              <div className="button-row">
                <Button onClick={() => window.print()}>{t.print.printBtn}</Button>
                <Button tone="outline" onClick={() => setPrintModal(null)}>{t.print.closeBtn}</Button>
              </div>
            </div>
            {printModal.type === "sitrep" ? (
              <div className="sitrep-doc">
                <header className="sitrep-header">
                  <div>
                    <p className="sitrep-kicker">{t.print.sitrepKicker}</p>
                    <h2>{t.print.sitrepTitle}</h2>
                    <p className="sitrep-meta">{t.print.generated}: {new Date(printModal.generatedAt).toLocaleString()} · {t.print.org}: RahatRelay Community Response Desk · {t.print.preparedBy}: <strong>{auth.username} ({auth.role})</strong></p>
                  </div>
                  <div className="sitrep-flood-badge">{t.common.floodAlert} <strong>{severityLabel(severity)}</strong></div>
                </header>
                <section className="sitrep-kpis">
                  <div><span>{t.print.kpis[0]}</span><strong>{requests.length}</strong></div>
                  <div><span>{t.print.kpis[1]}</span><strong>{pendingCount + outbox.length}</strong></div>
                  <div><span>{t.print.kpis[2]}</span><strong>{assignedCount}</strong></div>
                  <div><span>{t.print.kpis[3]}</span><strong>{completedCount}</strong></div>
                  <div><span>{t.print.kpis[4]}</span><strong>{requests.filter((r) => Number(r.priorityScore || 0) >= 80 && r.status !== "COMPLETED").length}</strong></div>
                </section>
                <div className="sitrep-two-col">
                  <section>
                    <h3>{t.print.sectorDemand}</h3>
                    <table className="sitrep-table">
                      <thead><tr>{t.print.sectorCols.map((col) => <th key={col}>{col}</th>)}</tr></thead>
                      <tbody>
                        {Object.keys(t.sectors).map((sec) => {
                          const list = requests.filter((r) => String(r.area || "").toLowerCase().includes(sec.toLowerCase()));
                          return (
                            <tr key={sec}>
                              <td><strong>{sectorText(sec)}</strong></td>
                              <td>{list.filter((r) => r.status === "PENDING" || r.status === "QUEUED_OFFLINE").length}</td>
                              <td>{list.filter((r) => r.status === "ASSIGNED").length}</td>
                              <td>{list.length}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </section>
                  <section>
                    <h3>{t.print.readiness}</h3>
                    <table className="sitrep-table">
                      <tbody>
                        <tr><td>{t.print.readinessRows[0]}</td><td><strong>{freeResourceCount} / {resources.length}</strong></td></tr>
                        <tr><td>{t.print.readinessRows[1]}</td><td><strong>{foodBoxCount} {t.print.boxes}</strong></td></tr>
                        <tr><td>{t.print.readinessRows[2]}</td><td><strong>{donations.filter((d) => d.expiryStatus === "EXPIRING_SOON").reduce((s, d) => s + Number(d.remainingBoxes || 0), 0)} {t.print.boxes}</strong></td></tr>
                        <tr><td>{t.print.readinessRows[3]}</td><td><strong>{donations.filter((d) => d.expiryStatus === "EXPIRED").length} {t.print.batches}</strong></td></tr>
                      </tbody>
                    </table>
                  </section>
                </div>
                <section className="sitrep-integrity">
                  <h3>{t.print.integrity}</h3>
                  <p><strong>{t.print.auditChain}:</strong> {printModal.auditVerify?.valid ? t.print.verifiedIntact : t.print.attentionNeeded} — {printModal.auditVerify?.message} ({printModal.auditVerify?.totalRecords} {t.print.records})</p>
                  <p><strong>{t.print.slaEscalations}:</strong> {printModal.surge?.slaAlerts || 0} {t.print.activeAlerts} — {printModal.surge?.message || ""}</p>
                </section>
              </div>
            ) : (
              <div className="rescue-pass-card">
                <div className="pass-info">
                  <p className="sitrep-kicker">{t.print.passKicker}</p>
                  <h2>{t.print.passTitle}</h2>
                  <div className="pass-grid">
                    <div><span>{t.print.passFields[0]}</span><strong className="mono">{printModal.ticket.id}</strong></div>
                    <div><span>{t.print.passFields[1]}</span><strong>{sectorText(printModal.ticket.area)}</strong></div>
                    <div><span>{t.print.passFields[2]}</span><strong>{printModal.ticket.location}</strong></div>
                    <div><span>{t.print.passFields[3]}</span><strong>{printModal.ticket.assignedResourceId || t.print.pendingAssignment}</strong></div>
                    <div><span>{t.print.passFields[4]}</span><strong>{printModal.ticket.householdSize} {t.print.people}</strong></div>
                    <div><span>{t.print.passFields[5]}</span><strong>{needText(printModal.ticket.need)} · {statusText(printModal.ticket.status)}</strong></div>
                  </div>
                </div>
                <div className="pass-qr-box">
                  <div dangerouslySetInnerHTML={{ __html: printModal.qrSvg }} />
                  <code className="pass-payload">{printModal.payload}</code>
                  <span className="sitrep-meta">{t.print.verifiedQr}</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <AiDrawers open={drawer} onClose={() => setDrawer(null)} api={api} auth={auth}
        lang={lang} notify={notify} loadAll={loadAll} reduceMotion={reduceMotion} />

      {/* Toast popups disabled for a calmer, common-man UI. */}

      <CommandPalette open={commandOpen} items={paletteItems} onClose={() => setCommandOpen(false)} onSelect={handlePaletteSelect} reduceMotion={motionReduced} />
    </div>
    </MotionConfig>
  );
}
