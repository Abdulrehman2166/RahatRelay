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
  SectionTitle,
  SkeletonCard,
  SkeletonRow,
  SituationMap,
  TrendChart
} from "./components.jsx";
import { extractGpsCoords, parseSmsPayload, priorityBand, requestStatus, scoreTriage } from "./domain.js";
import { CITIZEN_I18N } from "./i18n.js";
import { buildRescuePassPayload, renderQrSvgMarkup } from "./qr.js";
import { matchVoiceCommand, parseVoiceTranscript, prefersReducedMotion, speakText } from "./voice.js";
import HeroStage from "./HeroStage.jsx";
import ScrollStory from "./ScrollStory.jsx";
import { AiDrawers, GreetingBanner, HomeHelpPage, ProviderPortalPage } from "./DualMode.jsx";
import ToastRail from "./ToastRail.jsx";
import CommandPalette from "./CommandPalette.jsx";
import { dismissToast, enqueueToast, TOAST_DEFAULT_DURATION } from "./toastRail.js";
import { buildPaletteItems } from "./commandPalette.js";
import { ChamferButton, Reveal, ScrollProgressRibbon, SignalPill, StaggerGroup, StaggerItem } from "./FuturisticUI.jsx";
import { AuditVelocitySparkline, FleetCapacityGauges, NeedsDonut, SectorPressureChart } from "./TelemetryCharts.jsx";

import floodIllustration from "./assets/images/flood-response.jpg";
import requestIllustration from "./assets/images/request-help.jpg";
import trackerIllustration from "./assets/images/track-request.jpg";
import dispatchIllustration from "./assets/images/dispatch-team.jpg";
import reliefIllustration from "./assets/images/relief-supplies.jpg";
import guideIllustration from "./assets/images/help-guide.jpg";
import accountIllustration from "./assets/images/team-account.jpg";
import auditIllustration from "./assets/images/activity-record.jpg";
import settingsIllustration from "./assets/images/display-settings.jpg";

const OUTBOX_KEY = "rahatrelay_outbox_v1";
const LAST_TICKET_KEY = "rr_last_ticket_id";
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

const PAGE_TITLES = {
  home: "Home",
  resident: "Request help",
  tracker: "Track request",
  command: "Dispatch requests",
  relief: "Food & supplies",
  homehelp: "Home help & brands",
  provider: "Provider portal",
  guide: "How to use",
  account: "Sign in / account",
  logbook: "Activity record",
  style: "Display settings"
};
const PAGE_GROUPS = [
  {
    label: "Community",
    pages: [
      ["home", "Home", "01"],
      ["resident", "Request help", "02"],
      ["tracker", "Track request", "03"]
    ]
  },
  {
    label: "Response team",
    pages: [
      ["command", "Dispatch desk", "04"],
      ["relief", "Food & supplies", "05"],
      ["logbook", "Activity record", "06"]
    ]
  },
  {
    label: "Year-round home help",
    pages: [
      ["homehelp", "Home help & brands", "07"],
      ["provider", "Provider portal", "08"]
    ]
  },
  {
    label: "Help & settings",
    pages: [
      ["guide", "How to use", "09"],
      ["account", "Team account", "10"],
      ["style", "Display settings", "11"]
    ]
  }
];
// Page-level access policy. Empty list => public page. Non-empty => the signed-in
// user must hold at least one of the listed permission codes. This mirrors the
// server-side RolePermissions policy; every API check still stays authoritative.
const PAGE_ACCESS = {
  home: [],
  resident: [],
  tracker: [],
  homehelp: [],
  guide: [],
  account: [],
  style: [],
  command: ["requests.assign"],
  relief: ["donations.claim", "donations.manage", "donations.create"],
  logbook: ["audit.read"],
  provider: ["listings.create", "home.requests.manage"]
};
const SEVERITY = {
  CALM: { label: "Calm", value: 28, floodLevel: 0 },
  WATCH: { label: "Watch", value: 50, floodLevel: 1 },
  WARNING: { label: "Flood warning", value: 72, floodLevel: 2 },
  EMERGENCY: { label: "Severe flooding", value: 90, floodLevel: 3 }
};
const INITIAL_REQUEST = {
  location: "",
  householdSize: 4,
  area: "Sector A",
  need: "RESCUE",
  medical: false,
  children: false,
  elderly: false,
  notes: ""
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

function needLabel(need) {
  return {
    RESCUE: "Rescue / safety",
    MEDICAL: "Medical help",
    FOOD: "Food / supplies",
    SHELTER: "Safe shelter"
  }[need] || need || "—";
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

function StatusBadge({ status }) {
  const tone = {
    PENDING: "coral",
    ASSIGNED: "navy",
    ENROUTE: "navy",
    COMPLETED: "green",
    QUEUED_OFFLINE: "amber",
    EXPIRED: "muted",
    REJECTED: "muted"
  }[status] || "muted";
  return <Badge tone={tone}>{requestStatus(status)}</Badge>;
}

function PageImage({ src, alt = "" }) {
  return <img className="page-illustration" src={src} alt={alt} loading="lazy" decoding="async" />;
}

export default function App() {
  const [page, setPage] = useState("home");
  const [severity, setSeverity] = useState("CALM");
  const [reduceMotion, setReduceMotion] = useState(
    () => localStorage.getItem("rr_reduce_motion") === "true"
  );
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
  const [assignRequestId, setAssignRequestId] = useState("");
  const [assignResourceId, setAssignResourceId] = useState("");
  const [assignMessage, setAssignMessage] = useState(null);
  const [recommendationMessage, setRecommendationMessage] = useState("");
  const [fontStatuses, setFontStatuses] = useState({});
  const [apiBase, setApiBase] = useState(
    () => normalizeApiBase(localStorage.getItem(API_BASE_KEY) || import.meta.env.VITE_API_BASE_URL || "")
  );
  const [backendInput, setBackendInput] = useState(
    () => normalizeApiBase(localStorage.getItem(API_BASE_KEY) || import.meta.env.VITE_API_BASE_URL || "")
  );
  const [dbHealth, setDbHealth] = useState(null);
  const [connectionNotice, setConnectionNotice] = useState(null);
  const [lang, setLang] = useState(() => (localStorage.getItem("rr_lang") === "ur" ? "ur" : "en"));
  const [routePlan, setRoutePlan] = useState(null);
  const [voiceMode, setVoiceMode] = useState(null);
  const [voiceTranscriptNote, setVoiceTranscriptNote] = useState("");
  const [printModal, setPrintModal] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const recognitionRef = useRef(null);
  const authTokenRef = useRef(auth.token);
  const requestSnapshotRef = useRef(null);
  const slaAlertRef = useRef(0);
  authTokenRef.current = auth.token;
  const systemReducedMotion = useReducedMotion();
  const motionReduced = reduceMotion || systemReducedMotion;
  const citizenDict = CITIZEN_I18N[lang] || CITIZEN_I18N.en;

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

  // Diff the freshly-loaded queue against the previous snapshot and toast real
  // state changes (new requests, assignments, completions). Never blocks SSE.
  const announceChanges = useCallback((nextRequests) => {
    const previous = requestSnapshotRef.current;
    const snapshot = new Map();
    nextRequests.forEach((request) => snapshot.set(request.id, request.status));
    if (!previous) {
      requestSnapshotRef.current = snapshot;
      return;
    }
    let newIncoming = 0;
    let assigned = 0;
    let completed = 0;
    let firstId = "";
    nextRequests.forEach((request) => {
      const before = previous.get(request.id);
      if (before === undefined) {
        if (request.status === "PENDING") {
          newIncoming += 1;
          if (!firstId) firstId = request.id;
        }
      } else if (before !== request.status) {
        if (request.status === "ASSIGNED") assigned += 1;
        else if (request.status === "COMPLETED") completed += 1;
      }
    });
    requestSnapshotRef.current = snapshot;
    if (newIncoming === 1) {
      const match = nextRequests.find((request) => request.id === firstId);
      notify(`New request ${shortId(firstId)} · ${match?.area || "field"}`, "warning", {
        title: "Incoming request",
        action: { label: "View", page: "command" }
      });
    } else if (newIncoming > 1) {
      notify(`${newIncoming} new requests received`, "warning", {
        title: "Incoming requests",
        action: { label: "View", page: "command" }
      });
    }
    if (assigned) notify(`${assigned} ticket(s) assigned to teams`, "success", { title: "Dispatch updated" });
    if (completed) notify(`${completed} ticket(s) completed`, "success", { title: "Ticket closed" });
  }, [notify]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [requestData, resourceData, donationData, auditData] = await Promise.all([
        api("/api/requests"),
        api("/api/resources"),
        api("/api/donations"),
        api("/api/audit")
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
      setLoadError("");
      announceChanges(combinedRequests);
      return combinedRequests;
    } catch (error) {
      setLoadError(`Could not load the local response desk: ${error.message}`);
      throw error;
    } finally {
      setLoading(false);
    }
  }, [api, announceChanges]);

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
          setDbHealth(health);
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
      })
      .catch(() => {
        if (!active) return;
        localStorage.removeItem("rr_token");
        setAuth({ token: "", username: "", role: "", permissions: [] });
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
    document.body.classList.toggle("reduce-motion", reduceMotion);
    localStorage.setItem("rr_reduce_motion", String(reduceMotion));
  }, [reduceMotion]);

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
    try { localStorage.setItem("rr_lang", lang); } catch {}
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
      ["Fraunces", '16px "Fraunces"', "BESbswy"],
      ["Bricolage Grotesque", '16px "Bricolage Grotesque"', "BESbswy"],
      ["Martian Mono", '16px "Martian Mono"', "0123456789"],
      ["Noto Nastaliq Urdu", '16px "Noto Nastaliq Urdu"', "اردو"]
    ];
    Promise.all(fonts.map(async ([name, query, sample]) => {
      try {
        await document.fonts.load(query, sample);
        return [name, document.fonts.check(query, sample) ? "Loaded" : "Fallback"];
      } catch {
        return [name, "Fallback"];
      }
    })).then((entries) => setFontStatuses(Object.fromEntries(entries)));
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
  const latestTicket = useMemo(() => {
    if (lastTicketId) {
      const match = requests.find((request) => request.id === lastTicketId);
      if (match) return match;
    }
    return [...requests].sort((left, right) =>
      new Date(right.createdAt) - new Date(left.createdAt)
    )[0] || null;
  }, [lastTicketId, requests]);

  // QUEUED_OFFLINE rows mirror the outbox; count them once via outbox.length.
  const pendingCount = requests.filter((request) => request.status === "PENDING").length;
  const assignedCount = requests.filter((request) => request.status === "ASSIGNED").length;
  const completedCount = requests.filter((request) => request.status === "COMPLETED").length;
  const freeResourceCount = resources.filter((resource) => resource.available).length;
  const foodBoxCount = donations.reduce((total, donation) => total + Number(donation.remainingBoxes || 0), 0);
  const totalFoodBoxes = donations.reduce(
    (total, donation) => total + Number(donation.totalBoxes || donation.remainingBoxes || 0),
    0
  );
  const dbLabel = dbHealth?.database?.label || (live ? "Connected" : "Checking DB…");

  async function saveBackendConnection(event) {
    event.preventDefault();
    const trimmed = backendInput.trim().replace(/\/+$/, "");
    if (trimmed && !/^https?:\/\/[^/\s]+/i.test(trimmed)) {
      setConnectionNotice({ tone: "error", text: "Enter a valid http:// or https:// server URL (or leave empty for built-in Vercel API)." });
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
        text: trimmed ? `Switched backend target to ${trimmed}.` : "Using built-in /api database endpoint."
      });
      notify("Backend connection target updated.");
    } catch (err) {
      setConnectionNotice({ tone: "error", text: err.message });
    }
  }

  function navigate(nextPage) {
    if (!(nextPage in PAGE_TITLES)) return;
    if (!canViewPage(nextPage)) return;
    setPage(nextPage);
  }

  function goTo(nextPage) {
    return () => navigate(nextPage);
  }

  const paletteItems = useMemo(
    () => buildPaletteItems({
      pageGroups: PAGE_GROUPS,
      canViewPage,
      requests,
      permissions: auth.permissions
    }),
    [canViewPage, requests, auth.permissions]
  );

  function handlePaletteSelect(item) {
    setCommandOpen(false);
    const target = item?.target;
    if (!target) return;
    if (target.type === "page") {
      navigate(target.page);
    } else if (target.type === "ticket") {
      setLastTicketId(target.id);
      navigate("tracker");
    } else if (target.type === "action") {
      if (target.action === "rahat-ai") setDrawer("ai");
      else if (target.action === "copilot") setDrawer("copilot");
      else if (target.action === "verify-ledger") { navigate("logbook"); verifyLedger(); }
      else if (target.action === "crisis-surge") { navigate("command"); runSurge(); }
      else if (target.action === "toggle-motion") setReduceMotion((value) => !value);
    }
  }

  function handleToastAction(toast) {
    const target = toast?.action?.page;
    if (target && canViewPage(target)) navigate(target);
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
    setLastTicketId(payload.id);
  }

  async function submitRequest(event) {
    event.preventDefault();
    const payload = {
      id: createId(),
      ...requestForm,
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
      setLastTicketId(result.request.id);
      setRequestNotice({ tone: "success", text: `Ticket created: ${result.request.id}. Priority ${result.request.priorityScore}/100.` });
      setRequestForm(INITIAL_REQUEST);
      notify("Request submitted to the local response desk.");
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
      setLastTicketId(response.request.id);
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
      } catch (error) {
        if (error.status === 409 || /duplicate request id/i.test(error.message)) synced += 1;
        else if (!isRetryableError(error)) { /* drop invalid 4xx item */ }
        else remaining.push(item);
      }
    }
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

  async function claimFood(donationId) {
    if (!canClaim) {
      navigate("account");
      notify("Sign in as a coordinator or admin to claim supplies.", "warning");
      return;
    }
    try {
      await api("/api/claim-food", {
        method: "POST",
        body: JSON.stringify({ donationId, boxes: 5 })
      });
      notify(`Claimed 5 boxes from ${donationId}.`);
      await loadAll();
    } catch (error) {
      notify(`Supply claim failed: ${error.message}`, "error");
      await loadAll();
    }
  }

  async function verifyLedger() {
    if (!canVerify) {
      navigate("account");
      notify("Sign in with ledger verification permission.", "warning");
      return;
    }
    setLedgerSweep(null);
    setAuditCheck({ state: "checking", message: "Checking the complete activity chain…" });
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
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <aside className="sidebar">
        <button className="brand-lockup" type="button" onClick={goTo("home")} aria-label="RahatRelay home">
          <span className="brand-mark">RR<span>.</span></span>
          <span className="brand-word">Rahat<span>Relay</span><small>LOCAL RESPONSE DESK</small></span>
        </button>

        <div className="tide-card">
          <div className="tide-card-head"><span>FLOOD LEVEL</span><span className="tide-pulse" /></div>
          <div className="tide-meter" role="meter" aria-label="Flood level" aria-valuemin="0" aria-valuemax="100" aria-valuenow={currentSeverity.value}>
            <motion.div
              className="tide-fill"
              animate={{ height: `${currentSeverity.value}%` }}
              transition={{ duration: reduceMotion ? 0 : 0.8 }}
            />
          </div>
          <div className="tide-readout"><strong>{currentSeverity.value}%</strong><span>{currentSeverity.label}</span></div>
        </div>

        <nav className="primary-nav" aria-label="Main navigation">
          {PAGE_GROUPS.map((group) => {
            const visiblePages = group.pages.filter(([key]) => canViewPage(key));
            if (visiblePages.length === 0) return null;
            return (
              <div className="nav-group" key={group.label}>
                <p>{group.label}</p>
                {visiblePages.map(([key, label, number]) => (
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
                    <span className="nav-index">{number}</span>
                    <span>{label}</span>
                    {key === "command" && pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}
                  </motion.button>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="sidebar-bottom">
          <div className={`sidebar-connection ${live ? "connected" : ""}`} title={dbLabel}>
            <span className="connection-dot" />
            <span>{live ? dbLabel : "Connecting DB…"}</span>
          </div>
          <button
            type="button"
            className="reduce-toggle"
            aria-pressed={reduceMotion}
            onClick={() => setReduceMotion((value) => !value)}
          >
            <span className="toggle-track"><i /></span>
            Reduce motion
          </button>
          <span className="sidebar-footnote">
            {dbHealth?.database?.persistent ? "Persistent DB active" : "Vercel / Local API"}
          </span>
        </div>
      </aside>

      <div className="workspace">
        <header className="topbar">
          <div>
            <p className="topbar-kicker">COMMUNITY FLOOD RESPONSE</p>
            <strong>{PAGE_TITLES[page]}</strong>
          </div>
          <div className="topbar-actions">
            <button type="button" className="loc-pill-btn palette-launch" onClick={() => setCommandOpen(true)} title="Open command palette (Ctrl+K)" aria-label="Open command palette">
              <span aria-hidden="true">⌕</span> Search <kbd>Ctrl K</kbd>
            </button>
            <button type="button" className="loc-pill-btn rr-ai-launch" onClick={() => setDrawer("ai")} title="Open Rahat AI companion — voice & text intake">✦ Rahat AI</button>
            <button type="button" className="loc-pill-btn rr-copilot-launch" onClick={() => setDrawer("copilot")} title="Open Coordinator Copilot — grounded desk answers">▤ Copilot</button>
            <button type="button" className="loc-pill-btn" onClick={() => setLang((v) => (v === "ur" ? "en" : "ur"))} aria-label="Toggle English or Urdu">
              {citizenDict.toggleLabel}
            </button>
            <button
              type="button"
              className={`loc-pill-btn ${voiceMode === "command" ? "voice-listening" : ""}`}
              aria-pressed={voiceMode === "command"}
              onClick={() => startSpeechCapture("command")}
              title="Hands-free voice navigation and desk commands"
            >
              <span aria-hidden="true">{voiceMode === "command" ? "◉" : "🎙"}</span>
              {voiceMode === "command" ? "Listening…" : "Voice Cmd"}
            </button>
            <span className={`network-status ${online ? "online" : "offline"}`}><i />{online ? "Online" : "Offline"}</span>
            <label className="severity-control">
              <span className="severity-icon" aria-hidden="true">≋</span>
              <span className="sr-only">Flood level</span>
              <select aria-label="Flood level" value={severity} onChange={(event) => setSeverity(event.target.value)}>
                {Object.entries(SEVERITY).map(([key, value]) => (
                  <option value={key} key={key}>{value.label}</option>
                ))}
              </select>
            </label>
            <button type="button" className={`user-chip ${isSignedIn ? "signed-in" : ""}`} onClick={goTo("account")}>
              <span className="user-avatar">{isSignedIn ? (auth.displayName || auth.username).slice(0, 1).toUpperCase() : "G"}</span>
              {isSignedIn ? `${auth.displayName || auth.username} · ${auth.role}` : "Guest"}
            </button>
            <Button tone="outline" reduceMotion={reduceMotion} onClick={goTo("account")}>
              {isSignedIn ? "Account" : "Sign in"}
            </Button>
          </div>
        </header>

        <main id="main-content" className="main-content">
          {loadError && <div className="global-error" role="alert">{loadError} <Button tone="text" onClick={() => loadAll().catch(() => {})}>Retry</Button></div>}
          <GreetingBanner
            auth={auth} lang={lang} api={api} notify={notify} loadAll={loadAll}
            onAuthUpdated={(g) => setAuth((current) => ({
              ...current, displayName: g.displayName || current.displayName,
              greeting: g.greeting || current.greeting, urduGreeting: g.urduGreeting || current.urduGreeting,
              subtitle: g.subtitle || current.subtitle, urduSubtitle: g.urduSubtitle || current.urduSubtitle
            }))}
            onNavigate={(dest) => dest === "ai" || dest === "copilot" ? setDrawer(dest) : goTo(dest)}
          />
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={page} className="page-container" {...pageAnimation}>
              {page === "home" && (
                <div className="page-content home-page">
                  <div className="demo-notice">
                    <span className="notice-icon">!</span>
                    <p><strong>Community coordination desk.</strong> RahatRelay connects neighbours, volunteers and local resources. It does not replace emergency services — if someone is in immediate danger, call your local emergency number.</p>
                  </div>

                  <HeroStage
                    pendingCount={pendingCount}
                    assignedCount={assignedCount}
                    freeResourceCount={freeResourceCount}
                    foodBoxCount={foodBoxCount}
                    auditCount={audit.length}
                    isSignedIn={isSignedIn}
                    username={auth.username}
                    live={live}
                    onNavigate={navigate}
                    onOpenVoice={() => startSpeechCapture("command")}
                    reduceMotion={reduceMotion}
                  />

                  <ScrollStory
                    auditCount={audit.length}
                    foodBoxCount={foodBoxCount}
                    onNavigate={navigate}
                    onOpenVoice={() => setDrawer("ai")}
                    reduceMotion={reduceMotion}
                  />

                  <section className="telemetry-grid" aria-label="Live operations graphs" style={{ marginTop: 24 }}>
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">LIVE TELEMETRY · AUTO-UPDATING</p><h2>Request Volume &amp; Priority Curve</h2></div>
                        <SignalPill tone={dbHealth?.mode === "java" ? "emerald" : "navy"} pulse={dbHealth?.mode === "java"}>{dbHealth?.mode === "java" ? "SSE LIVE" : "DB SYNCED"}</SignalPill>
                      </div>
                      <TrendChart requests={requests} />
                    </Card>
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">DISTRIBUTION</p><h2>Needs Breakdown</h2></div>
                        <SignalPill tone="coral">{requests.length} tickets</SignalPill>
                      </div>
                      <NeedsDonut requests={requests} reduceMotion={motionReduced} />
                    </Card>
                  </section>

                  <div className="content-grid two-to-one">
                    <Card className="story-card">
                      <SectionTitle eyebrow="THE RESPONSE FLOW" title="From first report to a recorded action." />
                      <StaggerGroup className="flow-steps">
                        {[
                          ["01", "Report", "A resident shares location, household size and needs."],
                          ["02", "Prioritize", "Visible rules help coordinators review urgent cases first."],
                          ["03", "Dispatch", "Atomic server updates prevent teams being double-booked."],
                          ["04", "Record", "A local audit trail records changes for later review."]
                        ].map(([number, title, copy]) => (
                          <StaggerItem key={number}>
                            <article className="flow-step">
                              <span>{number}</span><div><h3>{title}</h3><p>{copy}</p></div>
                            </article>
                          </StaggerItem>
                        ))}
                      </StaggerGroup>
                    </Card>
                    <Card className="activity-card">
                      <div className="card-heading"><div><p className="eyebrow">LIVE DESK</p><h2>Recent activity</h2></div><span className="live-tag"><i />{live ? "LIVE" : "LOCAL"}</span></div>
                      <div className="activity-list">
                        {audit.slice(0, 5).length ? audit.slice(0, 5).map((entry) => (
                          <div className="activity-row" key={entry.id}>
                            <span className="activity-marker" />
                            <div><strong>{entry.action}</strong><p>{entry.details || "Activity recorded"}</p></div>
                            <time>{timeLabel(entry.at)}</time>
                          </div>
                        )) : <p className="empty-copy">{loading ? "Loading recent activity…" : "No activity recorded yet."}</p>}
                      </div>
                      <Button tone="text" onClick={goTo("logbook")}>Open activity record <span aria-hidden="true">→</span></Button>
                    </Card>
                  </div>
                </div>
              )}

              {page === "resident" && (
                <div className={`page-content ${lang === "ur" ? "citizen-rtl" : ""}`} dir={citizenDict.dir}>
                  <PageHeading eyebrow={citizenDict.residentEyebrow} title={citizenDict.residentTitle} description={citizenDict.residentDesc} image={requestIllustration} />
                  <div className="content-grid form-layout">
                    <Card>
                      <div className="card-heading">
                        <div><p className="eyebrow">NEW WAYBILL</p><h2>{citizenDict.formHeading}</h2></div>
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
                        <label className="field"><span>{citizenDict.peopleLabel} <b>*</b></span><input type="number" min="1" max="30" value={requestForm.householdSize} required onChange={(event) => setRequestForm({ ...requestForm, householdSize: Number(event.target.value) })} /></label>
                        <label className="field"><span>{citizenDict.areaLabel}</span><select value={requestForm.area} onChange={(event) => setRequestForm({ ...requestForm, area: event.target.value })}>{["Sector A", "Sector B", "Sector C", "Sector D"].map((area) => <option key={area}>{area}</option>)}</select></label>
                        <label className="field field-wide"><span>{citizenDict.mainNeedLabel}</span><select value={requestForm.need} onChange={(event) => setRequestForm({ ...requestForm, need: event.target.value })}><option value="RESCUE">{citizenDict.needs.RESCUE}</option><option value="MEDICAL">{citizenDict.needs.MEDICAL}</option><option value="FOOD">{citizenDict.needs.FOOD}</option><option value="SHELTER">{citizenDict.needs.SHELTER}</option></select></label>
                        <fieldset className="field field-wide check-field">
                          <legend>{citizenDict.extraHelpLegend}</legend>
                          <label><input type="checkbox" checked={requestForm.medical} onChange={(event) => setRequestForm({ ...requestForm, medical: event.target.checked })} /><span>{citizenDict.medicalCheck}</span></label>
                          <label><input type="checkbox" checked={requestForm.children} onChange={(event) => setRequestForm({ ...requestForm, children: event.target.checked })} /><span>{citizenDict.childrenCheck}</span></label>
                          <label><input type="checkbox" checked={requestForm.elderly} onChange={(event) => setRequestForm({ ...requestForm, elderly: event.target.checked })} /><span>{citizenDict.elderlyCheck}</span></label>
                        </fieldset>
                        <label className="field field-wide"><span>{citizenDict.notesLabel} <small>{citizenDict.optionalLabel}</small></span><textarea rows="3" maxLength={400} value={requestForm.notes} placeholder={citizenDict.notesPlaceholder} onChange={(event) => setRequestForm({ ...requestForm, notes: event.target.value })} /></label>
                        <div className="triage-preview field-wide">
                          <div><span className="eyebrow">EXPLAINABLE PRIORITY ESTIMATE</span><ScoreBadge score={previewTriage.score} breakdown={previewTriage.scoreBreakdown} /></div>
                          <ul>{previewTriage.scoreBreakdown.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                          <p>Wait time adds points while the request is in the queue. The team reviews every request; this estimate does not guarantee a response time.</p>
                        </div>
                        <div className="form-footer field-wide">
                          <p className="muted small">{online ? "This sends a request to the local coordination desk." : "Offline: the request will be stored in this browser until you sync."}</p>
                          <div className="button-row">
                            <Button type="button" tone="outline" reduceMotion={reduceMotion} onClick={() => { setRequestForm(INITIAL_REQUEST); setRequestNotice(null); setVoiceTranscriptNote(""); }}>{citizenDict.clearBtn}</Button>
                            <Button type="submit" reduceMotion={reduceMotion}>{citizenDict.sendBtn} <span aria-hidden="true">→</span></Button>
                          </div>
                        </div>
                        <div className="field-wide"><Message tone={requestNotice?.tone}>{requestNotice?.text}</Message></div>
                      </form>
                    </Card>
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">YOUR WAYBILLS</p><h2>{citizenDict.recentHeading}</h2></div><Button tone="text" onClick={() => loadAll().catch(() => {})}>{citizenDict.refreshBtn}</Button></div>
                      <div className="table-scroll">
                        <table><thead><tr><th>Ticket</th><th>{citizenDict.locationCol}</th><th>{citizenDict.needCol}</th><th>{citizenDict.priorityCol}</th><th>{citizenDict.statusCol}</th></tr></thead>
                          <tbody>{requests.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8).map((request) => (
                            <tr key={request.id}><td className="mono">{shortId(request.id)}</td><td>{request.location}</td><td>{citizenDict.needs[request.need] || needLabel(request.need)}</td><td><ScoreBadge score={request.priorityScore} breakdown={request.scoreBreakdown} /></td><td><Badge tone="navy">{citizenDict.statuses[request.status] || requestStatus(request.status)}</Badge></td></tr>
                          ))}{!requests.length && <TableMessage columns={5}>{citizenDict.emptyTickets}</TableMessage>}</tbody>
                        </table>
                      </div>
                    </Card>
                  </div>
                  <Card className="sms-card">
                    <div className="card-heading"><div><p className="eyebrow">LOW-BANDWIDTH INTAKE · NO CARRIER</p><h2>SMS / USSD field intake</h2><p className="muted">Preview a compact message locally before submitting it to the intake API.</p></div><Badge tone="amber">FIELD INTAKE</Badge></div>
                    <label className="field"><span>Message <small>Up to 160 characters</small></span><textarea rows="2" maxLength={160} spellCheck="false" value={smsText} onChange={(event) => setSmsText(event.target.value)} /></label>
                    <div className={`sms-preview ${smsPreview.parsed ? "valid" : "invalid"}`} role="status" aria-live="polite">
                      {smsPreview.parsed
                        ? <>Parsed: <strong>{smsPreview.parsed.area}</strong> · {smsPreview.parsed.householdSize} people · {needLabel(smsPreview.parsed.need)} · {scoreTriage(smsPreview.parsed).score}/100</>
                        : `Cannot parse: ${smsPreview.error}`}
                    </div>
                    <div className="button-row"><Button tone="outline" onClick={() => { setSmsText(SMS_SAMPLE); setSmsNotice(null); }}>Load sample</Button><Button disabled={!smsPreview.parsed} onClick={submitSms}>Create request</Button></div>
                    <Message tone={smsNotice?.tone}>{smsNotice?.text}</Message>
                  </Card>
                </div>
              )}

              {page === "tracker" && (
                <div className={`page-content ${lang === "ur" ? "citizen-rtl" : ""}`} dir={citizenDict.dir}>
                  <PageHeading eyebrow={citizenDict.trackerEyebrow} title={citizenDict.trackerTitle} description={citizenDict.trackerDesc} image={trackerIllustration} />
                  <Card className="tracker-card">
                    {!currentTicket ? (
                      <div className="empty-panel"><span className="empty-emblem">RR</span><h2>{citizenDict.trackerEmptyTitle}</h2><p>{citizenDict.trackerEmptyCopy}</p><Button onClick={goTo("resident")}>{citizenDict.requestHelpCta}</Button></div>
                    ) : (
                      <>
                        <div className="waybill-head"><div><span className="eyebrow">{citizenDict.ticketLabel}</span><strong className="waybill-id">{currentTicket.id}</strong></div><Badge tone="navy">{citizenDict.statuses[currentTicket.status] || requestStatus(currentTicket.status)}</Badge></div>
                        <div className="waybill-facts">
                          <div><span>{citizenDict.locationCol}</span><strong>{currentTicket.location}</strong></div>
                          <div><span>{citizenDict.needCol}</span><strong>{citizenDict.needs[currentTicket.need] || needLabel(currentTicket.need)}</strong></div>
                          <div><span>{citizenDict.priorityCol}</span><ScoreBadge score={currentTicket.priorityScore} breakdown={currentTicket.scoreBreakdown} /></div>
                          <div><span>{citizenDict.statusCol}</span><strong>{citizenDict.statuses[currentTicket.status] || requestStatus(currentTicket.status)}</strong></div>
                          <div><span>{citizenDict.assignedTeamCol}</span><strong>{currentTicket.assignedResourceId || "—"}</strong></div>
                        </div>
                        <div className="tracker-steps">
                          {citizenDict.steps.map((label, index) => (
                            <div className={`tracker-step ${!isTerminalClosed && index < currentStep ? "done" : ""} ${!isTerminalClosed && index === currentStep ? "current" : ""}`} key={label}>
                              <span>{!isTerminalClosed && index < currentStep ? "✓" : `0${index + 1}`}</span><strong>{label}</strong>
                            </div>
                          ))}
                        </div>
                        <p className="muted">{currentTicket.notes || "No additional notes."}</p>
                        {(() => {
                          const gps = extractGpsCoords(`${currentTicket.location || ""} ${currentTicket.notes || ""}`);
                          return (
                            <div className="button-row">
                              <Button tone="outline" onClick={() => loadAll().catch(() => {})}>{citizenDict.refreshBtn}</Button>
                              <Button tone="glass" onClick={() => openRescuePass(currentTicket)}>{citizenDict.viewPassBtn}</Button>
                              {gps && (
                                <a
                                  className="button button-glass"
                                  href={`https://www.openstreetmap.org/?mlat=${gps.lat}&mlon=${gps.lng}#map=16/${gps.lat}/${gps.lng}`}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  Open pinned GPS ({gps.lat.toFixed(4)}, {gps.lng.toFixed(4)}) ↗
                                </a>
                              )}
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
                  <PageHeading eyebrow="RESPONSE TEAM" title="Dispatch requests with confidence." description="Review explainable priorities, check your available fleet, and record a safe assignment." image={dispatchIllustration}>
                    <div className="button-row heading-actions">
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} onClick={loadSampleScenario}>Add sample requests</ChamferButton>
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} aria-pressed={!online} onClick={() => setOnline((value) => !value)}>{online ? "Go offline" : "Go online"}</ChamferButton>
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} badge={outbox.length} onClick={syncOutbox}>Sync outbox</ChamferButton>
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} onClick={exportCsv}>Export CSV</ChamferButton>
                      <ChamferButton variant="primary" size="sm" reduceMotion={motionReduced} disabled={!canAssign && !canVerify} onClick={openSitrep}>Generate SITREP</ChamferButton>
                    </div>
                  </PageHeading>

                  <div className="metric-grid compact-grid">
                    <Metric label="Total tickets" value={requests.length} detail="in local queue" reduceMotion={motionReduced} />
                    <Metric label="Pending" value={pendingCount} detail="awaiting a team" accent reduceMotion={motionReduced} />
                    <Metric label="Critical (≥80)" value={requests.filter((r) => Number(r.priorityScore || 0) >= 80 && r.status !== "COMPLETED").length} detail="highest triage band" reduceMotion={motionReduced} />
                    <Metric label="Assigned" value={assignedCount} detail="in progress" reduceMotion={motionReduced} />
                    <Metric label="Completed" value={completedCount} detail="closed tickets" reduceMotion={motionReduced} />
                    <Metric label="Units ready" value={freeResourceCount} detail={`of ${resources.length} units`} reduceMotion={motionReduced} />
                    <Metric label="Food boxes" value={foodBoxCount} detail="remaining stock" reduceMotion={motionReduced} />
                    <Metric label="Offline outbox" value={outbox.length} detail="waiting to sync" reduceMotion={motionReduced} />
                  </div>

                  <section className="telemetry-grid compact-telemetry" aria-label="Sector pressure and readiness gauges">
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">LIVE ZONE LOAD</p><h2>Sector Pressure &amp; Critical Load</h2></div>
                        <SignalPill tone="navy">SEV{currentSeverity.floodLevel} overlay</SignalPill>
                      </div>
                      <SectorPressureChart requests={requests} severity={currentSeverity.floodLevel} reduceMotion={motionReduced} />
                    </Card>
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">INSTRUMENT PANEL</p><h2>Fleet &amp; Supply Readiness</h2></div>
                        <SignalPill tone="emerald" pulse>Real-time</SignalPill>
                      </div>
                      <FleetCapacityGauges resources={resources} donations={donations} reduceMotion={motionReduced} />
                    </Card>
                  </section>

                  <Card className="surge-card">
                    <div className="surge-copy"><p className="eyebrow">TRAINING &amp; LOAD TESTING</p><h2>Crisis surge drill</h2><p>Replays a realistic wave of varied requests over about 15 seconds so coordinators can rehearse. Existing records are kept.</p></div>
                    <div className="surge-controls">
                      <Button tone="coral" disabled={!canRunSurge || Boolean(surgeStatus?.active)} onClick={runSurge}>{surgeStatus?.active ? "Surge running…" : "Run Crisis Surge"}</Button>
                      {!canRunSurge && <span className="muted small">Coordinator/Admin permission required</span>}
                    </div>
                    <div className={`surge-status ${surgeStatus?.slaAlerts ? "is-alert" : surgeStatus?.active ? "is-running" : ""}`} role="status" aria-live="polite">
                      {surgeMessage || (surgeStatus
                        ? `${surgeStatus.message} (${surgeStatus.submitted}/${surgeStatus.planned} added; ${surgeStatus.slaAlerts} SLA alerts)`
                        : canRunSurge ? "Ready — no surge is running." : "Sign in with coordinator permission to run this drill.")}
                    </div>
                  </Card>

                  <Card className="map-card">
                    <div className="card-heading"><div><p className="eyebrow">SCHEMATIC · NOT GPS</p><h2>Zone situation map</h2><p className="muted">Pins update with the local request queue. Flood selector highlights low-lying sectors.</p></div><Badge tone={live ? "green" : "amber"}>{live ? "LIVE UPDATES" : "LOCAL VIEW"}</Badge></div>
                    <SituationMap requests={requests} resources={resources} severity={severity} routePlan={routePlan} reduceMotion={motionReduced} />
                  </Card>

                  <div className="content-grid dispatch-grid">
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">SORTED BY EXPLAINABLE SCORE</p><h2>Priority queue</h2></div><select className="compact-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="ALL">All statuses</option><option value="PENDING">Pending</option><option value="ASSIGNED">Assigned</option><option value="COMPLETED">Completed</option><option value="QUEUED_OFFLINE">Queued offline</option><option value="EXPIRED">Expired</option><option value="REJECTED">Rejected</option></select></div>
                      <div className="table-scroll">
                        <table><thead><tr><th>Score</th><th>Ticket</th><th>Area</th><th>Location</th><th>Need</th><th>People</th><th>Status</th><th>Action</th></tr></thead>
                          <tbody>
                            {loading && !filteredRequests.length && <SkeletonRow columns={8} rows={5} />}
                            {filteredRequests.map((request) => (
                              <motion.tr
                                key={request.id}
                                layout={!motionReduced}
                                className={assignRequestId === request.id ? "selected-row" : ""}
                                transition={{ type: "spring", stiffness: 380, damping: 32 }}
                              >
                                <td><ScoreBadge score={request.priorityScore} breakdown={request.scoreBreakdown} /></td>
                                <td className="mono"><button type="button" className="select-ticket" disabled={request.status !== "PENDING"} aria-pressed={assignRequestId === request.id} aria-label={`Select ticket ${shortId(request.id)} for assignment`} onClick={() => setAssignRequestId(request.id)}>{shortId(request.id)}</button></td>
                                <td>{request.area || "—"}</td>
                                <td>{request.location}</td>
                                <td>{needLabel(request.need)}</td>
                                <td>{request.householdSize}</td>
                                <td><StatusBadge status={request.status} /></td>
                                <td>{request.status === "ASSIGNED" ? <div className="button-row"><Button tone="text" onClick={() => openRescuePass(request)}>Rescue Pass</Button><Button tone="outline" disabled={!canAssign || busy[`complete:${request.id}`]} onClick={() => runBusy(`complete:${request.id}`, () => completeRequest(request.id))}>{busy[`complete:${request.id}`] ? <><span className="btn-spinner" aria-hidden="true" />Completing…</> : "Complete"}</Button></div> : "—"}</td>
                              </motion.tr>
                            ))}
                            {!loading && !filteredRequests.length && <TableMessage columns={8}>No requests match this filter.</TableMessage>}
                          </tbody>
                        </table>
                      </div>
                    </Card>

                    <Card className="assign-card">
                      <div className="card-heading"><div><p className="eyebrow">PROTECTED ACTION</p><h2>Assign a response</h2></div><Badge tone={canAssign ? "green" : "amber"}>{canAssign ? auth.role : "SIGN IN"}</Badge></div>
                      <label className="field"><span>Pending request</span><select value={assignRequestId} onChange={(event) => setAssignRequestId(event.target.value)}><option value="">Choose a request</option>{pendingRequests.map((request) => <option value={request.id} key={request.id}>{shortId(request.id)} · {request.area} · {needLabel(request.need)} · {request.priorityScore}</option>)}</select></label>
                      <label className="field"><span>Available team</span><select value={assignResourceId} onChange={(event) => setAssignResourceId(event.target.value)}><option value="">Choose a team</option>{availableResources.map((resource) => <option value={resource.id} key={resource.id}>{resource.name} · {resource.type} · {resource.area}</option>)}</select></label>
                      <label className="field"><span>Signed-in actor (server-enforced)</span><input value={isSignedIn ? `${auth.username} (${auth.role})` : "Not signed in"} readOnly /></label>
                      <div className="recommendation-box"><span className="eyebrow">RECOMMENDED TEAM</span><p>{recommendationMessage || "Choose a pending ticket to find the best available match."}</p><Button tone="outline" disabled={!canAssign || !assignRequestId || busy.recommend} onClick={() => runBusy("recommend", () => recommendAndAssign())}>{busy.recommend ? <><span className="btn-spinner" aria-hidden="true" />Recommending…</> : "Recommend & assign"}</Button></div>
                      <Button disabled={!canAssign || busy.assign} onClick={() => runBusy("assign", () => assignSelected())}>{busy.assign ? <><span className="btn-spinner" aria-hidden="true" />Assigning…</> : (canAssign ? "Assign selected team" : "Sign in to assign")}</Button>
                      <Message tone={assignMessage?.tone}>{assignMessage?.text}</Message>
                      <div className="fleet-list"><div className="card-heading"><h3>Fleet / resources</h3><span className="muted small">{freeResourceCount}/{resources.length} available</span></div>
                        {resources.map((resource) => <div className="fleet-row" key={resource.id}><span className={`fleet-icon ${resource.available ? "free" : ""}`}>{resource.type === "BOAT" ? "B" : resource.type === "MEDICAL_TEAM" ? "M" : "T"}</span><div><strong>{resource.name}</strong><small>{resource.id} · {resource.type} · {resource.area}</small></div><Badge tone={resource.available ? "green" : "muted"}>{resource.available ? "Available" : "In use"}</Badge></div>)}
                      </div>
                    </Card>
                  </div>
                </div>
              )}

              {page === "relief" && (
                <div className="page-content">
                  <PageHeading eyebrow="FOOD & SUPPLIES" title="See what is available to share." description="Authorized relief teams can record a handout and check what remains." image={reliefIllustration} />
                  <div className="content-grid two-to-one">
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">LOCAL INVENTORY</p><h2>Food boxes and donations</h2></div><Badge tone={canClaim ? "green" : "amber"}>{canClaim ? "TEAM ACCESS" : "VIEW ONLY"}</Badge></div>
                      <div className="table-scroll"><table><thead><tr><th>Donation</th><th>Donor</th><th>Category</th><th>Remaining</th><th>Expiry / Cold-Chain</th><th>Action</th></tr></thead>
                        <tbody>
                          {loading && !donations.length && <SkeletonRow columns={6} rows={4} />}
                          {donations.map((donation) => {
                          const exp = donation.expiryStatus || "OK";
                          const isExpired = exp === "EXPIRED";
                          const expTone = exp === "EXPIRING_SOON" ? "soon" : isExpired ? "expired" : "ok";
                          const total = Number(donation.totalBoxes || donation.remainingBoxes) || 1;
                          const stockRatio = Math.max(0, Math.min(1, Number(donation.remainingBoxes) / total));
                          return (
                            <tr key={donation.id} className={isExpired ? "row-expired" : ""}>
                              <td className="mono">{donation.id}</td>
                              <td>{donation.donorName}</td>
                              <td>{donation.category}</td>
                              <td>
                                <strong>{donation.remainingBoxes}</strong>
                                <span className="stock-bar-track" aria-hidden="true"><motion.i className="stock-bar-fill" style={{ transformOrigin: "left" }} animate={{ scaleX: stockRatio }} transition={motionReduced ? { duration: 0 } : { type: "spring", stiffness: 220, damping: 30 }} /></span>
                              </td>
                              <td><span className={`expiry-pill ${expTone}`}>{exp === "EXPIRING_SOON" ? "EXPIRING SOON" : exp} · {donation.remainingLabel || "Active"}</span></td>
                              <td><Button tone="outline" disabled={!canClaim || isExpired || Number(donation.remainingBoxes) < 5 || busy[`claim:${donation.id}`]} title={isExpired ? "Expired batch — cannot be claimed" : ""} onClick={() => runBusy(`claim:${donation.id}`, () => claimFood(donation.id))}>{busy[`claim:${donation.id}`] ? <><span className="btn-spinner" aria-hidden="true" />Claiming…</> : isExpired ? "Expired" : "Claim 5"}</Button></td>
                            </tr>
                          );
                        })}
                          {!loading && !donations.length && <TableMessage columns={6}>No supplies have been recorded yet.</TableMessage>}
                        </tbody>
                      </table></div>
                      {!canClaim && <Message tone="warning">Sign in as a coordinator or admin to claim supplies. Stock is checked atomically by the server.</Message>}
                    </Card>
                    <Card><p className="eyebrow">SAFE STOCK CONTROL</p><h2>Every handout is accounted for.</h2><p className="muted">A claim reduces stock only when enough boxes remain. Concurrent requests cannot over-claim the same donation.</p><div className="supply-stat"><strong>{foodBoxCount}</strong><span>boxes currently available</span></div><Button tone="outline" onClick={goTo("logbook")}>Review activity record</Button></Card>
                  </div>
                </div>
              )}

              {page === "homehelp" && (
                <HomeHelpPage api={api} auth={auth} lang={lang} notify={notify} loadAll={loadAll} />
              )}

              {page === "provider" && (
                <ProviderPortalPage api={api} auth={auth} hasPermission={hasPermission} notify={notify} loadAll={loadAll} />
              )}

              {page === "guide" && (
                <div className="page-content">
                  <PageHeading eyebrow="HELP & GUIDANCE" title="A clear guide for every role." description="Choose the task you want. Community members can request help without signing in." image={guideIllustration} />
                  <div className="content-grid guide-grid">
                    <Card><p className="eyebrow">START HERE</p><h2>What would you like to do?</h2><GuideAccordion reduceMotion={reduceMotion} /></Card>
                    <Card className="demo-script"><p className="eyebrow">QUICK WALKTHROUGH</p><h2>Three-minute walkthrough</h2><ol className="numbered-list"><li><strong>Explain the problem.</strong> Show how scattered reports can cause duplicate dispatches.</li><li><strong>Submit a request.</strong> Point out its score reasons and tracking ticket.</li><li><strong>Show the live desk.</strong> Sign in as <code>coord</code>, then run the crisis surge drill.</li><li><strong>Recommend and assign.</strong> Explain how the match fits the request.</li><li><strong>Verify the logbook.</strong> Finish by showing the tamper-evident audit chain.</li></ol><p className="muted small">This runs against your local coordination desk.</p></Card>
                  </div>
                  <div className="feature-grid guide-feature-grid">
                    <Card><span className="feature-number">01</span><h3>Offline-ready</h3><p>Requests keep their UUID in the browser outbox until a sync can be made.</p></Card>
                    <Card><span className="feature-number">02</span><h3>Server-checked roles</h3><p>Staff controls are protected by Java API permission checks, not just hidden buttons.</p></Card>
                    <Card><span className="feature-number">03</span><h3>Explainable priority</h3><p>Every score shows the visible factors that helped move a request up the queue.</p></Card>
                  </div>
                </div>
              )}

              {page === "account" && (
                <div className="page-content">
                  <PageHeading eyebrow="RAHATRELAY IDENTITY" title="Sign in or create your account." description="Residents and volunteers can register instantly and are greeted by name in English or Urdu. Staff accounts unlock authorized tools." image={accountIllustration} />
                  <div className="content-grid two-col">
                    <Card className="rr-auth-shell">
                      <div className="card-heading"><div><p className="eyebrow">YOUR RELIEF &amp; HOME-HELP ACCOUNT</p><h2>Welcome to RahatRelay</h2></div><Badge tone={isSignedIn ? "green" : "muted"}>{isSignedIn ? auth.role : "GUEST"}</Badge></div>
                      <div className="rr-auth-tabs" role="tablist" aria-label="Account access">
                        <button type="button" role="tab" aria-selected={authTab === "signin"} className={`rr-auth-tab ${authTab === "signin" ? "active" : ""}`} onClick={() => setAuthTab("signin")}>Sign In</button>
                        <button type="button" role="tab" aria-selected={authTab === "register"} className={`rr-auth-tab ${authTab === "register" ? "active" : ""}`} onClick={() => setAuthTab("register")}>Create Account</button>
                      </div>
                      {welcome && (
                        <div className="rr-welcome-banner" role="status" aria-live="polite">
                          <span className="rr-welcome-glyph">✦</span>
                          <div><strong dir={lang === "ur" ? "rtl" : "ltr"}>{lang === "ur" ? welcome.urduGreeting || welcome.greeting : welcome.greeting}</strong><p dir={lang === "ur" ? "rtl" : "ltr"}>{lang === "ur" ? welcome.urduSubtitle || welcome.subtitle : welcome.subtitle}</p></div>
                        </div>
                      )}
                      {authTab === "signin" ? (
                        <form className="form-grid rr-auth-form" onSubmit={submitLogin} noValidate>
                          <label className="field field-wide"><span>Username</span><input autoComplete="username" value={loginForm.username} placeholder="e.g. coord" onChange={(event) => setLoginForm({ ...loginForm, username: event.target.value })} /></label>
                          <label className="field field-wide"><span>Password</span><span className="rr-pass-wrap"><input type={showLoginPass ? "text" : "password"} autoComplete="current-password" value={loginForm.password} placeholder="Enter password" onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })} /><button type="button" className="rr-pass-toggle" aria-label={showLoginPass ? "Hide password" : "Show password"} onClick={() => setShowLoginPass((v) => !v)}>{showLoginPass ? "🙈" : "👁"}</button></span></label>
                          <div className="field-wide button-row"><Button type="submit">Sign in</Button><Button type="button" tone="outline" onClick={logout}>Sign out</Button></div>
                          <div className="field-wide"><Message tone={loginNotice?.tone}>{loginNotice?.text}</Message></div>
                        </form>
                      ) : (
                        <form className="form-grid rr-auth-form" onSubmit={submitRegister} noValidate>
                          <label className="field field-wide"><span>Full name <b>*</b></span><input autoComplete="name" value={regForm.fullName} placeholder="e.g. Ayesha Khan" maxLength={80} onChange={(event) => setRegForm({ ...regForm, fullName: event.target.value })} />{regErrors.fullName && <small className="rr-field-error">{regErrors.fullName}</small>}</label>
                          <div className="field field-wide rr-reg-split">
                            <label className="field"><span>Username <b>*</b></span><input autoComplete="username" value={regForm.username} placeholder="3–32 letters/digits" maxLength={32} onChange={(event) => setRegForm({ ...regForm, username: event.target.value })} />{regErrors.username && <small className="rr-field-error">{regErrors.username}</small>}</label>
                            <label className="field"><span>Phone <small>(optional)</small></span><input autoComplete="tel" value={regForm.phone} placeholder="+923001234567" maxLength={20} onChange={(event) => setRegForm({ ...regForm, phone: event.target.value })} />{regErrors.phone && <small className="rr-field-error">{regErrors.phone}</small>}</label>
                          </div>
                          <div className="field field-wide rr-reg-split">
                            <label className="field"><span>Password <b>*</b></span><span className="rr-pass-wrap"><input type={showRegPass ? "text" : "password"} autoComplete="new-password" value={regForm.password} placeholder="At least 8 characters" onChange={(event) => setRegForm({ ...regForm, password: event.target.value })} /><button type="button" className="rr-pass-toggle" aria-label={showRegPass ? "Hide password" : "Show password"} onClick={() => setShowRegPass((v) => !v)}>{showRegPass ? "🙈" : "👁"}</button></span>{regErrors.password && <small className="rr-field-error">{regErrors.password}</small>}</label>
                            <label className="field"><span>Confirm password <b>*</b></span><input type="password" autoComplete="new-password" value={regForm.confirm} placeholder="Repeat password" onChange={(event) => setRegForm({ ...regForm, confirm: event.target.value })} />{regErrors.confirm && <small className="rr-field-error">{regErrors.confirm}</small>}</label>
                          </div>
                          <label className="field field-wide"><span>Account type</span><select value={regForm.role} onChange={(event) => setRegForm({ ...regForm, role: event.target.value })}><option value="RESIDENT">Resident — request flood &amp; home help</option><option value="VOLUNTEER">Volunteer — join community response</option></select><small>Coordinator and Admin accounts are assigned by an administrator only.</small></label>
                          <div className="field-wide"><Button type="submit">Create account</Button></div>
                          <div className="field-wide"><Message tone={regNotice?.tone}>{regNotice?.text}</Message></div>
                        </form>
                      )}
                      <div className="demo-credentials"><strong>Starter accounts</strong><span><code>admin</code> / <code>admin123</code></span><span><code>coord</code> / <code>coord123</code></span><span><code>volunteer</code> / <code>vol123</code></span></div>
                    </Card>
                    <Card>
                      <p className="eyebrow">CURRENT SESSION</p><h2>{isSignedIn ? `Welcome, ${auth.displayName || auth.username}` : "You are browsing as a guest."}</h2>
                      <div className="session-facts"><div><span>Status</span><strong>{isSignedIn ? "Signed in" : "Not signed in"}</strong></div><div><span>Role</span><strong>{auth.role || "—"}</strong></div><div><span>Permissions</span><strong>{auth.permissions.length ? auth.permissions.join(", ") : "Submit requests, view public dashboard"}</strong></div></div>
                      <div className="role-explainer"><h3>Access depends on your role</h3><p><strong>Guest</strong> can submit and track a request.</p><p><strong>Coordinator</strong> can assign resources and claim supplies.</p><p><strong>Admin</strong> can run crisis drills and use protected audit tools.</p><p>Permissions are verified server-side at the API boundary for every protected action.</p></div>
                    </Card>
                  </div>

                  <Card>
                    <div className="card-heading">
                      <div><p className="eyebrow">DATABASE &amp; API CONNECTION</p><h2>Connected storage backend</h2></div>
                      <Badge tone={dbHealth?.database?.persistent ? "green" : "amber"}>
                        {dbHealth?.database?.label || (live ? "Connected" : "Offline")}
                      </Badge>
                    </div>
                    <div className="session-facts">
                      <div><span>API mode</span><strong>{dbHealth?.mode === "java" ? "Java 21 HTTP Server" : "Vercel Serverless API"}</strong></div>
                      <div><span>Database driver</span><strong>{dbHealth?.database?.driver || "checking…"}</strong></div>
                      <div><span>Persistence</span><strong>{dbHealth?.database?.persistent ? "Permanent database" : "Temporary /tmp SQLite (add DATABASE_URL or TURSO_DATABASE_URL in Vercel for permanent storage)"}</strong></div>
                    </div>
                    <form className="form-grid" onSubmit={saveBackendConnection}>
                      <label className="field field-wide">
                        <span>Optional external Java server URL <small>Leave blank to use built-in /api + database</small></span>
                        <input
                          value={backendInput}
                          placeholder="https://your-java-backend.onrender.com (leave blank for default)"
                          onChange={(event) => setBackendInput(event.target.value)}
                        />
                      </label>
                      <div className="field-wide button-row">
                        <Button type="submit">Apply endpoint</Button>
                        <Button type="button" tone="outline" onClick={() => { setBackendInput(""); localStorage.removeItem(API_BASE_KEY); localStorage.removeItem("rr_token"); setAuth({ token: "", username: "", role: "", permissions: [] }); setApiBase(""); setConnectionNotice({ tone: "success", text: "Reset to built-in /api endpoint." }); }}>Use default /api</Button>
                      </div>
                      <div className="field-wide"><Message tone={connectionNotice?.tone}>{connectionNotice?.text}</Message></div>
                    </form>
                  </Card>
                </div>
              )}

              {page === "logbook" && (
                <div className="page-content">
                  <PageHeading eyebrow="TEAM ACTIVITY" title="A clear record of what happened." description="Review response actions and verify that the audit chain is intact." image={auditIllustration}>
                    <div className="button-row heading-actions">
                      <ChamferButton variant="ghost" size="sm" reduceMotion={motionReduced} onClick={() => loadAll().catch(() => {})}>Refresh log</ChamferButton>
                      <ChamferButton variant="primary" size="sm" reduceMotion={motionReduced} disabled={!canVerify} onClick={verifyLedger}>Verify ledger integrity</ChamferButton>
                    </div>
                  </PageHeading>
                  {auditCheck && <div className={`verification-banner ${auditCheck.state}`} role="status" aria-live="polite"><span>{auditCheck.state === "valid" ? "✓" : auditCheck.state === "checking" ? "…" : "!"}</span><div><strong>{auditCheck.state === "valid" ? "Ledger verified" : auditCheck.state === "checking" ? "Verifying ledger" : "Verification needs attention"}</strong><p>{auditCheck.message}</p></div></div>}
                  {!canVerify && <Message tone="warning">Sign in with audit verification permission to run the full-chain check.</Message>}
                  <Card>
                    <div className="card-heading"><div><p className="eyebrow">TAMPER-EVIDENT ACTIVITY</p><h2>Activity record</h2></div><SignalPill tone="navy">{audit.length} entries</SignalPill></div>
                    <div className="audit-velocity-row">
                      <AuditVelocitySparkline audit={audit} reduceMotion={motionReduced} />
                    </div>
                    <div className="table-scroll"><table><thead><tr><th aria-label="Integrity" /><th>Time</th><th>Actor</th><th>Action</th><th>Details</th></tr></thead>
                      <tbody>
                        {loading && !audit.length && <SkeletonRow columns={5} rows={6} />}
                        {audit.slice(0, 50).map((entry, index) => {
                          const verified = ledgerSweep?.state === "valid";
                          const broken = ledgerSweep?.state === "invalid" && ledgerSweep.brokenAtId === entry.id;
                          return (
                            <tr
                              key={`${entry.id}-${ledgerSweep?.startedAt || 0}`}
                              className={`audit-row ${verified ? "row-verified" : ""} ${broken ? "row-broken" : ""}`.trim()}
                            >
                              <td className="audit-scan-cell"><span className="audit-scan-dot" style={{ animationDelay: motionReduced ? "0ms" : `${Math.min(index, 50) * 55}ms` }} /></td>
                              <td className="mono">{timeLabel(entry.at)}</td>
                              <td>{entry.actor}</td>
                              <td><strong>{entry.action}</strong></td>
                              <td>{entry.details || "—"}</td>
                            </tr>
                          );
                        })}
                        {!loading && !audit.length && <TableMessage columns={5}>No audit events have been recorded yet.</TableMessage>}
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
                        <span className="ledger-seal-ring" aria-hidden="true" />SHA-256 Verified ✓
                      </motion.div>
                    )}
                  </Card>
                </div>
              )}

              {page === "style" && (
                <div className="page-content">
                  <PageHeading eyebrow="DISPLAY SETTINGS" title="A calmer interface for busy moments." description="Adjust motion and preview the local typography, palette and interactive components." image={settingsIllustration} />
                  <div className="content-grid two-col">
                    <Card>
                      <p className="eyebrow">LOCAL TYPE SYSTEM</p><h2>Bundled fonts, no CDN.</h2>
                      <div className="font-list">{["Fraunces", "Bricolage Grotesque", "Martian Mono", "Noto Nastaliq Urdu"].map((name) => <div className="font-row" key={name}><span>{name}</span><Badge tone={fontStatuses[name] === "Loaded" ? "green" : "amber"}>{fontStatuses[name] || "Checking…"}</Badge></div>)}</div>
                      <div className="type-samples"><span className="sample-display">Shelter starts with a signal.</span><span className="sample-body">Clear field instructions in Bricolage Grotesque.</span><span className="sample-code">RR · SECTOR A · QUEUE 03</span><span className="sample-urdu" dir="rtl">اردو نمونہ — امدادی درخواست</span></div>
                    </Card>
                    <Card>
                      <p className="eyebrow">MOTION & COMPONENTS</p><h2>Soft, purposeful movement.</h2>
                      <p className="muted">Navigation, buttons and cards use small transitions. The reduce-motion switch also respects the system preference.</p>
                      <div className="component-demo"><div className="button-row"><Button reduceMotion={reduceMotion}>Coral action</Button><Button tone="outline" reduceMotion={reduceMotion}>Glass outline</Button><Button tone="text" reduceMotion={reduceMotion}>Quiet action</Button></div><div className="button-row"><StatusBadge status="PENDING" /><StatusBadge status="ASSIGNED" /><StatusBadge status="COMPLETED" /></div><div className="mini-waybill"><span>WAYBILL · RR-1024</span><strong>Sector A · Medical · 6 people</strong></div></div>
                    </Card>
                  </div>
                  <Card className="palette-card"><div><p className="eyebrow">COLOR TOKENS</p><h2>Navy · sand · coral</h2></div><div className="palette-swatches"><div><i className="swatch navy" /><span>Navy<code>#061124</code></span></div><div><i className="swatch cream" /><span>Sand<code>#EAD6B7</code></span></div><div><i className="swatch coral" /><span>Coral<code>#FF7A68</code></span></div></div><div className="button-row"><Button tone="outline" aria-pressed={reduceMotion} onClick={() => setReduceMotion((value) => !value)}>{reduceMotion ? "Enable animations" : "Reduce animations"}</Button></div></Card>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="app-footer"><span><strong>RahatRelay</strong> · Local flood-help &amp; home-service coordination</span><span>Community-run · Verify before dispatch</span></footer>
      </div>

      {printModal && (
        <div className="print-modal-backdrop" id="printModalBackdrop" role="dialog" aria-modal="true" aria-label={printModal.title} onClick={(e) => { if (e.target === e.currentTarget) setPrintModal(null); }}>
          <div className="print-modal-sheet" id="printSheet">
            <div className="print-modal-actions no-print">
              <strong style={{ color: "var(--gold)" }}>{printModal.title}</strong>
              <div className="button-row">
                <Button onClick={() => window.print()}>Print / Save as PDF</Button>
                <Button tone="outline" onClick={() => setPrintModal(null)}>Close</Button>
              </div>
            </div>
            {printModal.type === "sitrep" ? (
              <div className="sitrep-doc">
                <header className="sitrep-header">
                  <div>
                    <p className="sitrep-kicker">RAHATRELAY EMERGENCY OPERATIONS SITREP</p>
                    <h2>Flood Response Situation Report</h2>
                    <p className="sitrep-meta">Generated: {new Date(printModal.generatedAt).toLocaleString()} · Org: RahatRelay Community Response Desk · Prepared by: <strong>{auth.username} ({auth.role})</strong></p>
                  </div>
                  <div className="sitrep-flood-badge">Flood Alert: <strong>{currentSeverity.label}</strong></div>
                </header>
                <section className="sitrep-kpis">
                  <div><span>Total Tickets</span><strong>{requests.length}</strong></div>
                  <div><span>Pending / Queued</span><strong>{pendingCount + outbox.length}</strong></div>
                  <div><span>Assigned</span><strong>{assignedCount}</strong></div>
                  <div><span>Completed</span><strong>{completedCount}</strong></div>
                  <div><span>Critical (≥80)</span><strong>{requests.filter((r) => Number(r.priorityScore || 0) >= 80 && r.status !== "COMPLETED").length}</strong></div>
                </section>
                <div className="sitrep-two-col">
                  <section>
                    <h3>Sector Demand Breakdown</h3>
                    <table className="sitrep-table">
                      <thead><tr><th>Sector</th><th>Pending</th><th>Assigned</th><th>Total</th></tr></thead>
                      <tbody>
                        {["Sector A", "Sector B", "Sector C", "Sector D"].map((sec) => {
                          const list = requests.filter((r) => String(r.area || "").toLowerCase().includes(sec.toLowerCase()));
                          return (
                            <tr key={sec}>
                              <td><strong>{sec}</strong></td>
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
                    <h3>Fleet &amp; Relief Readiness</h3>
                    <table className="sitrep-table">
                      <tbody>
                        <tr><td>Units Available / Total</td><td><strong>{freeResourceCount} / {resources.length}</strong></td></tr>
                        <tr><td>Edible Boxes Remaining</td><td><strong>{foodBoxCount} boxes</strong></td></tr>
                        <tr><td>Expiring Soon (≤ 2h)</td><td><strong>{donations.filter((d) => d.expiryStatus === "EXPIRING_SOON").reduce((s, d) => s + Number(d.remainingBoxes || 0), 0)} boxes</strong></td></tr>
                        <tr><td>Expired Batches Locked</td><td><strong>{donations.filter((d) => d.expiryStatus === "EXPIRED").length} batch(es)</strong></td></tr>
                      </tbody>
                    </table>
                  </section>
                </div>
                <section className="sitrep-integrity">
                  <h3>SHA-256 Audit Ledger &amp; SLA Status</h3>
                  <p><strong>Audit Chain:</strong> {printModal.auditVerify?.valid ? "VERIFIED INTACT" : "ATTENTION NEEDED"} — {printModal.auditVerify?.message} ({printModal.auditVerify?.totalRecords} records)</p>
                  <p><strong>SLA Escalations:</strong> {printModal.surge?.slaAlerts || 0} active alert(s) — {printModal.surge?.message || ""}</p>
                </section>
              </div>
            ) : (
              <div className="rescue-pass-card">
                <div className="pass-info">
                  <p className="sitrep-kicker">RAHATRELAY OFFLINE FIELD WAYBILL</p>
                  <h2>Rescue Dispatch Pass</h2>
                  <div className="pass-grid">
                    <div><span>Ticket ID</span><strong className="mono">{printModal.ticket.id}</strong></div>
                    <div><span>Sector / Area</span><strong>{printModal.ticket.area || "—"}</strong></div>
                    <div><span>Location / Landmark</span><strong>{printModal.ticket.location}</strong></div>
                    <div><span>Assigned Unit</span><strong>{printModal.ticket.assignedResourceId || "PENDING ASSIGNMENT"}</strong></div>
                    <div><span>Household Size</span><strong>{printModal.ticket.householdSize} people</strong></div>
                    <div><span>Need &amp; Status</span><strong>{printModal.ticket.need} · {requestStatus(printModal.ticket.status)}</strong></div>
                  </div>
                </div>
                <div className="pass-qr-box">
                  <div dangerouslySetInnerHTML={{ __html: printModal.qrSvg }} />
                  <code className="pass-payload">{printModal.payload}</code>
                  <span className="sitrep-meta">Scan offline to verify field relief handoff</span>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      <AiDrawers open={drawer} onClose={() => setDrawer(null)} api={api} auth={auth}
        lang={lang} notify={notify} loadAll={loadAll} reduceMotion={reduceMotion} />

      <ToastRail toasts={toasts} onDismiss={dismissToastById} onAction={handleToastAction} reduceMotion={motionReduced} />

      <CommandPalette open={commandOpen} items={paletteItems} onClose={() => setCommandOpen(false)} onSelect={handlePaletteSelect} reduceMotion={motionReduced} />
    </div>
    </MotionConfig>
  );
}
