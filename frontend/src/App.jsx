import { AnimatePresence, motion } from "framer-motion";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState
} from "react";
import {
  Badge,
  Button,
  Card,
  GuideAccordion,
  LocationPicker,
  Message,
  Metric,
  NeedDonutChart,
  PageHeading,
  RadialGauge,
  SectionTitle,
  SectorLoadBars,
  SituationMap,
  TrendChart
} from "./components.jsx";
import { extractGpsCoords, parseSmsPayload, priorityBand, requestStatus, scoreTriage } from "./domain.js";

import floodIllustration from "../../src/main/resources/web/images/flood-response.jpg";
import requestIllustration from "../../src/main/resources/web/images/request-help.jpg";
import trackerIllustration from "../../src/main/resources/web/images/track-request.jpg";
import dispatchIllustration from "../../src/main/resources/web/images/dispatch-team.jpg";
import reliefIllustration from "../../src/main/resources/web/images/relief-supplies.jpg";
import guideIllustration from "../../src/main/resources/web/images/help-guide.jpg";
import accountIllustration from "../../src/main/resources/web/images/team-account.jpg";
import auditIllustration from "../../src/main/resources/web/images/activity-record.jpg";
import settingsIllustration from "../../src/main/resources/web/images/display-settings.jpg";

const OUTBOX_KEY = "rahatrelay_outbox_v1";
const LAST_TICKET_KEY = "rr_last_ticket_id";
const API_BASE_KEY = "rr_api_base";

function normalizeApiBase(raw) {
  const value = String(raw || "").trim().replace(/\/+$/, "");
  if (!value) return "";
  if (!/^https?:\/\/[^/\s]+/i.test(value)) return "";
  return value;
}
const PAGE_TITLES = {
  home: "Home",
  resident: "Request help",
  tracker: "Track request",
  command: "Dispatch requests",
  relief: "Food & supplies",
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
    label: "Help & settings",
    pages: [
      ["guide", "How to use", "07"],
      ["account", "Team account", "08"],
      ["style", "Display settings", "09"]
    ]
  }
];
const SEVERITY = {
  CALM: { label: "Calm", value: 28 },
  WATCH: { label: "Watch", value: 50 },
  WARNING: { label: "Flood warning", value: 72 },
  EMERGENCY: { label: "Severe flooding", value: 90 }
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
  const [loadError, setLoadError] = useState("");
  const [live, setLive] = useState(false);
  const [loading, setLoading] = useState(true);
  const [requestForm, setRequestForm] = useState(INITIAL_REQUEST);
  const [requestNotice, setRequestNotice] = useState(null);
  const [smsText, setSmsText] = useState(SMS_SAMPLE);
  const [smsNotice, setSmsNotice] = useState(null);
  const [loginForm, setLoginForm] = useState({ username: "", password: "" });
  const [loginNotice, setLoginNotice] = useState(null);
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
  const authTokenRef = useRef(auth.token);
  authTokenRef.current = auth.token;

  const isSignedIn = Boolean(auth.token && auth.username);
  const hasPermission = useCallback(
    (permission) => auth.permissions.includes(permission),
    [auth.permissions]
  );
  const canAssign = isSignedIn && hasPermission("requests.assign");
  const canClaim = isSignedIn && hasPermission("donations.claim");
  const canVerify = isSignedIn && hasPermission("audit.verify");
  const canRunSurge = isSignedIn && hasPermission("demo.surge");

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
      throw new Error(data.error || `Request failed (${response.status})`);
    }
    return data;
  }, [apiUrl]);

  const notify = useCallback((message, tone = "success") => {
    const id = createId();
    setToasts((current) => [...current, { id, message, tone }]);
    window.setTimeout(() => {
      setToasts((current) => current.filter((toast) => toast.id !== id));
    }, 3600);
  }, []);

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
      return combinedRequests;
    } catch (error) {
      setLoadError(`Could not load the local response desk: ${error.message}`);
      throw error;
    } finally {
      setLoading(false);
    }
  }, [api]);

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
          permissions: me.permissions || []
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
    window.scrollTo({ top: 0, behavior: reduceMotion ? "auto" : "smooth" });
  }, [page, reduceMotion]);

  useEffect(() => {
    const handleShortcut = (event) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "g") {
        event.preventDefault();
        setPage("command");
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, []);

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

  const pendingCount = requests.filter((request) =>
    request.status === "PENDING" || request.status === "QUEUED_OFFLINE"
  ).length;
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
    setPage(nextPage);
  }

  function goTo(nextPage) {
    return () => navigate(nextPage);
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
      queueLocalTicket(payload);
      setRequestNotice({ tone: "warning", text: `The server could not accept this ticket (${error.message}). It is saved locally as ${payload.id}.` });
      notify("Server unavailable. Ticket saved in the local outbox.", "warning");
      navigate("tracker");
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
      setSmsNotice({ tone: "warning", text: "SMS demo request saved locally. Sync it when the connection returns." });
      navigate("tracker");
      return;
    }
    try {
      const response = await api("/api/sms-bridge", {
        method: "POST",
        body: JSON.stringify({ id: payload.id, message: payload.smsPayload })
      });
      setLastTicketId(response.request.id);
      setSmsNotice({ tone: "success", text: `Demo request created: ${response.request.id}.` });
      notify("SMS simulator request created.");
      await loadAll();
      navigate("tracker");
    } catch (error) {
      queueLocalTicket(payload);
      setSmsNotice({ tone: "warning", text: `Could not reach the server (${error.message}); the request is queued locally.` });
      navigate("tracker");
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
        if (error.message.toLowerCase().includes("duplicate")) synced += 1;
        else remaining.push(item);
      }
    }
    persistOutbox(remaining);
    notify(`${synced} request(s) synced; ${remaining.length} still waiting.`, remaining.length ? "warning" : "success");
    await loadAll();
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
      const nextAuth = {
        token: result.token,
        username: result.username,
        role: result.role,
        permissions: result.permissions || []
      };
      setAuth(nextAuth);
      localStorage.setItem("rr_token", nextAuth.token);
      setLoginForm((current) => ({ ...current, password: "" }));
      setLoginNotice({ tone: "success", text: `Signed in as ${result.username} (${result.role}).` });
      notify(`Welcome, ${result.username}.`);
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
    setAuth({ token: "", username: "", role: "", permissions: [] });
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
    setAuditCheck({ state: "checking", message: "Checking the complete activity chain…" });
    try {
      const result = await api("/api/audit/verify");
      setAuditCheck({
        state: result.valid ? "valid" : "invalid",
        message: `${result.message} (${result.totalRecords} records${result.brokenAtId ? `; broken at ${result.brokenAtId}` : ""})`
      });
    } catch (error) {
      setAuditCheck({ state: "invalid", message: `Could not verify ledger: ${error.message}` });
    }
  }

  async function runSurge() {
    if (!canRunSurge) {
      navigate("account");
      notify("Sign in as an authorized coordinator to run the demo.", "warning");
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

  async function loadDemoScenario() {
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
        ? `Added ${added} of ${samples.length} demo requests. ${failures[0]}`
        : `${added} demo requests added without replacing existing records.`,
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
    const csv = rows.map((row) =>
      row.map((value) => `"${String(value ?? "").replaceAll('"', '""')}"`).join(",")
    ).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = "rahatrelay-requests.csv";
    link.click();
    URL.revokeObjectURL(url);
    notify("Request list exported as CSV.");
  }

  const currentSeverity = SEVERITY[severity] || SEVERITY.CALM;
  const currentTicket = latestTicket;
  const steps = ["PENDING", "ASSIGNED", "ENROUTE", "COMPLETED"];
  const isTerminalClosed = currentTicket?.status === "EXPIRED" || currentTicket?.status === "REJECTED";
  const currentStep = isTerminalClosed
    ? -1
    : currentTicket?.status === "QUEUED_OFFLINE"
      ? 0
      : Math.max(0, steps.indexOf(currentTicket?.status || "PENDING"));
  const pageAnimation = reduceMotion
    ? { initial: false, animate: { opacity: 1 }, exit: { opacity: 1 }, transition: { duration: 0 } }
    : { initial: { opacity: 0, y: 12 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: 0.32, ease: [0.22, 1, 0.36, 1] } };

  return (
    <div className="app-shell" data-severity={severity}>
      <a className="skip-link" href="#main-content">Skip to main content</a>
      <aside className="sidebar">
        <button className="brand-lockup" type="button" onClick={goTo("home")} aria-label="RahatRelay home">
          <span className="brand-mark">RR<span>.</span></span>
          <span className="brand-word">Rahat<span>Relay</span><small>LOCAL RESPONSE DESK</small></span>
        </button>

        <div className="tide-card">
          <div className="tide-card-head"><span>DEMO FLOOD LEVEL</span><span className="tide-pulse" /></div>
          <div className="tide-meter" role="meter" aria-label="Demo flood level" aria-valuemin="0" aria-valuemax="100" aria-valuenow={currentSeverity.value}>
            <motion.div
              className="tide-fill"
              animate={{ height: `${currentSeverity.value}%` }}
              transition={{ duration: reduceMotion ? 0 : 0.8 }}
            />
          </div>
          <div className="tide-readout"><strong>{currentSeverity.value}%</strong><span>{currentSeverity.label}</span></div>
        </div>

        <nav className="primary-nav" aria-label="Main navigation">
          {PAGE_GROUPS.map((group) => (
            <div className="nav-group" key={group.label}>
              <p>{group.label}</p>
              {group.pages.map(([key, label, number]) => (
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
                  transition={{ duration: 0.16 }}
                >
                  {page === key && <motion.span className="nav-active-glow" layoutId="nav-active-glow" />}
                  <span className="nav-index">{number}</span>
                  <span>{label}</span>
                  {key === "command" && pendingCount > 0 && <span className="nav-count">{pendingCount}</span>}
                </motion.button>
              ))}
            </div>
          ))}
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
            <span className={`network-status ${online ? "online" : "offline"}`}><i />{online ? "Online" : "Offline demo"}</span>
            <label className="severity-control">
              <span className="severity-icon" aria-hidden="true">≋</span>
              <span className="sr-only">Demo flood level</span>
              <select aria-label="Demo flood level" value={severity} onChange={(event) => setSeverity(event.target.value)}>
                {Object.entries(SEVERITY).map(([key, value]) => (
                  <option value={key} key={key}>{value.label}</option>
                ))}
              </select>
            </label>
            <button type="button" className={`user-chip ${isSignedIn ? "signed-in" : ""}`} onClick={goTo("account")}>
              <span className="user-avatar">{isSignedIn ? auth.username.slice(0, 1).toUpperCase() : "G"}</span>
              {isSignedIn ? `${auth.username} · ${auth.role}` : "Guest"}
            </button>
            <Button tone="outline" reduceMotion={reduceMotion} onClick={goTo("account")}>
              {isSignedIn ? "Account" : "Sign in"}
            </Button>
          </div>
        </header>

        <main id="main-content" className="main-content">
          {loadError && <div className="global-error" role="alert">{loadError} <Button tone="text" onClick={() => loadAll().catch(() => {})}>Retry</Button></div>}
          <AnimatePresence mode="wait" initial={false}>
            <motion.div key={page} className="page-container" {...pageAnimation}>
              {page === "home" && (
                <div className="page-content home-page">
                  <div className="demo-notice">
                    <span className="notice-icon">!</span>
                    <p><strong>Project demo only.</strong> RahatRelay does not contact emergency services or dispatch a real rescue team. If someone is in immediate danger, call your local emergency number.</p>
                  </div>
                  <section className="hero-panel">
                    <div className="hero-copy">
                      <p className="eyebrow"><span className="eyebrow-dot" /> FLOOD HELP, COORDINATED LOCALLY</p>
                      <h1>When water rises,<br /><span>one clear desk matters.</span></h1>
                      <p className="hero-description">Turn scattered reports into a clear, trackable response queue. Built for community teams working through unreliable connections.</p>
                      <div className="hero-actions">
                        <Button reduceMotion={reduceMotion} onClick={goTo("resident")}>Request help <span aria-hidden="true">↗</span></Button>
                        <Button tone="glass" reduceMotion={reduceMotion} onClick={goTo("command")}>Explore response desk</Button>
                      </div>
                      <div className="trust-row"><span>Offline-ready</span><span>Explainable priority</span><span>Protected assignment</span></div>
                    </div>
                    <div className="hero-art">
                      <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
                      <img src={floodIllustration} alt="Local response boat moving through flood water" />
                      <div className="floating-ticket">
                        <span className="floating-ticket-label">LATEST WAYBILL</span>
                        <strong>{shortId(currentTicket?.id || "RR-2048")}</strong>
                        <span>{currentTicket ? `${currentTicket.area} · ${needLabel(currentTicket.need)}` : "Sector A · Rescue support"}</span>
                        <StatusBadge status={currentTicket?.status || "ASSIGNED"} />
                      </div>
                      <div className="hero-level"><span>DEMO WATER LEVEL</span><strong>{currentSeverity.value}%</strong></div>
                    </div>
                  </section>

                  <section className="metric-grid" aria-label="Current demo response summary">
                    <Metric label="Waiting" value={pendingCount + outbox.length} detail="requests in queue" accent />
                    <Metric label="Assigned" value={assignedCount} detail="teams in progress" />
                    <Metric label="Teams free" value={freeResourceCount} detail={`of ${resources.length} resources`} />
                    <Metric label="Food boxes" value={foodBoxCount} detail="available to share" />
                  </section>

                  <section className="telemetry-grid" aria-label="Live operations graphs">
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">LIVE TELEMETRY · AUTO-UPDATING</p><h2>Request Volume &amp; Priority Curve</h2></div>
                        <Badge tone="navy">{dbHealth?.mode === "java" ? "SSE LIVE" : "DB SYNCED"}</Badge>
                      </div>
                      <TrendChart requests={requests} />
                    </Card>
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">DISTRIBUTION</p><h2>Needs Breakdown</h2></div>
                        <Badge tone="coral">{requests.length} tickets</Badge>
                      </div>
                      <NeedDonutChart requests={requests} />
                    </Card>
                  </section>

                  <div className="content-grid two-to-one">
                    <Card className="story-card">
                      <SectionTitle eyebrow="THE RESPONSE FLOW" title="From first report to a recorded action." />
                      <div className="flow-steps">
                        {[
                          ["01", "Report", "A resident shares location, household size and needs."],
                          ["02", "Prioritize", "Visible rules help coordinators review urgent cases first."],
                          ["03", "Dispatch", "Atomic server updates prevent teams being double-booked."],
                          ["04", "Record", "A local audit trail records changes for later review."]
                        ].map(([number, title, copy]) => (
                          <article className="flow-step" key={number}>
                            <span>{number}</span><div><h3>{title}</h3><p>{copy}</p></div>
                          </article>
                        ))}
                      </div>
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

                  <section className="feature-section">
                    <SectionTitle eyebrow="BUILT FOR THE WHOLE COMMUNITY" title="A clear next step for everyone." note="No account needed to ask for help." />
                    <div className="feature-grid">
                      {[
                        ["02", "Ask for help", "Send a simple request and receive a waybill.", "resident"],
                        ["03", "Track a request", "Check the latest known ticket status.", "tracker"],
                        ["04", "Coordinate a response", "Review the team queue and live zone map.", "command"],
                        ["05", "Share supplies", "See relief stock and record a safe handout.", "relief"]
                      ].map(([number, title, copy, target]) => (
                        <button className="feature-card" key={target} onClick={goTo(target)}>
                          <span>{number}<b aria-hidden="true">↗</b></span><strong>{title}</strong><p>{copy}</p>
                        </button>
                      ))}
                    </div>
                  </section>
                </div>
              )}

              {page === "resident" && (
                <div className="page-content">
                  <PageHeading eyebrow="COMMUNITY REQUEST" title="Tell us what help is needed." description="No account required. A nearby landmark helps the response team find you." image={requestIllustration} />
                  <div className="content-grid form-layout">
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">NEW WAYBILL</p><h2>Your help request</h2></div><Badge tone="green">Saved if connection drops</Badge></div>
                      <form className="form-grid" onSubmit={submitRequest}>
                        <LocationPicker
                          location={requestForm.location}
                          area={requestForm.area}
                          notes={requestForm.notes}
                          online={online}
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
                        <label className="field"><span>People needing help <b>*</b></span><input type="number" min="1" max="30" value={requestForm.householdSize} required onChange={(event) => setRequestForm({ ...requestForm, householdSize: Number(event.target.value) })} /></label>
                        <label className="field"><span>Area / sector</span><select value={requestForm.area} onChange={(event) => setRequestForm({ ...requestForm, area: event.target.value })}>{["Sector A", "Sector B", "Sector C", "Sector D"].map((area) => <option key={area}>{area}</option>)}</select></label>
                        <label className="field field-wide"><span>Main need</span><select value={requestForm.need} onChange={(event) => setRequestForm({ ...requestForm, need: event.target.value })}><option value="RESCUE">Help getting to safety</option><option value="MEDICAL">Medical help</option><option value="FOOD">Food or supplies</option><option value="SHELTER">A safe place to stay</option></select></label>
                        <fieldset className="field field-wide check-field">
                          <legend>Does anyone need extra help?</legend>
                          <label><input type="checkbox" checked={requestForm.medical} onChange={(event) => setRequestForm({ ...requestForm, medical: event.target.checked })} /><span>Urgent medical care</span></label>
                          <label><input type="checkbox" checked={requestForm.children} onChange={(event) => setRequestForm({ ...requestForm, children: event.target.checked })} /><span>Children are present</span></label>
                          <label><input type="checkbox" checked={requestForm.elderly} onChange={(event) => setRequestForm({ ...requestForm, elderly: event.target.checked })} /><span>An older person is present</span></label>
                        </fieldset>
                        <label className="field field-wide"><span>Anything else the team should know? <small>Optional</small></span><textarea rows="3" maxLength={400} value={requestForm.notes} placeholder="Water level, someone trapped, road blocked…" onChange={(event) => setRequestForm({ ...requestForm, notes: event.target.value })} /></label>
                        <div className="triage-preview field-wide">
                          <div><span className="eyebrow">EXPLAINABLE PRIORITY ESTIMATE</span><ScoreBadge score={previewTriage.score} breakdown={previewTriage.scoreBreakdown} /></div>
                          <ul>{previewTriage.scoreBreakdown.map((reason) => <li key={reason}>{reason}</li>)}</ul>
                          <p>Wait time adds points while the request is in the queue. The team reviews every request; this estimate does not guarantee a response time.</p>
                        </div>
                        <div className="form-footer field-wide">
                          <p className="muted small">{online ? "This sends a request to the local demo desk only." : "Offline demo: the request will be stored in this browser until you sync."}</p>
                          <div className="button-row">
                            <Button type="button" tone="outline" reduceMotion={reduceMotion} onClick={() => { setRequestForm(INITIAL_REQUEST); setRequestNotice(null); }}>Clear form</Button>
                            <Button type="submit" reduceMotion={reduceMotion}>Send request <span aria-hidden="true">→</span></Button>
                          </div>
                        </div>
                        <div className="field-wide"><Message tone={requestNotice?.tone}>{requestNotice?.text}</Message></div>
                      </form>
                    </Card>
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">YOUR WAYBILLS</p><h2>Recent requests</h2></div><Button tone="text" onClick={() => loadAll().catch(() => {})}>Refresh</Button></div>
                      <div className="table-scroll">
                        <table><thead><tr><th>Ticket</th><th>Location</th><th>Need</th><th>Priority</th><th>Status</th></tr></thead>
                          <tbody>{requests.slice().sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).slice(0, 8).map((request) => (
                            <tr key={request.id}><td className="mono">{shortId(request.id)}</td><td>{request.location}</td><td>{needLabel(request.need)}</td><td><ScoreBadge score={request.priorityScore} breakdown={request.scoreBreakdown} /></td><td><StatusBadge status={request.status} /></td></tr>
                          ))}{!requests.length && <TableMessage columns={5}>Your tickets will appear here after you send a request.</TableMessage>}</tbody>
                        </table>
                      </div>
                    </Card>
                  </div>
                  <Card className="sms-card">
                    <div className="card-heading"><div><p className="eyebrow">LOW-BANDWIDTH DEMO · NO CARRIER</p><h2>SMS / USSD-style simulator</h2><p className="muted">Preview a compact message locally before submitting it to the demo API.</p></div><Badge tone="amber">SIMULATOR</Badge></div>
                    <label className="field"><span>Message <small>Up to 160 characters</small></span><textarea rows="2" maxLength={160} spellCheck="false" value={smsText} onChange={(event) => setSmsText(event.target.value)} /></label>
                    <div className={`sms-preview ${smsPreview.parsed ? "valid" : "invalid"}`} role="status" aria-live="polite">
                      {smsPreview.parsed
                        ? <>Parsed: <strong>{smsPreview.parsed.area}</strong> · {smsPreview.parsed.householdSize} people · {needLabel(smsPreview.parsed.need)} · {scoreTriage(smsPreview.parsed).score}/100</>
                        : `Cannot parse: ${smsPreview.error}`}
                    </div>
                    <div className="button-row"><Button tone="outline" onClick={() => { setSmsText(SMS_SAMPLE); setSmsNotice(null); }}>Load sample</Button><Button disabled={!smsPreview.parsed} onClick={submitSms}>Create demo request</Button></div>
                    <Message tone={smsNotice?.tone}>{smsNotice?.text}</Message>
                  </Card>
                </div>
              )}

              {page === "tracker" && (
                <div className="page-content">
                  <PageHeading eyebrow="REQUEST PROGRESS" title="Your latest request, at a glance." description="This demo shows the most recent request available from this browser and local desk." image={trackerIllustration} />
                  <Card className="tracker-card">
                    {!currentTicket ? (
                      <div className="empty-panel"><span className="empty-emblem">RR</span><h2>No request to track yet</h2><p>Send a request first. Its waybill and latest known status will appear here.</p><Button onClick={goTo("resident")}>Request help</Button></div>
                    ) : (
                      <>
                        <div className="waybill-head"><div><span className="eyebrow">REQUEST WAYBILL</span><strong className="waybill-id">{currentTicket.id}</strong></div><StatusBadge status={currentTicket.status} /></div>
                        <div className="waybill-facts">
                          <div><span>Location</span><strong>{currentTicket.location}</strong></div>
                          <div><span>Need</span><strong>{needLabel(currentTicket.need)}</strong></div>
                          <div><span>Priority</span><ScoreBadge score={currentTicket.priorityScore} breakdown={currentTicket.scoreBreakdown} /></div>
                          <div><span>Current status</span><strong>{requestStatus(currentTicket.status)}</strong></div>
                          <div><span>Assigned team</span><strong>{currentTicket.assignedResourceId || "—"}</strong></div>
                        </div>
                        <div className="tracker-steps">
                          {["Received", "Assigned", "En route", "Completed"].map((label, index) => (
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
                              <Button tone="outline" onClick={() => loadAll().catch(() => {})}>Refresh status</Button>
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
                      <Button tone="outline" onClick={loadDemoScenario}>Add demo requests</Button>
                      <Button tone="glass" aria-pressed={!online} onClick={() => setOnline((value) => !value)}>{online ? "Go offline" : "Go online"}</Button>
                      <Button tone="outline" onClick={syncOutbox}>Sync outbox ({outbox.length})</Button>
                      <Button tone="text" onClick={exportCsv}>Export CSV</Button>
                    </div>
                  </PageHeading>

                  <div className="metric-grid compact-grid">
                    <Metric label="Total tickets" value={requests.length} detail="in local queue" />
                    <Metric label="Pending" value={pendingCount} detail="awaiting a team" accent />
                    <Metric label="Assigned" value={assignedCount} detail="in progress" />
                    <Metric label="Completed" value={completedCount} detail="closed tickets" />
                    <Metric label="Offline outbox" value={outbox.length} detail="waiting to sync" />
                  </div>

                  <section className="telemetry-grid compact-telemetry" aria-label="Sector load and readiness gauges">
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">LIVE ZONE LOAD</p><h2>Requests by Sector</h2></div>
                        <Badge tone="navy">Dynamic bars</Badge>
                      </div>
                      <SectorLoadBars requests={requests} />
                    </Card>
                    <Card className="chart-card">
                      <div className="card-heading">
                        <div><p className="eyebrow">INSTRUMENT PANEL</p><h2>Fleet &amp; Supply Readiness</h2></div>
                        <Badge tone="green">Real-time</Badge>
                      </div>
                      <div className="gauge-duo">
                        <RadialGauge
                          id="fleet"
                          ratio={resources.length ? freeResourceCount / resources.length : 0}
                          colorA="#FF6B5B"
                          colorB="#E0A96D"
                          label={`${freeResourceCount}/${resources.length}`}
                          caption="Fleet Ready"
                        />
                        <RadialGauge
                          id="supply"
                          ratio={totalFoodBoxes ? foodBoxCount / totalFoodBoxes : 0}
                          colorA="#44DFD0"
                          colorB="#E0A96D"
                          label={`${foodBoxCount} boxes`}
                          caption="Food Reserve"
                        />
                      </div>
                    </Card>
                  </section>

                  <Card className="surge-card">
                    <div className="surge-copy"><p className="eyebrow">OPTIONAL EXHIBITION DEMO</p><h2>Crisis surge simulation</h2><p>Adds a wave of varied requests over about 15 seconds. Existing records are kept; this is not a real incident.</p></div>
                    <div className="surge-controls">
                      <Button tone="coral" disabled={!canRunSurge || Boolean(surgeStatus?.active)} onClick={runSurge}>{surgeStatus?.active ? "Surge running…" : "Run Crisis Surge"}</Button>
                      {!canRunSurge && <span className="muted small">Coordinator/Admin permission required</span>}
                    </div>
                    <div className={`surge-status ${surgeStatus?.slaAlerts ? "is-alert" : surgeStatus?.active ? "is-running" : ""}`} role="status" aria-live="polite">
                      {surgeMessage || (surgeStatus
                        ? `${surgeStatus.message} (${surgeStatus.submitted}/${surgeStatus.planned} added; ${surgeStatus.slaAlerts} SLA alerts)`
                        : canRunSurge ? "Ready — no surge is running." : "Sign in with coordinator permission to run this demo.")}
                    </div>
                  </Card>

                  <Card className="map-card">
                    <div className="card-heading"><div><p className="eyebrow">SCHEMATIC · NOT GPS</p><h2>Zone situation map</h2><p className="muted">Pins update with the local request queue. Flood selector highlights low-lying demo sectors.</p></div><Badge tone={live ? "green" : "amber"}>{live ? "LIVE UPDATES" : "LOCAL VIEW"}</Badge></div>
                    <SituationMap requests={requests} resources={resources} severity={severity} />
                  </Card>

                  <div className="content-grid dispatch-grid">
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">SORTED BY EXPLAINABLE SCORE</p><h2>Priority queue</h2></div><select className="compact-select" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}><option value="ALL">All statuses</option><option value="PENDING">Pending</option><option value="ASSIGNED">Assigned</option><option value="COMPLETED">Completed</option><option value="QUEUED_OFFLINE">Queued offline</option><option value="EXPIRED">Expired</option><option value="REJECTED">Rejected</option></select></div>
                      <div className="table-scroll">
                        <table><thead><tr><th>Score</th><th>Ticket</th><th>Area</th><th>Location</th><th>Need</th><th>People</th><th>Status</th><th>Action</th></tr></thead>
                          <tbody>{filteredRequests.map((request) => (
                            <tr key={request.id} className={assignRequestId === request.id ? "selected-row" : ""}>
                              <td><ScoreBadge score={request.priorityScore} breakdown={request.scoreBreakdown} /></td><td className="mono"><button type="button" className="select-ticket" disabled={request.status !== "PENDING"} aria-pressed={assignRequestId === request.id} aria-label={`Select ticket ${shortId(request.id)} for assignment`} onClick={() => setAssignRequestId(request.id)}>{shortId(request.id)}</button></td><td>{request.area || "—"}</td><td>{request.location}</td><td>{needLabel(request.need)}</td><td>{request.householdSize}</td><td><StatusBadge status={request.status} /></td><td>{request.status === "ASSIGNED" ? <Button tone="outline" disabled={!canAssign} onClick={() => completeRequest(request.id)}>Complete</Button> : "—"}</td>
                            </tr>
                          ))}{!filteredRequests.length && <TableMessage columns={8}>No requests match this filter.</TableMessage>}</tbody>
                        </table>
                      </div>
                    </Card>

                    <Card className="assign-card">
                      <div className="card-heading"><div><p className="eyebrow">PROTECTED ACTION</p><h2>Assign a response</h2></div><Badge tone={canAssign ? "green" : "amber"}>{canAssign ? auth.role : "SIGN IN"}</Badge></div>
                      <label className="field"><span>Pending request</span><select value={assignRequestId} onChange={(event) => setAssignRequestId(event.target.value)}><option value="">Choose a request</option>{pendingRequests.map((request) => <option value={request.id} key={request.id}>{shortId(request.id)} · {request.area} · {needLabel(request.need)} · {request.priorityScore}</option>)}</select></label>
                      <label className="field"><span>Available team</span><select value={assignResourceId} onChange={(event) => setAssignResourceId(event.target.value)}><option value="">Choose a team</option>{availableResources.map((resource) => <option value={resource.id} key={resource.id}>{resource.name} · {resource.type} · {resource.area}</option>)}</select></label>
                      <label className="field"><span>Signed-in actor (server-enforced)</span><input value={isSignedIn ? `${auth.username} (${auth.role})` : "Not signed in"} readOnly /></label>
                      <div className="recommendation-box"><span className="eyebrow">RECOMMENDED TEAM</span><p>{recommendationMessage || "Choose a pending ticket to find the best available match."}</p><Button tone="outline" disabled={!canAssign || !assignRequestId} onClick={recommendAndAssign}>Recommend & assign</Button></div>
                      <Button disabled={!canAssign} onClick={() => assignSelected()}>{canAssign ? "Assign selected team" : "Sign in to assign"}</Button>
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
                      <div className="table-scroll"><table><thead><tr><th>Donation</th><th>Donor</th><th>Category</th><th>Remaining</th><th>Action</th></tr></thead>
                        <tbody>{donations.map((donation) => <tr key={donation.id}><td className="mono">{donation.id}</td><td>{donation.donorName}</td><td>{donation.category}</td><td><strong>{donation.remainingBoxes}</strong></td><td><Button tone="outline" disabled={!canClaim || Number(donation.remainingBoxes) < 5} onClick={() => claimFood(donation.id)}>Claim 5</Button></td></tr>)}{!donations.length && <TableMessage columns={5}>No supplies have been recorded yet.</TableMessage>}</tbody>
                      </table></div>
                      {!canClaim && <Message tone="warning">Sign in as a coordinator or admin to claim supplies. Stock is checked atomically by the server.</Message>}
                    </Card>
                    <Card><p className="eyebrow">SAFE STOCK CONTROL</p><h2>Every handout is accounted for.</h2><p className="muted">A claim reduces stock only when enough boxes remain. Concurrent requests cannot over-claim the same donation.</p><div className="supply-stat"><strong>{foodBoxCount}</strong><span>boxes currently available</span></div><Button tone="outline" onClick={goTo("logbook")}>Review activity record</Button></Card>
                  </div>
                </div>
              )}

              {page === "guide" && (
                <div className="page-content">
                  <PageHeading eyebrow="HELP & GUIDANCE" title="A clear guide for every role." description="Choose the task you want. Community members can request help without signing in." image={guideIllustration} />
                  <div className="content-grid guide-grid">
                    <Card><p className="eyebrow">START HERE</p><h2>What would you like to do?</h2><GuideAccordion reduceMotion={reduceMotion} /></Card>
                    <Card className="demo-script"><p className="eyebrow">FOR YOUR EXHIBITION</p><h2>Three-minute demo</h2><ol className="numbered-list"><li><strong>Explain the problem.</strong> Show how scattered reports can cause duplicate dispatches.</li><li><strong>Submit a request.</strong> Point out its score reasons and tracking ticket.</li><li><strong>Show the live desk.</strong> Sign in as <code>coord</code>, then run the crisis surge.</li><li><strong>Recommend and assign.</strong> Explain how the match fits the request.</li><li><strong>Verify the logbook.</strong> Finish by showing the tamper-evident audit chain.</li></ol><p className="muted small">This is a local demonstration; it does not contact emergency services.</p></Card>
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
                  <PageHeading eyebrow="TEAM ACCOUNT" title="Sign in if you are on the response team." description="Community members can request help without signing in. Staff accounts unlock authorized tools." image={accountIllustration} />
                  <div className="content-grid two-col">
                    <Card>
                      <div className="card-heading"><div><p className="eyebrow">AUTHORIZED TEAM MEMBERS</p><h2>Sign in</h2></div><Badge tone={isSignedIn ? "green" : "muted"}>{isSignedIn ? auth.role : "GUEST"}</Badge></div>
                      <form className="form-grid" onSubmit={submitLogin}>
                        <label className="field field-wide"><span>Username</span><input autoComplete="username" required value={loginForm.username} placeholder="e.g. coord" onChange={(event) => setLoginForm({ ...loginForm, username: event.target.value })} /></label>
                        <label className="field field-wide"><span>Password</span><input type="password" autoComplete="current-password" required value={loginForm.password} placeholder="Enter password" onChange={(event) => setLoginForm({ ...loginForm, password: event.target.value })} /></label>
                        <div className="field-wide button-row"><Button type="submit">Sign in</Button><Button type="button" tone="outline" onClick={logout}>Sign out</Button></div>
                        <div className="field-wide"><Message tone={loginNotice?.tone}>{loginNotice?.text}</Message></div>
                      </form>
                      <div className="demo-credentials"><strong>Local demo accounts</strong><span><code>admin</code> / <code>admin123</code></span><span><code>coord</code> / <code>coord123</code></span><span><code>volunteer</code> / <code>vol123</code></span></div>
                    </Card>
                    <Card>
                      <p className="eyebrow">CURRENT SESSION</p><h2>{isSignedIn ? `Welcome, ${auth.username}` : "You are browsing as a guest."}</h2>
                      <div className="session-facts"><div><span>Status</span><strong>{isSignedIn ? "Signed in" : "Not signed in"}</strong></div><div><span>Role</span><strong>{auth.role || "—"}</strong></div><div><span>Permissions</span><strong>{auth.permissions.length ? auth.permissions.join(", ") : "Submit requests, view public dashboard"}</strong></div></div>
                      <div className="role-explainer"><h3>Access depends on your role</h3><p><strong>Guest</strong> can submit and track a request.</p><p><strong>Coordinator</strong> can assign resources and claim supplies.</p><p><strong>Admin</strong> can run the demo and use protected audit tools.</p><p>Permissions are verified server-side at the API boundary for every protected action.</p></div>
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
                    <div className="button-row heading-actions"><Button tone="outline" onClick={() => loadAll().catch(() => {})}>Refresh log</Button><Button disabled={!canVerify} onClick={verifyLedger}>Verify ledger integrity</Button></div>
                  </PageHeading>
                  {auditCheck && <div className={`verification-banner ${auditCheck.state}`} role="status" aria-live="polite"><span>{auditCheck.state === "valid" ? "✓" : auditCheck.state === "checking" ? "…" : "!"}</span><div><strong>{auditCheck.state === "valid" ? "Ledger verified" : auditCheck.state === "checking" ? "Verifying ledger" : "Verification needs attention"}</strong><p>{auditCheck.message}</p></div></div>}
                  {!canVerify && <Message tone="warning">Sign in with audit verification permission to run the full-chain check.</Message>}
                  <Card>
                    <div className="card-heading"><div><p className="eyebrow">TAMPER-EVIDENT ACTIVITY</p><h2>Activity record</h2></div><Badge tone="navy">{audit.length} entries</Badge></div>
                    <div className="table-scroll"><table><thead><tr><th>Time</th><th>Actor</th><th>Action</th><th>Details</th></tr></thead><tbody>{audit.slice(0, 50).map((entry) => <tr key={entry.id}><td className="mono">{timeLabel(entry.at)}</td><td>{entry.actor}</td><td><strong>{entry.action}</strong></td><td>{entry.details || "—"}</td></tr>)}{!audit.length && <TableMessage columns={4}>No audit events have been recorded yet.</TableMessage>}</tbody></table></div>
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
                  <Card className="palette-card"><div><p className="eyebrow">COLOR TOKENS</p><h2>Navy · cream · coral</h2></div><div className="palette-swatches"><div><i className="swatch navy" /><span>Navy<code>#14213D</code></span></div><div><i className="swatch cream" /><span>Cream<code>#F4EDE0</code></span></div><div><i className="swatch coral" /><span>Coral<code>#FF6B5B</code></span></div></div><div className="button-row"><Button tone="outline" aria-pressed={reduceMotion} onClick={() => setReduceMotion((value) => !value)}>{reduceMotion ? "Enable animations" : "Reduce animations"}</Button></div></Card>
                </div>
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <footer className="app-footer"><span><strong>RahatRelay</strong> · Local flood-help coordination demo</span><span>Demo only · No real emergency response</span></footer>
      </div>

      <div className="toast-stack" aria-live="polite" aria-atomic="true">
        <AnimatePresence>{toasts.map((toast) => <motion.div key={toast.id} className={`toast toast-${toast.tone}`} initial={reduceMotion ? false : { opacity: 0, x: 20 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 20 }} transition={{ duration: reduceMotion ? 0 : 0.18 }}>{toast.message}</motion.div>)}</AnimatePresence>
      </div>
    </div>
  );
}
