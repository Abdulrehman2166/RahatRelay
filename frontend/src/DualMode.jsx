/**
 * Year-round dual-mode React views for the Vite preview (parity with Java-served dualmode.js):
 * Greeting banner, Home Help & Brands (DIY advisor + PKR estimate + booking),
 * Provider Portal (listings, approvals, bookings), Rahat AI & Coordinator Copilot drawers.
 */
import { AnimatePresence, motion } from "framer-motion";
import { useCallback, useEffect, useRef, useState } from "react";
import { Badge, Button, Card, Message, PageHeading, SectionTitle, SkeletonCard } from "./components.jsx";
import { Reveal, StaggerGroup, StaggerItem } from "./FuturisticUI.jsx";
import { getUiText } from "./i18n.js";
import { StepRailList } from "./PageScrollStory.jsx";
import { PkrCostBar } from "./TelemetryCharts.jsx";
import {
  LANG_OPTIONS,
  isMuted,
  prefersReducedMotion,
  replayLastSpoken,
  setMuted,
  speakText,
  startSpeechRecognition
} from "./voice.js";

const money = (n) => "PKR " + Number(n || 0).toLocaleString("en-PK");
/** Shared with App.jsx: the email a guest/customer used, so they can track only their own items. */
const MY_EMAIL_KEY = "rr_my_email";
const CATEGORIES = ["ALL", "ELECTRICAL", "PLUMBING", "SANITARY", "APPLIANCE", "CIVIL", "CLEANING"];
const ADVICE_EXAMPLES = [
  "Leaking kitchen tap",
  "Socket switch sparking when I plug in a fan",
  "Blocked bathroom floor drain",
  "Toilet keeps running after flush",
  "AC not cooling properly",
  "Wall crack after heavy rain"
];
/** Warm bilingual opening prompt posted whenever Rahat AI is opened. */
function openingPrompt(displayName) {
  const who = String(displayName || "").trim();
  const english = who
    ? `Assalam-o-Alaikum, ${who}! What help do you need today — emergency flood relief, or a home issue like plumbing, electrical, or repairs?`
    : "Assalam-o-Alaikum! What help do you need today — emergency flood relief, or a home issue like plumbing, electrical, or repairs?";
  const urdu = who
    ? `السلام علیکم ${who}! آپ کو آج کیا مدد چاہیے — سیلاب/ایمرجنسی ریسکیو، یا گھر کا کوئی مسئلہ جیسے پلمبنگ، بجلی یا مرمت؟`
    : "السلام علیکم! آپ کو آج کیا مدد چاہیے — سیلاب/ایمرجنسی ریسکیو، یا گھر کا کوئی مسئلہ جیسے پلمبنگ، بجلی یا مرمت؟";
  return `${english}\n${urdu}`;
}
const SERVICE_SUGGESTIONS = [
  { label: "🚨 Rescue / بچاؤ", ask: "Emergency! Paani barh raha hai, rescue chahiye" },
  { label: "🩺 Medical / طبی امداد", ask: "Kisi ko bukhar aur dard hai, medical help chahiye" },
  { label: "🍚 Food & Water / کھانا پانی", ask: "Hum 4 log hain, khana aur paani chahiye" },
  { label: "🔧 Home repair + PKR / مرمت", ask: "Kitchen ka nalka tapak raha hai, kitna kharcha hoga?" },
  { label: "👷 Book provider", ask: "Mujhe plumber book karna hai" }
];
const AI_PROMPTS = [
  "Sector A, near the school, 4 people need food and water",
  "سیکٹر B، اسکول کے پاس، ۵ لوگوں کو پانی چاہیے",
  "Sector C, near the clinic, 3 log bimar hain, madad chahiye"
];
const COPILOT_ASKS = [
  "How many boats are available?",
  "Which urgent cases need dispatch first?",
  "Show pending requests by sector",
  "How much food stock is usable?"
];

/** RTL only when Urdu-script characters outnumber Latin letters in the message. */
function dirForText(text) {
  const s = String(text || "");
  const urdu = (s.match(/[\u0600-\u06FF]/g) || []).length;
  const latin = (s.match(/[A-Za-z]/g) || []).length;
  return urdu > latin ? "rtl" : "ltr";
}

function speak(text, lang = "auto", opts = {}) {
  return speakText(text, lang, { serverTtsUrl: "/api/tts", reducedMotion: prefersReducedMotion(), ...opts });
}

const REC_LOCALES = [
  { value: "en-US", label: "en-US", flag: "🇬🇧" },
  { value: "ur-PK", label: "ur-PK", flag: "🇵🇰" }
];

function formatTimer(ms) {
  const secs = Math.floor(Number(ms || 0) / 1000);
  return `${String(Math.floor(secs / 60)).padStart(2, "0")}:${String(secs % 60).padStart(2, "0")}`;
}

/** Visible recording timer + live microphone level meter while SpeechRecognition is active. */
function VoiceMeter({ listening, elapsedMs, level }) {
  if (!listening) return null;
  const bars = [0.25, 0.5, 0.75, 1, 0.6];
  return (
    <div className="rr-voice-meter" role="status" aria-live="off">
      <span className="rr-rec-dot" aria-hidden="true" />
      <span className="rr-rec-timer">{formatTimer(elapsedMs)}</span>
      <span className="rr-level-bars" aria-label="Microphone level" style={{ "--level": Math.max(0, Math.min(1, level || 0)) }}>
        {bars.map((b, i) => <i key={i} style={{ height: `${Math.round(20 + Math.min(1, (level || 0) * 1.4 * b) * 80)}%` }} />)}
      </span>
      <span className="rr-rec-label">Recording</span>
    </div>
  );
}

/** Explicit BCP-47 SpeechRecognition locale pill toggle (en-US / ur-PK). */
function RecLocaleToggle({ value, onChange }) {
  return (
    <div className="rr-rec-locale" role="group" aria-label="Microphone language">
      {REC_LOCALES.map((opt) => (
        <button key={opt.value} type="button"
          className={`rr-rec-locale-btn ${value === opt.value ? "active" : ""}`}
          aria-pressed={value === opt.value} onClick={() => onChange(opt.value)}>
          {opt.flag} {opt.label}
        </button>
      ))}
    </div>
  );
}

/** Structured safety-first solution plan + live Suggested Services booking cards. */
function AiPlanCard({ plan, safetyLevel, services = [], bookingId, onBook, reduceMotion }) {
  const level = safetyLevel || plan?.safetyLevel || "CALL_PROFESSIONAL";
  const professional = level === "CALL_PROFESSIONAL" || plan?.diyAllowed === false;
  const steps = Array.isArray(plan?.howToSolve) ? plan.howToSolve : [];
  const gear = Array.isArray(plan?.toolsAndParts) ? plan.toolsAndParts : [];
  return (
    <div className={`rr-plan rr-plan-structured ${professional ? "pro" : "diy"}`} aria-label="Detailed solution plan">
      <div className="rr-plan-head">
        <span className={`rr-plan-badge ${professional ? "pro" : "diy"}`}>
          {professional ? "⚠ CALL_PROFESSIONAL — Do not attempt DIY" : "✓ DIY_SAFE — Safe with basic tools"}
        </span>
        {plan?.title ? <strong className="rr-plan-title">{plan.title}</strong> : null}
      </div>
      {plan?.warning ? <p className="rr-plan-warn">{plan.warning}</p> : null}
      {plan?.whatToDoNow ? (
        <div className="rr-plan-block">
          <strong>What to do right now</strong>
          <p>{plan.whatToDoNow}</p>
        </div>
      ) : null}
      {plan?.diagnosis ? <p className="rr-plan-diag">{plan.diagnosis}</p> : null}
      {steps.length > 0 && (
        <div className="rr-plan-block">
          <strong>How to solve it</strong>
          <ol className="rr-plan-steps">{steps.slice(0, 8).map((s, i) => <li key={i}>{typeof s === "string" ? s : s.text}</li>)}</ol>
        </div>
      )}
      {gear.length > 0 && (
        <div className="rr-plan-block">
          <strong>{professional ? "What you need / who to call" : "Tools & parts needed"}</strong>
          <div className="rr-chips">{gear.slice(0, 12).map((g, i) => <span className="rr-chip" key={i}>{g}</span>)}</div>
        </div>
      )}
      <div className="rr-plan-cost">
        {professional
          ? "Cost: professional quote (safety first — no DIY parts)"
          : `Estimated cost: ${plan?.estimatedPkrRange || (plan?.estimate ? `PKR ${plan.estimate.totalMin}–${plan.estimate.totalMax}` : "Quote on inspection")} (parts + labour)`}
        {plan?.timeEstimate ? ` · Time: ${plan.timeEstimate}` : ""}
      </div>
      {plan?.prevention ? <p className="rr-plan-tip">Tip: {plan.prevention}</p> : null}
      {services.length > 0 && (
        <div className="rr-suggestions">
          <strong>Suggested Services — live approved providers</strong>
          <div className="rr-suggestion-grid">
            {services.slice(0, 4).map((s) => (
              <div className="rr-suggestion-card" key={s.id}>
                <div className="rr-card-top"><strong>{s.title}</strong><span className="rr-suggestion-cat">{s.category}</span></div>
                <p className="rr-muted">{s.providerName} · {s.area} · {money(s.pkrMin)}–{money(s.pkrMax)}</p>
                <Button type="button" tone="primary" reduceMotion={reduceMotion}
                  disabled={bookingId === s.id}
                  onClick={() => onBook(s)}>
                  {bookingId === s.id ? "Booking…" : "Book / Request Help"}
                </Button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Fallback for older servers that only return HomeAdvisor dataReferences. */
function planFromRefs(refs, safetyLevel) {
  if (!refs || !Array.isArray(refs.steps)) return null;
  const steps = refs.steps.map((s) => (typeof s === "string" ? s : s.text));
  const est = refs.estimate || {};
  return {
    title: refs.title,
    category: refs.category,
    safetyLevel: safetyLevel || (refs.diyAllowed === false ? "CALL_PROFESSIONAL" : "DIY_SAFE"),
    diyAllowed: refs.diyAllowed,
    diagnosis: refs.diagnosis,
    warning: refs.warning,
    whatToDoNow: steps[0] || refs.warning,
    howToSolve: steps,
    toolsAndParts: [...(refs.tools || []), ...(refs.parts || []).map((p) => typeof p === "string" ? p : p.name)],
    estimatedPkrRange: est.totalMax ? `PKR ${Number(est.totalMin).toLocaleString("en-PK")} – ${Number(est.totalMax).toLocaleString("en-PK")}` : null,
    estimate: est,
    timeEstimate: refs.timeEstimate,
    prevention: refs.prevention
  };
}

function useVoice(onResult, onInterim) {
  const [listening, setListening] = useState(false);
  const [elapsedMs, setElapsedMs] = useState(0);
  const [level, setLevel] = useState(0);
  const recRef = useRef(null);
  const clockRef = useRef(null);
  const meterRef = useRef(null);

  const stopMeter = useCallback(() => {
    if (clockRef.current) { clearInterval(clockRef.current); clockRef.current = null; }
    if (meterRef.current) {
      clearInterval(meterRef.current.read);
      meterRef.current.stream?.getTracks?.().forEach((t) => t.stop());
      meterRef.current.audio?.close?.().catch?.(() => {});
      meterRef.current = null;
    }
    setElapsedMs(0);
    setLevel(0);
  }, []);

  const startMeter = useCallback(() => {
    const startedAt = Date.now();
    clockRef.current = setInterval(() => setElapsedMs(Date.now() - startedAt), 250);
    // Real microphone amplitude when available; animated fallback when permission/API is denied.
    (async () => {
      try {
        const stream = await navigator.mediaDevices?.getUserMedia?.({ audio: true });
        if (!stream || !recRef.current?.active) {
          stream?.getTracks?.().forEach((t) => t.stop());
          return;
        }
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return;
        const audio = new AudioCtx();
        const source = audio.createMediaStreamSource(stream);
        const analyser = audio.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const buf = new Uint8Array(analyser.frequencyBinCount);
        const read = setInterval(() => {
          analyser.getByteTimeDomainData(buf);
          let peak = 0;
          for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i] - 128));
          setLevel(Math.min(1, peak / 40));
        }, 90);
        meterRef.current = { stream, audio, read };
      } catch {
        // Meter is a visual aid; SpeechRecognition continues regardless.
        if (clockRef.current && !meterRef.current) {
          const read = setInterval(() => {
            setLevel((Math.sin(Date.now() / 190) + 1) / 5 + 0.12);
          }, 110);
          meterRef.current = { read };
        }
      }
    })();
  }, []);

  const stop = useCallback(() => {
    try { recRef.current?.stop(); } catch {}
    recRef.current = null;
    setListening(false);
    stopMeter();
  }, [stopMeter]);

  const toggle = useCallback((lang = "auto", recLocale = null) => {
    if (recRef.current?.active) {
      stop();
      return true;
    }
    const session = startSpeechRecognition({
      lang,
      recLocale,
      onInterim: (text) => onInterim?.(text),
      onResult: (text) => { onInterim?.(""); onResult(text); },
      onEnd: stop,
      onError: stop
    });
    if (!session) return false;
    recRef.current = session;
    setListening(true);
    startMeter();
    return true;
  }, [onResult, onInterim, startMeter, stop]);

  useEffect(() => () => { stop(); }, [stop]);
  return { listening, elapsedMs, level, toggle, stop };
}

export function GreetingBanner({ auth, lang, api, onAuthUpdated, onNavigate, notify }) {
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState("");
  const [saving, setSaving] = useState(false);

  if (!auth.token || !auth.username) return null;
  const title = lang === "ur" ? (auth.urduGreeting || auth.greeting) : auth.greeting;
  const subtitle = lang === "ur" ? (auth.urduSubtitle || auth.subtitle) : auth.subtitle;
  const displayName = auth.displayName || auth.username;
  const initials = displayName.split(/\s+/).slice(0, 2).map((w) => w[0] || "").join("").toUpperCase();

  const g = getUiText(lang).greeting;

  async function saveName(event) {
    event.preventDefault();
    setSaving(true);
    try {
      const out = await api("/api/profile/name", { method: "POST", body: JSON.stringify({ displayName: name }) });
      onAuthUpdated(out);
      setEditing(false);
      notify(`${out.greeting || ""} — ${g.nameUpdated}`);
    } catch (err) {
      notify(err.message || g.nameError, "error");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rr-greeting-banner" aria-label="Personal greeting" dir={getUiText(lang).dir}>
      <div className="rr-greeting-avatar">{initials || "RR"}</div>
      <div className="rr-greeting-copy">
        <h2>{title || (lang === "ur" ? `السلام علیکم ${displayName}!` : `Assalam-o-Alaikum, ${displayName}!`)}</h2>
        <p>{subtitle}</p>
        <div className="rr-greeting-actions">
          <Button tone="primary" reduceMotion onClick={() => onNavigate("ai")}>{g.askAi}</Button>
          <Button tone="outline" reduceMotion onClick={() => onNavigate("homehelp")}>{g.openHomeHelp}</Button>
          <Button tone="ghost" reduceMotion onClick={() => speak(`${title || ""} ${subtitle || ""}`, lang === "ur" ? "ur" : "auto")}>{g.listen}</Button>
          <Button tone="text" reduceMotion onClick={() => { setName(displayName); setEditing((v) => !v); }}>{g.editName}</Button>
        </div>
        {editing && (
          <form className="rr-inline-name" onSubmit={saveName}>
            <label htmlFor="rrDisplayName">{g.displayNameLabel}</label>
            <input id="rrDisplayName" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} required />
            <Button type="submit" tone="primary" reduceMotion disabled={saving}>{g.save}</Button>
            <Button type="button" tone="text" reduceMotion onClick={() => setEditing(false)}>{g.cancel}</Button>
          </form>
        )}
      </div>
    </section>
  );
}

function ProviderCard({ listing, onBook }) {
  return (
    <article className="rr-brand-card">
      <div className="rr-card-top">
        <Badge tone="navy">{listing.category}</Badge>
        <Badge tone="teal">{listing.status}</Badge>
      </div>
      <h4>{listing.title}</h4>
      <p className="rr-muted">{listing.description}</p>
      <div className="rr-brand-meta">
        <span><strong>{listing.providerName}</strong></span>
        <span>📍 {listing.area}</span>
        <span>💰 {listing.pkrMin && listing.pkrMax ? `${money(listing.pkrMin)} – ${money(listing.pkrMax)}` : "Quote on request"}</span>
        <span>☎ {listing.phone}</span>
      </div>
      {listing.status === "APPROVED" && onBook && (
        <Button tone="primary" reduceMotion onClick={() => onBook(listing)}>Book this provider</Button>
      )}
    </article>
  );
}

export function HomeHelpPage({ api, auth, lang, notify, loadAll }) {
  const [issue, setIssue] = useState("");
  const [category, setCategory] = useState("ALL");
  const [adviceLanguage, setAdviceLanguage] = useState("auto");
  const [advice, setAdvice] = useState(null);
  const [notice, setNotice] = useState(null);
  const [busy, setBusy] = useState(false);
  const [listings, setListings] = useState([]);
  const [areaFilter, setAreaFilter] = useState("");
  const [selected, setSelected] = useState(null);
  const [booking, setBooking] = useState({ issue: "", customerName: "", customerPhone: "", customerEmail: "", address: "", preferredTime: "" });
  const [bookingNotice, setBookingNotice] = useState(null);
  const [myBookings, setMyBookings] = useState([]);
  const [recLocale, setRecLocale] = useState("en-US");

  const runAdvisorRef = useRef(null);
  const onVoice = useCallback((text) => {
    setIssue(text);
    runAdvisorRef.current?.(text);
  }, []);
  const voice = useVoice(onVoice);
  useEffect(() => { setRecLocale(lang === "ur" ? "ur-PK" : "en-US"); }, [lang]);

  const refresh = useCallback(async () => {
    try {
      const q = new URLSearchParams();
      if (category !== "ALL") q.set("category", category);
      if (areaFilter.trim()) q.set("area", areaFilter.trim());
      // Privacy + persistence: signed-in customers see their own bookings; guests
      // (or signed-out visitors) see only the bookings they made with their email.
      const savedEmail = (globalThis.localStorage?.getItem(MY_EMAIL_KEY) || "").trim();
      const bookingsUrl = auth.token
        ? "/api/home/requests"
        : (savedEmail ? `/api/home/requests?email=${encodeURIComponent(savedEmail)}` : null);
      const [listRes, bookRes] = await Promise.all([
        api("/api/listings" + (q.toString() ? "?" + q : "")),
        bookingsUrl ? api(bookingsUrl) : Promise.resolve({ items: [] })
      ]);
      setListings(listRes.items || []);
      setMyBookings(bookRes.items || []);
    } catch (err) {
      setNotice({ tone: "error", text: err.message });
    }
  }, [api, auth.token, category, areaFilter]);

  useEffect(() => { refresh(); }, [refresh]);

  useEffect(() => {
    if (auth.displayName) setBooking((b) => ({ ...b, customerName: auth.displayName }));
  }, [auth.displayName]);

  function prefillBooking(seed = {}) {
    const savedEmail = (globalThis.localStorage?.getItem(MY_EMAIL_KEY) || "").trim();
    setBooking((b) => ({ ...b, customerEmail: b.customerEmail || savedEmail, customerName: auth.displayName || b.customerName, ...seed }));
  }

  async function runAdvisor(overrideIssue, overrideCategory) {
    const text = String(overrideIssue ?? issue).trim();
    if (text.length < 3) {
      setNotice({ tone: "error", text: "Describe your problem in at least 3 characters." });
      return;
    }
    setBusy(true);
    setNotice({ tone: "neutral", text: "Preparing a safe solution plan…" });
    try {
      const out = await api("/api/home/advise", {
        method: "POST",
        body: JSON.stringify({ issue: text, category: (overrideCategory || category) === "ALL" ? "AUTO" : (overrideCategory || category), language: adviceLanguage })
      });
      setAdvice(out);
      setNotice({ tone: "success", text: "Plan ready — review safety guidance, PKR estimate and providers below." });
    } catch (err) {
      setNotice({ tone: "error", text: err.message || "Could not prepare a plan." });
    } finally {
      setBusy(false);
    }
  }
  runAdvisorRef.current = runAdvisor;

  function chooseProvider(listing) {
    setSelected(listing);
    prefillBooking({ issue: issue.trim() || advice?.title || "" });
    setBookingNotice(null);
  }

  async function submitBooking(event) {
    event.preventDefault();
    if (!selected) { setBookingNotice({ tone: "error", text: "Select an approved provider first." }); return; }
    const email = booking.customerEmail.trim().toLowerCase();
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      setBookingNotice({ tone: "error", text: "Enter a valid email so you can track this booking." });
      return;
    }
    setBookingNotice({ tone: "neutral", text: "Confirming booking…" });
    try {
      const idempotencyKey = globalThis.crypto?.randomUUID?.() || "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        return (c === "x" ? r : (r & 3 | 8)).toString(16);
      });
      const out = await api("/api/home/requests", {
        method: "POST",
        body: JSON.stringify({
          idempotencyKey, id: idempotencyKey, listingId: selected.id, ...booking, customerEmail: email,
          estimatedPkrMin: selected.pkrMin, estimatedPkrMax: selected.pkrMax
        })
      });
      try { globalThis.localStorage?.setItem(MY_EMAIL_KEY, email); } catch { /* storage disabled */ }
      const ref = String(out.request.id).slice(0, 4).toUpperCase();
      setBookingNotice({
        tone: "success",
        text: `Booking #HB-${ref} sent to ${selected.providerName}. Track it in "My Bookings" with ${email}.`
      });
      notify(`Booking sent to ${selected.providerName}.`);
      setSelected(null);
      await Promise.all([refresh(), loadAll()]);
    } catch (err) {
      setBookingNotice({ tone: "error", text: err.message || "Booking failed." });
    }
  }

  async function cancelBooking(id) {
    try {
      await api(`/api/home/requests/${encodeURIComponent(id)}/cancel`, { method: "POST", body: "{}" });
      notify("Booking cancelled.");
      await refresh();
    } catch (err) {
      notify(err.message || "Could not cancel booking.", "error");
    }
  }

  const dangerous = advice && (advice.safetyLevel === "CALL_PROFESSIONAL" || !advice.diyAllowed);
  const emergency = advice && advice.topic === "EMERGENCY";
  const hasMoney = advice && (Number(advice.estimate?.totalMax) || 0) > 0;
  const est = advice?.estimate || {};
  const ui = getUiText(lang);
  const hh = ui.homehelp;

  return (
    <div className="page-content rr-dual-page" dir={ui.dir}>
      <PageHeading eyebrow={hh.eyebrow} title={hh.title} description={hh.desc} />
      <div className="content-grid two-to-one">
        <Card>
          <SectionTitle eyebrow={hh.tabAdvisor} title={hh.issueLabel} />
          <form onSubmit={(e) => { e.preventDefault(); runAdvisor(); }} className="rr-form">
            <div className="rr-form-row">
              <label>{hh.issueLabel}
                <textarea rows={3} value={issue} maxLength={1000} placeholder={hh.issuePlaceholder}
                  onChange={(e) => setIssue(e.target.value)} />
              </label>
              <div className="rr-form-row">
                <label>{hh.categoryLabel}
                  <select value={category} onChange={(e) => setCategory(e.target.value)}>
                    {CATEGORIES.map((c) => <option value={c} key={c}>{hh.categories[c] || c}</option>)}
                  </select>
                </label>
                <label>{hh.replyLangLabel}
                  <select value={adviceLanguage} onChange={(e) => setAdviceLanguage(e.target.value)}>
                    <option value="auto">{ui.drawers.langAuto}</option><option value="en">{hh.langOptions.en}</option>
                    <option value="ur">{hh.langOptions.ur}</option><option value="roman_urdu">{hh.langOptions.roman_urdu}</option>
                  </select>
                </label>
              </div>
            </div>
            <div className="rr-chips">
              {ADVICE_EXAMPLES.map((x) => (
                <button type="button" className="rr-chip" key={x} onClick={() => { setIssue(x); runAdvisor(x); }}>{x}</button>
              ))}
            </div>
            <div className="rr-chips rr-voice-inline">
              <RecLocaleToggle value={recLocale} onChange={setRecLocale} />
              <VoiceMeter listening={voice.listening} elapsedMs={voice.elapsedMs} level={voice.level} />
            </div>
            <div className="rr-actions">
              <Button type="submit" tone="primary" reduceMotion disabled={busy}>{busy ? hh.checkingBtn : hh.askBtn}</Button>
              <Button type="button" tone="outline" reduceMotion
                onClick={() => { if (!voice.toggle(adviceLanguage === "ur" || recLocale === "ur-PK" ? "ur" : "auto", recLocale)) notify(ui.nav.voiceUnsupported, "warning"); }}>
                {voice.listening ? `◉ ${ui.drawers.speakStop}` : `🎙 ${ui.drawers.speakStart}`}
              </Button>
            </div>
          </form>
          {notice && <Message tone={notice.tone}>{notice.text}</Message>}

          {busy && !advice && <SkeletonCard rows={5} className="rr-advice-skeleton" />}

          {advice && (
            <div className="rr-advice">
              <Reveal>
                <div className={`rr-safety ${dangerous ? "danger" : "safe"}`} role="alert">
                  <strong>{emergency ? "⚠ STOP — Call a qualified professional / emergency service"
                    : dangerous ? "⚠ Safety check — a qualified technician must handle this"
                    : "✓ Safe DIY plan — proceed carefully"}</strong>
                  <p>{advice.warning}</p>
                </div>
              </Reveal>
              <Reveal delay={0.04}>
                <div className="rr-advice-head">
                  <div>
                    <p className="eyebrow">{advice.category} · {advice.topic} · {advice.language}</p>
                    <h3>{advice.title}</h3>
                    <p>{advice.diagnosis}</p>
                    <div className="rr-actions">
                      <Button type="button" tone="outline" reduceMotion
                        onClick={() => speak(`${advice.title}. ${advice.warning || ""}. ${(advice.steps || []).slice(0, 3).map((s) => s.text).join(". ")}`, advice.language || (lang === "ur" ? "ur" : "en"))}>
                        🔊 {ui.drawers.replay} ({lang === "ur" ? "آواز" : "TTS"})
                      </Button>
                    </div>
                  </div>
                  <div className="rr-estimate">
                    <span>Estimated total</span>
                    <strong>{hasMoney ? `${money(est.totalMin)} – ${money(est.totalMax)}` : "Professional quote"}</strong>
                    <small>{hasMoney ? `Parts ${money(est.partsMin)}–${money(est.partsMax)} + labour ${money(est.laborMin)}–${money(est.laborMax)}`
                      : "Safety first — do not attempt repair"}</small>
                  </div>
                </div>
              </Reveal>
              {hasMoney && (
                <Reveal delay={0.08}>
                  <PkrCostBar
                    parts={est.partsMin || 0}
                    labour={est.laborMin || 0}
                    buffer={Math.max(0, (est.totalMin || 0) - (est.partsMin || 0) - (est.laborMin || 0))}
                    reduceMotion={prefersReducedMotion()}
                  />
                </Reveal>
              )}
              <div className="rr-advice-cols">
                <div>
                  <h4>Solution plan ({advice.steps.length} steps)</h4>
                  <StepRailList steps={advice.steps} reduceMotion={prefersReducedMotion()} />
                  <h4>Prevention</h4>
                  <p>{advice.prevention}</p>
                </div>
                <div>
                  <h4>Parts &amp; approximate PKR</h4>
                  {(advice.parts || []).length ? (
                    <table className="rr-table"><thead><tr><th>Part</th><th>Qty</th><th>PKR</th></tr></thead>
                      <tbody>{advice.parts.map((p, i) => <tr key={i}><td>{p.name}</td><td>{p.qty}</td><td>{money(p.pkrMin)}–{money(p.pkrMax)}</td></tr>)}</tbody>
                    </table>
                  ) : <p className="rr-muted">A licensed technician will diagnose and quote the correct parts.</p>}
                  <h4>Tools &amp; time</h4>
                  <p>{(advice.tools || []).join(" · ")} · {advice.timeEstimate}</p>
                </div>
              </div>
              <h4>Approved local providers for {advice.category}</h4>
              {advice.listings.length
                ? (
                  <StaggerGroup className="rr-brands" amount="some">
                    {advice.listings.map((l) => (
                      <StaggerItem key={l.id} className="rr-brand-cell"><ProviderCard listing={l} onBook={chooseProvider} /></StaggerItem>
                    ))}
                  </StaggerGroup>
                )
                : <p className="rr-muted">No approved provider in this category yet. An administrator can approve listings in the Provider Portal.</p>}
            </div>
          )}
        </Card>

        <div className="rr-side-stack">
          {selected && (
            <Card>
              <SectionTitle eyebrow="BOOKING" title={selected.title} />
              <p className="rr-muted">{selected.providerName} · {money(selected.pkrMin)} – {money(selected.pkrMax)}</p>
              <form onSubmit={submitBooking} className="rr-form">
                <label>Issue<textarea rows={2} value={booking.issue} onChange={(e) => setBooking({ ...booking, issue: e.target.value })} required /></label>
                <label>Your name<input value={booking.customerName} onChange={(e) => setBooking({ ...booking, customerName: e.target.value })} required /></label>
                <label>Phone<input value={booking.customerPhone} onChange={(e) => setBooking({ ...booking, customerPhone: e.target.value })} placeholder="+923001234567" required /></label>
                <label>Your email (to track this booking)<input type="email" value={booking.customerEmail} onChange={(e) => setBooking({ ...booking, customerEmail: e.target.value })} placeholder="you@example.com" autoComplete="email" required /></label>
                <label>Address<textarea rows={2} value={booking.address} onChange={(e) => setBooking({ ...booking, address: e.target.value })} required /></label>
                <label>Preferred time<input value={booking.preferredTime} onChange={(e) => setBooking({ ...booking, preferredTime: e.target.value })} placeholder="Tomorrow 10am" /></label>
                <div className="rr-actions">
                  <Button type="submit" tone="primary" reduceMotion>Confirm &amp; book</Button>
                  <Button type="button" tone="text" reduceMotion onClick={() => setSelected(null)}>Cancel</Button>
                </div>
              </form>
              {bookingNotice && <Message tone={bookingNotice.tone}>{bookingNotice.text}</Message>}
            </Card>
          )}

          <Card>
            <SectionTitle eyebrow="MY BOOKINGS" title="Home service requests" />
            {myBookings.length ? myBookings.map((b) => (
              <div className="rr-booking-item" key={b.id}>
                <div className="rr-card-top"><strong>{b.listingTitle || b.listingId}</strong><Badge tone={b.status === "COMPLETED" ? "teal" : "navy"}>{b.status}</Badge></div>
                <p className="rr-muted">{b.issue} · {money(b.estimatedPkrMin)}–{money(b.estimatedPkrMax)}</p>
                {auth.token && (b.status === "REQUESTED" || b.status === "ACCEPTED") && (
                  <Button tone="outline" reduceMotion onClick={() => cancelBooking(b.id)}>Cancel</Button>
                )}
              </div>
            )) : <p className="rr-muted">No bookings yet. Book an approved provider above — then track it here with the email you booked with (or sign in).</p>}
          </Card>

          <Card>
            <SectionTitle eyebrow="LOCAL MARKETPLACE" title="Approved providers &amp; brands" />
            <div className="rr-form-row">
              <label>Category<select value={category} onChange={(e) => setCategory(e.target.value)}>
                {CATEGORIES.map((c) => <option value={c} key={c}>{c}</option>)}
              </select></label>
              <label>Area<input value={areaFilter} placeholder="Any area" onChange={(e) => setAreaFilter(e.target.value)} /></label>
            </div>
            <div className="rr-brands">
              {listings.map((l) => <ProviderCard key={l.id} listing={l} onBook={chooseProvider} />)}
            </div>
            {listings.length === 0 && <p className="rr-muted">No approved providers match these filters.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}

export function ProviderPortalPage({ api, auth, hasPermission, notify, loadAll, lang = "en" }) {
  const [form, setForm] = useState({ category: "ELECTRICAL", title: "", description: "", area: "", phone: "", pkrMin: 800, pkrMax: 3500 });
  const [notice, setNotice] = useState(null);
  const [mine, setMine] = useState([]);
  const [bookings, setBookings] = useState([]);
  const [allListings, setAllListings] = useState([]);

  const canCreate = Boolean(auth.token && hasPermission("listings.create"));
  const canApprove = Boolean(auth.token && hasPermission("listings.approve"));

  const refresh = useCallback(async () => {
    if (!canCreate) { setMine([]); setBookings([]); setAllListings([]); return; }
    try {
      const [m, b] = await Promise.all([api("/api/listings?mine=true"), api("/api/home/requests")]);
      setMine(m.items || []);
      setBookings(b.items || []);
      if (canApprove) {
        const a = await api("/api/listings?all=true");
        setAllListings(a.items || []);
      }
    } catch (err) {
      setNotice({ tone: "error", text: err.message });
    }
  }, [api, canCreate, canApprove]);

  useEffect(() => { refresh(); }, [refresh]);

  async function publish(event) {
    event.preventDefault();
    setNotice({ tone: "neutral", text: "Publishing…" });
    try {
      const out = await api("/api/listings", { method: "POST", body: JSON.stringify(form) });
      setNotice({ tone: "success", text: `Listing ${out.listing.id} submitted (${out.listing.status}).` });
      notify(`Listing ${out.listing.status.toLowerCase()}.`);
      setForm({ category: "ELECTRICAL", title: "", description: "", area: "", phone: "", pkrMin: 800, pkrMax: 3500 });
      await Promise.all([refresh(), loadAll()]);
    } catch (err) {
      setNotice({ tone: "error", text: err.message || "Could not publish listing." });
    }
  }

  async function changeBooking(id, action) {
    try {
      await api(`/api/home/requests/${encodeURIComponent(id)}/${action}`, { method: "POST", body: "{}" });
      notify(`Booking ${action}ed.`);
      await Promise.all([refresh(), loadAll()]);
    } catch (err) {
      notify(err.message || "Could not update booking.", "error");
    }
  }

  async function changeListing(id, action) {
    try {
      await api(`/api/listings/${encodeURIComponent(id)}/${action}`, { method: "POST", body: "{}" });
      notify(`Listing ${action}d.`);
      await Promise.all([refresh(), loadAll()]);
    } catch (err) {
      notify(err.message || "Could not update listing.", "error");
    }
  }

  const pending = allListings.filter((l) => l.status === "PENDING");
  const approved = allListings.filter((l) => l.status === "APPROVED");

  const uiProv = getUiText(lang);
  return (
    <div className="page-content rr-dual-page" dir={uiProv.dir}>
      <PageHeading eyebrow={uiProv.provider.eyebrow} title={uiProv.provider.title}
        description={uiProv.provider.desc} />
      <div className="content-grid two-to-one">
        <div className="rr-side-stack">
          <Card>
            <div className="rr-card-top"><SectionTitle eyebrow="INCOMING BOOKINGS" title="Jobs assigned to you" /><Badge tone="navy">{canCreate ? `${auth.role} desk` : "Sign in required"}</Badge></div>
            {bookings.length ? bookings.map((b) => (
              <div className="rr-booking-item" key={b.id}>
                <div className="rr-card-top"><strong>{b.issue}</strong><Badge tone={b.status === "COMPLETED" ? "teal" : "navy"}>{b.status}</Badge></div>
                <p className="rr-muted">{b.customerName} · 📍 {b.address} · 💰 {money(b.estimatedPkrMin)}–{money(b.estimatedPkrMax)} · 🕒 {b.preferredTime || "Flexible"}</p>
                <div className="rr-actions">
                  {b.status === "REQUESTED" && <Button tone="primary" reduceMotion onClick={() => changeBooking(b.id, "accept")}>Accept</Button>}
                  {b.status === "ACCEPTED" && <Button tone="primary" reduceMotion onClick={() => changeBooking(b.id, "complete")}>Complete</Button>}
                  {(b.status === "REQUESTED" || b.status === "ACCEPTED") && <Button tone="outline" reduceMotion onClick={() => changeBooking(b.id, "cancel")}>Cancel</Button>}
                </div>
              </div>
            )) : <p className="rr-muted">No bookings yet.</p>}
          </Card>

          {canApprove && (
            <Card>
              <SectionTitle eyebrow="APPROVAL QUEUE" title="Review provider listings" />
              {pending.length ? pending.map((l) => (
                <div className="rr-booking-item" key={l.id}>
                  <div className="rr-card-top"><strong>{l.title}</strong><Badge tone="coral">PENDING</Badge></div>
                  <p className="rr-muted">{l.providerName} ({l.providerUsername}) · {l.category} · {l.area} · ☎ {l.phone} · {money(l.pkrMin)}–{money(l.pkrMax)}</p>
                  <p>{l.description}</p>
                  <div className="rr-actions">
                    <Button tone="primary" reduceMotion onClick={() => changeListing(l.id, "approve")}>Approve</Button>
                    <Button tone="outline" reduceMotion onClick={() => changeListing(l.id, "suspend")}>Reject</Button>
                  </div>
                </div>
              )) : <p className="rr-muted">No pending listings.</p>}
              {approved.length > 0 && (
                <details className="rr-approved-list">
                  <summary>Approved listings ({approved.length}) — click to suspend</summary>
                  {approved.map((l) => (
                    <div className="rr-card-top" key={l.id}>
                      <span>{l.providerName} · {l.title}</span>
                      <Button tone="text" reduceMotion onClick={() => changeListing(l.id, "suspend")}>Suspend</Button>
                    </div>
                  ))}
                </details>
              )}
            </Card>
          )}
        </div>

        <div className="rr-side-stack">
          <Card>
            <SectionTitle eyebrow="PUBLISH SERVICE" title="Add your provider listing" />
            {!canCreate && <Message tone="neutral">Sign in with a provider, coordinator or administrator account to publish a listing. Try plumber / plumber123.</Message>}
            <form onSubmit={publish} className="rr-form">
              <div className="rr-form-row">
                <label>Category<select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                  {CATEGORIES.filter((c) => c !== "ALL").map((c) => <option value={c} key={c}>{c}</option>)}
                </select></label>
                <label>Service area<input value={form.area} placeholder="e.g. Sector A & C" onChange={(e) => setForm({ ...form, area: e.target.value })} required /></label>
              </div>
              <label>Listing title<input value={form.title} placeholder="Tap, mixer & pipe repair" onChange={(e) => setForm({ ...form, title: e.target.value })} required /></label>
              <label>Description<textarea rows={3} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} required /></label>
              <label>Phone<input value={form.phone} placeholder="+923001234567" onChange={(e) => setForm({ ...form, phone: e.target.value })} required /></label>
              <div className="rr-form-row">
                <label>PKR min<input type="number" min="0" value={form.pkrMin} onChange={(e) => setForm({ ...form, pkrMin: Number(e.target.value) })} required /></label>
                <label>PKR max<input type="number" min="0" value={form.pkrMax} onChange={(e) => setForm({ ...form, pkrMax: Number(e.target.value) })} required /></label>
              </div>
              <Button type="submit" tone="primary" reduceMotion disabled={!canCreate}>Publish listing</Button>
            </form>
            {notice && <Message tone={notice.tone}>{notice.text}</Message>}
          </Card>

          <Card>
            <SectionTitle eyebrow="MY CATALOGUE" title="Your published services" />
            {mine.length ? mine.map((l) => (
              <div className="rr-booking-item" key={l.id}>
                <div className="rr-card-top"><strong>{l.title}</strong><Badge tone={l.status === "APPROVED" ? "teal" : "coral"}>{l.status}</Badge></div>
                <p className="rr-muted">{l.category} · {l.area} · {money(l.pkrMin)}–{money(l.pkrMax)}</p>
              </div>
            )) : <p className="rr-muted">No listings published under this account yet.</p>}
          </Card>
        </div>
      </div>
    </div>
  );
}

export function AiDrawers({ open, onClose, api, auth, lang, notify, loadAll, reduceMotion }) {
  const [aiMessages, setAiMessages] = useState([]);
  const [aiInput, setAiInput] = useState("");
  const [aiSlots, setAiSlots] = useState({});
  const [aiMissing, setAiMissing] = useState([]);
  const [aiReady, setAiReady] = useState(false);
  const [aiEngine, setAiEngine] = useState("AI Local Trained");
  const [aiPlan, setAiPlan] = useState(null);
  const [aiAction, setAiAction] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [copilotMessages, setCopilotMessages] = useState([]);
  const [copilotInput, setCopilotInput] = useState("");
  const [copilotEngine, setCopilotEngine] = useState("Grounded Local Copilot");
  const [voiceLang, setVoiceLang] = useState("auto");
  const [recLocale, setRecLocale] = useState("en-US");
  const [interim, setInterim] = useState("");
  const [muted, setMutedState] = useState(() => isMuted());
  const [speaking, setSpeaking] = useState(false);
  const [bookingId, setBookingId] = useState("");
  const aiScrollRef = useRef(null);
  const copilotScrollRef = useRef(null);
  const spokeForOpenRef = useRef(false);
  const sendAiRef = useRef(null);
  const lastProblemRef = useRef("");

  const onInterim = useCallback((text) => setInterim(text ? "Hearing: " + text : ""), []);
  const onVoice = useCallback((text) => sendAiRef.current?.(text), []);
  const voice = useVoice(onVoice, onInterim);
  useEffect(() => { setRecLocale(voiceLang === "ur" ? "ur-PK" : "en-US"); }, [voiceLang]);

  const speakOpts = { reducedMotion: reduceMotion || prefersReducedMotion() };
  async function speakReply(text, replyLang, extra = {}) {
    setSpeaking(true);
    try {
      await speak(text, replyLang || voiceLang, { ...speakOpts, ...extra });
    } finally {
      setSpeaking(false);
    }
  }

  useEffect(() => {
    const ref = open === "ai" ? aiScrollRef : copilotScrollRef;
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight;
  }, [aiMessages.length, copilotMessages.length, open]);

  // Bilingual opening prompt once per Rahat AI open; English + اردو spoken once unless muted/reduced motion.
  useEffect(() => {
    if (open !== "ai") { spokeForOpenRef.current = false; return; }
    const name = auth.displayName || auth.username || "";
    const greeting = openingPrompt(name);
    setAiMessages([{ role: "assistant", text: greeting }]);
    setAiSlots({}); setAiMissing([]); setAiReady(false); setAiAction("");
    setInterim("");
    if (!spokeForOpenRef.current && !isMuted() && !speakOpts.reducedMotion) {
      spokeForOpenRef.current = true;
      const [english, urdu] = greeting.split("\n");
      // Queued browser TTS reads both lines once; autoplay rules apply on the opening user gesture.
      speakText(english, "en", { serverTtsUrl: null, queue: true, reducedMotion: speakOpts.reducedMotion }).catch(() => {});
      if (urdu) speakText(urdu, "ur", { serverTtsUrl: null, queue: true, reducedMotion: speakOpts.reducedMotion }).catch(() => {});
    }
  }, [open, auth.displayName, auth.username, reduceMotion]);

  async function sendAi(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return;
    lastProblemRef.current = text;
    voice.stop();
    setAiMessages((m) => [...m, { role: "user", text }]);
    setAiInput("");
    setInterim("");
    setAiPlan(null);
    setAiAction("");
    setAiBusy(true);
    try {
      const out = await api("/api/ai/chat", {
        method: "POST",
        body: JSON.stringify({ mode: "resident_intake", language: voiceLang, message: text, currentSlots: aiSlots })
      });
      const safety = out.safetyLevel || null;
      const plan = out.solutionPlan || planFromRefs(out.dataReferences, safety);
      const services = out.suggestedServices || (plan ? (out.dataReferences?.listings || []) : []);
      setAiSlots(out.extractedSlots || {});
      setAiMissing(out.missingSlots || []);
      setAiReady(Boolean(out.readyToSubmit));
      setAiAction(out.suggestedAction || "");
      setAiPlan(out.dataReferences || null);
      setAiEngine(out.engineUsed === "llm" ? "AI Online" : "AI Local Trained");
      setAiMessages((m) => [...m, {
        role: "assistant",
        text: out.reply,
        safetyLevel: safety,
        plan,
        services
      }]);
      speakReply(out.reply, out.language || voiceLang);
    } catch (err) {
      setAiMessages((m) => [...m, { role: "assistant", text: "Sorry — " + (err.message || "I could not process that.") + " You can still use the Request help form." }]);
    } finally {
      setAiBusy(false);
    }
  }
  sendAiRef.current = sendAi;

  /** One-click booking from a Suggested Services card inside an AI reply. */
  async function bookService(listing) {
    setBookingId(listing.id);
    try {
      const id = globalThis.crypto?.randomUUID?.() || "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (c) => {
        const r = Math.random() * 16 | 0;
        return (c === "x" ? r : (r & 3 | 8)).toString(16);
      });
      const area = String(listing.area || "Unspecified");
      const landmark = String(aiSlots.landmark || "").trim();
      const issue = String(lastProblemRef.current || aiPlan?.diagnosis || listing.title || "Home service request").trim().slice(0, 600);
      const out = await api("/api/home/requests", {
        method: "POST",
        body: JSON.stringify({
          id, listingId: listing.id,
          issue: issue.length >= 3 ? issue : String(listing.title || "Home service request"),
          customerName: auth.displayName || auth.username || "Guest Resident",
          customerPhone: String(aiSlots.phone || ""),
          address: landmark ? `${landmark}, ${area}` : `${area} — booked via Rahat AI`,
          estimatedPkrMin: listing.pkrMin, estimatedPkrMax: listing.pkrMax
        })
      });
      setAiMessages((m) => [...m, { role: "assistant", text: `Booked ${listing.title} with ${listing.providerName}! Reference ${out.request.id.slice(0, 8).toUpperCase()} · ${out.request.status}.` }]);
      notify("Home service booked via Rahat AI.");
      await loadAll?.();
    } catch (err) {
      notify(err.message || "Could not book service.", "error");
    } finally {
      setBookingId("");
    }
  }

  async function confirmSend() {
    const s = aiSlots;
    const rawNeed = String(s.needType || "RESCUE").toUpperCase();
    const mappedNeed = rawNeed === "WATER" ? "FOOD" : (["RESCUE", "MEDICAL", "FOOD", "SHELTER"].includes(rawNeed) ? rawNeed : "RESCUE");
    const extraNote = rawNeed === "WATER" ? "Submitted via Rahat AI (Drinking water needed)" : "Submitted via Rahat AI companion";
    try {
      const out = await api("/api/requests", {
        method: "POST",
        body: JSON.stringify({
          location: String(s.landmark || "Nearby landmark"), area: s.sector || "Unspecified",
          householdSize: Number(s.householdSize || 1), need: mappedNeed,
          medical: mappedNeed === "MEDICAL", children: Boolean(s.childrenFlag), elderly: Boolean(s.elderlyFlag),
          notes: extraNote
        })
      });
      setAiMessages((m) => [...m, { role: "assistant", text: lang === "ur"
        ? `درخواست بھیج دی گئی! آپ کا ٹکٹ نمبر ${out.request.id} ہے۔`
        : `Confirmed and sent! Your rescue ticket is ${out.request.id} (status: ${out.request.status}).` }]);
      setAiSlots({}); setAiMissing([]); setAiReady(false);
      notify(lang === "ur" ? "مدد کی درخواست بھیج دی گئی۔" : "Rescue request sent via Rahat AI.");
      await loadAll();
    } catch (err) {
      notify(err.message || "Could not submit request.", "error");
    }
  }

  async function askCopilot(raw) {
    const text = String(raw ?? "").trim();
    if (!text) return;
    setCopilotMessages((m) => [...m, { role: "user", text }]);
    setCopilotInput("");
    try {
      const out = await api("/api/ai/chat", {
        method: "POST",
        body: JSON.stringify({ mode: "coordinator_copilot", language: "en", message: text })
      });
      setCopilotEngine(out.engineUsed === "llm" ? "Copilot Online (LLM)" : "Grounded Local Copilot");
      setCopilotMessages((m) => [...m, { role: "assistant", text: out.reply }]);
    } catch (err) {
      setCopilotMessages((m) => [...m, { role: "assistant", text: err.status === 403
        ? "Coordinator Copilot requires a coordinator or administrator sign-in. Sign in on the Team account page, then ask again."
        : "Copilot could not answer: " + (err.message || "error") }]);
    }
  }

  const entries = Object.entries(aiSlots).filter(([, v]) => v !== null && v !== undefined && v !== "");
  const ui = getUiText(lang);
  const dr = ui.drawers;

  return (
    <AnimatePresence>
      {open && <motion.div key={open} className="rr-drawer-layer"
        initial={reduceMotion ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: reduceMotion ? 0 : 0.18 }}>
        <div className="rr-drawer-backdrop" onClick={onClose} />
        <motion.aside className={`rr-drawer ${open === "copilot" ? "copilot" : ""}`}
          dir={ui.dir}
          role="dialog" aria-modal="true" aria-label={open === "ai" ? dr.aiTitle : dr.copilotTitle}
          initial={reduceMotion ? false : { x: "100%", opacity: 0.65 }}
          animate={{ x: 0, opacity: 1 }}
          exit={reduceMotion ? { opacity: 0 } : { x: "100%", opacity: 0 }}
          transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 280, damping: 32 }}>
        <div className="rr-card-top">
          <div>
            <p className="eyebrow">{open === "ai" ? dr.aiTitle : dr.copilotTitle}</p>
            <h3>{open === "ai"
              ? (lang === "ur" ? "السلام علیکم! میں کیا مدد کروں؟" : "Assalam-o-Alaikum! How can I help?")
              : (lang === "ur" ? "براہِ راست ڈیسک معلومات" : "Grounded desk answers")}</h3>
            <span className={`rr-engine ${open === "ai" && aiEngine.includes("Online") || open === "copilot" && copilotEngine.includes("Online") ? "online" : "offline"}`}>
              {open === "ai"
                ? (aiEngine.includes("Online") ? dr.onlinePill : dr.localPill)
                : copilotEngine}
            </span>
          </div>
          <Button tone="outline" reduceMotion onClick={() => { voice.stop(); onClose(); }}>{dr.close} ✕</Button>
        </div>

        {open === "ai" ? (
          <>
            <div className="rr-voice-lang" role="group" aria-label="Voice language">
              {LANG_OPTIONS.map((opt) => (
                <button key={opt.value} type="button" className={`rr-voice-lang-btn ${voiceLang === opt.value ? "active" : ""}`} aria-pressed={voiceLang === opt.value} onClick={() => setVoiceLang(opt.value)}>
                  {opt.flag} {opt.label}
                </button>
              ))}
            </div>
            <div className="rr-messages" ref={aiScrollRef}>
              {aiMessages.map((m, i) => (
                <div key={i} className="rr-message-block">
                  <div dir={dirForText(m.text)} className={`rr-bubble ${m.role}`}>{m.text}</div>
                  {m.role === "assistant" && m.plan && (
                    <AiPlanCard plan={m.plan} safetyLevel={m.safetyLevel} services={m.services}
                      bookingId={bookingId} onBook={bookService} reduceMotion={reduceMotion} />
                  )}
                </div>
              ))}
            </div>
            {(entries.length > 0 || aiMissing.length > 0) && (
              <div className="rr-slots">
                <strong>Extracted request details</strong>
                <div className="rr-chips">{entries.map(([k, v]) => <span className="rr-chip" key={k}><b>{k}</b> {String(v)}</span>)}</div>
                {aiMissing.length ? <p className="rr-warn">Still needed: {aiMissing.join(", ")}</p> : <p className="rr-ready">All required details captured ✓</p>}
              </div>
            )}
            {aiPlan && Array.isArray(aiPlan.steps) && aiPlan.steps.length > 0 && !aiMessages.some((m) => m.plan) && (
              <div className="rr-plan" aria-label="Detailed solution plan">
                <div className="rr-plan-head">
                  <span className={`rr-plan-badge ${aiPlan.diyAllowed === false ? "pro" : "diy"}`}>
                    {aiPlan.diyAllowed === false ? "⚠ Professional help needed" : "✓ Do-it-yourself plan"}
                  </span>
                  {aiPlan.title ? <strong className="rr-plan-title">{aiPlan.title}</strong> : null}
                </div>
                {aiPlan.warning ? <p className="rr-plan-warn">{aiPlan.warning}</p> : null}
                {aiPlan.diagnosis ? <p className="rr-plan-diag">{aiPlan.diagnosis}</p> : null}
                <ol className="rr-plan-steps">
                  {aiPlan.steps.slice(0, 6).map((s, i) => <li key={i}>{typeof s === "string" ? s : s.text}</li>)}
                </ol>
                {aiPlan.estimate && (aiPlan.estimate.totalMin || aiPlan.estimate.totalMax) ? (
                  <p className="rr-plan-cost">Estimated cost: <b>PKR {aiPlan.estimate.totalMin}–{aiPlan.estimate.totalMax}</b> (parts + labour).</p>
                ) : null}
                {aiPlan.prevention ? <p className="rr-plan-tip">Tip: {aiPlan.prevention}</p> : null}
              </div>
            )}
            {aiReady && <button type="button" className="rr-confirm-glow" disabled={aiBusy} onClick={confirmSend}>{dr.confirmSendRequest}</button>}
            <div className="rr-services">
              <span className="rr-services-label">{lang === "ur" ? "فوری مدد کے موضوعات — ٹیپ کریں" : "How we can help — tap a service / ہماری خدمات"}</span>
              <div className="rr-chips">
                {SERVICE_SUGGESTIONS.map((s) => (
                  <button type="button" className="rr-chip rr-chip-service" key={s.label} onClick={() => sendAi(s.ask)}>{s.label}</button>
                ))}
              </div>
            </div>
            <div className="rr-chips rr-drawer-chips">
              {AI_PROMPTS.map((p) => <button type="button" className="rr-chip" key={p} onClick={() => sendAi(p)}>{p.slice(0, 42)}…</button>)}
            </div>
            <div className="rr-voice-deck">
              <div className="rr-voice-controls">
                <span className={`rr-wave-ring ${voice.listening ? "listening" : ""} ${speaking ? "speaking" : ""}`} aria-hidden="true">
                  <svg viewBox="0 0 44 44"><circle cx="22" cy="22" r="16" fill="none" stroke="currentColor" strokeWidth="1.5"/><circle cx="22" cy="22" r="11" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="4 4"/></svg><i/>
                </span>
                <button type="button" className={`rr-voice-btn mic ${voice.listening ? "active" : ""}`} onClick={() => {
                  if (!voice.toggle(voiceLang, recLocale)) notify(ui.nav.voiceUnsupported, "warning");
                }}>{voice.listening ? `◉ ${dr.speakStop}` : `🎙 ${dr.speakStart} (${recLocale})`}</button>
                <button type="button" className="rr-voice-btn" onClick={() => replayLastSpoken({ serverTtsUrl: "/api/tts", ...speakOpts })}>↺ {dr.replay}</button>
                <button type="button" className="rr-voice-btn" aria-pressed={muted} onClick={() => {
                  const next = !muted;
                  setMuted(next);
                  setMutedState(next);
                }}>{muted ? `🔇 ${dr.mute}` : `🔊 ${dr.unmute}`}</button>
              </div>
              <div className="rr-voice-status">
                <RecLocaleToggle value={recLocale} onChange={setRecLocale} />
                <VoiceMeter listening={voice.listening} elapsedMs={voice.elapsedMs} level={voice.level} />
              </div>
              <p className="rr-voice-interim" aria-live="polite">{interim}</p>
            </div>
            <form className="rr-compose" onSubmit={(e) => { e.preventDefault(); sendAi(aiInput); }}>
              <input value={aiInput} dir={voiceLang === "ur" || lang === "ur" ? "rtl" : "ltr"} placeholder={voiceLang === "ur" ? "اردو میں لکھیں یا بولیں…" : voiceLang === "roman-ur" ? "Roman Urdu mein likhein ya bolein…" : dr.typePlaceholder} onChange={(e) => setAiInput(e.target.value)} />
              <Button type="submit" tone="primary" reduceMotion disabled={aiBusy}>{dr.send}</Button>
            </form>
          </>
        ) : (
          <>
            <div className="rr-messages" ref={copilotScrollRef}>
              {copilotMessages.length === 0 && <div className="rr-bubble assistant">Ask me about fleet availability, urgent cases, sector load or food stock. Every answer is grounded in live desk records.</div>}
              {copilotMessages.map((m, i) => <div key={i} className={`rr-bubble ${m.role}`}>{m.text}</div>)}
            </div>
            <div className="rr-chips rr-drawer-chips">
              {COPILOT_ASKS.map((p) => <button type="button" className="rr-chip" key={p} onClick={() => askCopilot(p)}>{p}</button>)}
            </div>
            <form className="rr-compose" onSubmit={(e) => { e.preventDefault(); askCopilot(copilotInput); }}>
              <input value={copilotInput} placeholder="Ask the desk…" onChange={(e) => setCopilotInput(e.target.value)} />
              <Button type="submit" tone="primary" reduceMotion>Ask</Button>
            </form>
          </>
        )}
        </motion.aside>
      </motion.div>}
    </AnimatePresence>
  );
}
