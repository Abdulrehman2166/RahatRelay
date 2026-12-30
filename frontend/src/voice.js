/**
 * RahatRelay Voice System — v2
 * ════════════════════════════
 * Two-way voice interface: STT (Speech-to-Text) + TTS (Text-to-Speech)
 * across English, Urdu script (ur-PK), and Roman Urdu.
 *
 * Key design decisions
 * ─────────────────────
 * • Zero external packages or CDN assets — offline-first.
 * • TTS uses browser speechSynthesis with a smart voice picker; if
 *   ELEVENLABS_API_KEY or OPENAI_API_KEY are present in the Vite env
 *   the caller can pass a serverTtsUrl hook and we'll POST there first.
 * • Roman Urdu → we set lang to "ur-PK" so the browser tries an Urdu
 *   voice, then fall back to English if none found.
 * • prefers-reduced-motion respected: TTS is silenced, STT still works.
 * • All functions are pure JS (no React); consumed by voice.js consumers.
 */

// ─── Number word maps (EN + UR + Roman UR) ───────────────────────────────────
const NUMBER_WORDS = {
  one:1,     ek:1,    aik:1,   "ایک":1,
  two:2,     do:2,    "دو":2,
  three:3,   teen:3,  "تین":3,
  four:4,    char:4,  chaar:4, "چار":4,
  five:5,    paanch:5,panch:5, "پانچ":5,
  six:6,     chhe:6,  che:6,   chay:6,  "چھ":6,
  seven:7,   saat:7,  sat:7,   "سات":7,
  eight:8,   aath:8,  ath:8,   "آٹھ":8,
  nine:9,    nau:9,   "نو":9,
  ten:10,    das:10,  "دس":10,
  eleven:11, gyarah:11, "گیارہ":11,
  twelve:12, barah:12,  "بارہ":12,
  fifteen:15,pandrah:15,"پندرہ":15,
  twenty:20, bees:20,   "بیس":20,
  thirty:30, tees:30,   "تیس":30,
};

// ─── Language detection ───────────────────────────────────────────────────────
const URDU_SCRIPT_RE    = /[\u0600-\u06FF]/;
const ROMAN_URDU_RE = /\b(paani|pani|madad|bachao|bacha|ammi|ami|abbu|abu|baba|dada|dadi|nana|nani|walid|walida|bimar|beemar|dawai|dawa|mariz|khanay|khana|roti|rashan|log|afraad|aadmi|ghar|chhat|doob|phans|ghus|jaldi|foran|bhai|behen|zaroorat|hain|gaya|gayi|karo|batao|mein|main|aur|se|par|ke|ki|ka|bijli|changari|nal|nalka|tonti|tapak|tipta|geyser|pankha|deewar|darar)\b/i;

export function detectLanguage(text) {
  const s = String(text || "");
  if (URDU_SCRIPT_RE.test(s))   return "ur";
  if (ROMAN_URDU_RE.test(s))    return "roman-ur";
  return "en";
}

// ─── Slot extraction (unchanged from v1, fully trilingual) ───────────────────
export function parseVoiceTranscript(rawTranscript) {
  const text  = String(rawTranscript || "").trim().replace(/\s+/g, " ");
  const lower = text.toLowerCase();

  // 1. Area / Sector
  let area = null;
  const explicitSector = lower.match(/(?:sector|sec|ilaqa|block|سیکٹر)\s*[-:]?\s*([abcd]|1|2|3|4|اے|بی|سی|ڈی)/i);
  if (explicitSector) {
    const tok = explicitSector[1].toUpperCase();
    area = { A:"Sector A",B:"Sector B",C:"Sector C",D:"Sector D",
             1:"Sector A",2:"Sector B",3:"Sector C",4:"Sector D",
             "اے":"Sector A","بی":"Sector B","سی":"Sector C","ڈی":"Sector D" }[tok] || null;
  }
  if (!area) {
    if (/\b(canal|govt school|government school|riverbend|street 4|nahar)\b|نہر|سرکاری اسکول/.test(lower)) area = "Sector A";
    else if (/\b(gulshan|market bridge|riverbank|pul|depot)\b|گلشن|پل/.test(lower)) area = "Sector B";
    else if (/\b(north market|bakery|highland|bus stand|adda|clinic)\b|بیکری|بس اسٹینڈ/.test(lower)) area = "Sector C";
    else if (/\b(mosque|masjid|school road|east park|drainage|pumping)\b|مسجد/.test(lower)) area = "Sector D";
  }

  // 2. Household size
  let householdSize = null;
  const digitUnit = lower.match(/\b(\d{1,3})\s*(?:people|persons|members|family|adults|residents|log|afraad|aadmi|bande|ghar walay|لوگ|افراد|بندے)\b/);
  const familyOf  = lower.match(/\b(?:family|household|group|ghar|khandan)\s*(?:of|mein|me)?\s*(\d{1,3})\b/);
  if (digitUnit)  householdSize = Number(digitUnit[1]);
  else if (familyOf) householdSize = Number(familyOf[1]);
  else {
    const wordKeys = Object.keys(NUMBER_WORDS).join("|");
    const wordUnit = lower.match(new RegExp(`\\b(${wordKeys})\\s*(?:people|persons|members|family|adults|residents|log|afraad|aadmi|bande)\\b`, "i"));
    if (wordUnit) householdSize = NUMBER_WORDS[wordUnit[1].toLowerCase()];
    else {
      const pureNum = lower.match(/^\s*(\d{1,2})\s*(?:log|afraad|people)?\s*$/);
      if (pureNum) householdSize = Number(pureNum[1]);
      else {
        const standalone = lower.match(new RegExp(`\\b(${wordKeys})\\b`, "i"));
        if (standalone) householdSize = NUMBER_WORDS[standalone[1].toLowerCase()];
        else {
          const anyDigit = lower.match(/\b(\d{1,2})\b/);
          if (anyDigit && !/sector\s*\d/i.test(lower)) householdSize = Number(anyDigit[1]);
        }
      }
    }
  }
  if (householdSize !== null && Number.isFinite(householdSize)) {
    householdSize = Math.max(1, Math.min(30, householdSize));
  } else {
    householdSize = null;
  }

  // 3. Vulnerability flags
  const medical  = /\b(medical|medicine|doctor|hospital|ambulance|injured|hurt|pregnant|bleeding|sick|insulin|fever|dialysis|oxygen|first aid|bimar|beemar|dawai|dawa|zakhmi|mariz|tabiyat|bukhar|ilaaj|hamila)\b|بیمار|دوا|زخمی|حاملہ|بخار|طبی/.test(lower);
  const children = /\b(child|children|kid|kids|baby|babies|infant|toddler|newborn|son|daughter|bacha|bachay|bachon|bache|bachi|munna|chotay)\b|بچہ|بچے|بچوں|بچی/.test(lower);
  const elderly  = /\b(elder|elderly|older|senior|aged|grandmother|grandfather|grandma|grandpa|buzurg|boodha|boodhi|ammi|ami|abbu|abu|dada|dadi|nana|nani|walid|walida)\b|بزرگ|بوڑھا|امی|ابو|دادا|دادی|نانا|نانی|والد|والدہ/.test(lower);

  // 4. Need type
  let need = null;
  const floodWords = /\b(rescue|trapped|stuck|evacuat|boat|drown|roof|rooftop|water rising|flood|flooded|sailab|doob|phans|ghus|chhat|kashti|bachao)\b|سیلاب|ڈوب|پھنس|کشتی|بچاؤ|چھت/.test(lower);
  const waterWords = /\b(paani|pani|پانی)\b/.test(lower);
  const drinkWater = /\b(drinking water|clean water|peene ka pani|saaf pani)\b|پینے کا پانی|صاف پانی/.test(lower);
  if (medical)                      need = "MEDICAL";
  else if (floodWords || (waterWords && !drinkWater)) need = "RESCUE";
  else if (/\b(food|ration|hungry|meal|bread|milk|supplies|khana|khanay|roti|rashan|doodh)\b|کھانا|راشن|روٹی|بھوک/.test(lower) || drinkWater) need = "FOOD";
  else if (/\b(shelter|tent|camp|blanket|place to stay|panah|khaima|tambu|kambal)\b|پناہ|خیمہ|کمبل/.test(lower)) need = "SHELTER";

  return {
    area, householdSize, need, medical, children, elderly,
    locationHint: area ? `${area} (Voice intake)` : null,
    notes: text.slice(0, 400),
  };
}

// ─── Voice command matcher ────────────────────────────────────────────────────
export function matchVoiceCommand(rawTranscript) {
  const raw = String(rawTranscript || "").trim();
  const n   = raw.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!n) return { type: "UNKNOWN", raw };

  const NAV = [
    [/^(go to |open |show )?(command|dispatch|command desk|dispatch desk)$|go to command|open dispatch/, "command", "Dispatch desk"],
    [/^(go to |open |show )?(relief|food|supplies|food and supplies)$|open relief|go to relief/, "relief", "Food & supplies"],
    [/^(go to |open |show )?(tracker|track|track request)$|open tracker|go to tracker/, "tracker", "Track request"],
    [/^(go to |open |show )?(home|landing|overview)$|open home|go to home/, "home", "Home"],
    [/^(go to |open |show )?(logbook|audit|activity|activity record)$|open logbook|go to logbook/, "logbook", "Activity record"],
    [/^(go to |open |show )?(resident|request help|help form)$|open resident|go to resident/, "resident", "Request help"],
    [/^(go to |open |show )?(account|sign in|login)$|open account/, "account", "Sign in / account"],
  ];
  for (const [re, page, label] of NAV) {
    if (re.test(n)) return { type: "NAVIGATE", page, label, raw };
  }

  if (/run crisis surge|start crisis surge|^crisis surge$/.test(n))
    return { type: "RUN_SURGE", label: "Run Crisis Surge", raw };
  if (/verify ledger|verify audit|check ledger/.test(n))
    return { type: "VERIFY_LEDGER", label: "Verify Ledger Integrity", raw };
  if (/generate sitrep|situation report|open sitrep/.test(n))
    return { type: "GENERATE_SITREP", label: "Generate SITREP", raw };

  if (/flood level (emergency|severe|critical|max)/.test(n)) return { type:"SET_FLOOD", severity:"EMERGENCY", label:"Flood level: Severe flooding", raw };
  if (/flood level (high|warning)/.test(n))                   return { type:"SET_FLOOD", severity:"WARNING",   label:"Flood level: Flood warning", raw };
  if (/flood level (watch|medium|moderate)/.test(n))          return { type:"SET_FLOOD", severity:"WATCH",     label:"Flood level: Watch", raw };
  if (/flood level (normal|calm|low|dry|clear)/.test(n))      return { type:"SET_FLOOD", severity:"CALM",      label:"Flood level: Calm", raw };

  return { type: "UNKNOWN", raw };
}

// ─── TTS Engine ───────────────────────────────────────────────────────────────
let _urVoice  = null;  // cached ur-PK / ur-IN voice
let _enVoice  = null;  // cached en-US / en-GB voice
let _voicesLoaded = false;
let _muted = false;
let _lastSpokenText = "";

function loadVoices() {
  if (_voicesLoaded) return;
  if (typeof speechSynthesis === "undefined") return;
  const voices = speechSynthesis.getVoices();
  if (!voices.length) return;
  _voicesLoaded = true;

  // Best Urdu voice: prefer ur-PK, then ur-IN, then any "urdu"
  _urVoice = voices.find(v => v.lang === "ur-PK")
    || voices.find(v => v.lang === "ur-IN")
    || voices.find(v => v.lang.startsWith("ur"))
    || voices.find(v => v.name.toLowerCase().includes("urdu"))
    || null;

  // Best English voice: prefer en-US Google / en-GB, then any en-*
  _enVoice = voices.find(v => v.lang === "en-US" && v.name.toLowerCase().includes("google"))
    || voices.find(v => v.lang === "en-US" && v.name.toLowerCase().includes("microsoft"))
    || voices.find(v => v.lang === "en-GB")
    || voices.find(v => v.lang === "en-US")
    || voices.find(v => v.lang.startsWith("en"))
    || null;
}

// Initialize once and also re-trigger when voices become available asynchronously
if (typeof speechSynthesis !== "undefined") {
  loadVoices();
  speechSynthesis.addEventListener?.("voiceschanged", loadVoices);
}

/** Mute / unmute TTS globally. */
export function setMuted(value) {
  _muted = Boolean(value);
  if (_muted && typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
}
export function isMuted() { return _muted; }

/** Replay the last spoken text. */
export function replayLastSpoken(opts = {}) {
  if (_lastSpokenText) speakText(_lastSpokenText, opts.lang || "auto", opts);
}

/** True when the user asked for reduced motion via the OS / browser setting. */
export function prefersReducedMotion() {
  return Boolean(
    (typeof document !== "undefined" && document.body?.classList?.contains("reduce-motion"))
    || (typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches)
  );
}

/**
 * Speak text using the best available voice for the given language.
 *
 * @param {string} text        — Text to speak.
 * @param {string} lang        — "en" | "ur" | "roman-ur" | "auto"
 * @param {object} [opts]
 * @param {string} [opts.serverTtsUrl]  — Optional POST endpoint returning either
 *                                        { audioBase64, mimeType } or an audio blob.
 *                                        Falls back to browser TTS on any error (zero crash).
 * @param {boolean} [opts.reducedMotion] — If true, TTS is silenced.
 * @param {boolean} [opts.queue]         — If true, queue browser utterances instead of cancelling prior speech.
 */
export async function speakText(text, lang = "auto", opts = {}) {
  if (!text?.trim()) return;
  const reduced = opts.reducedMotion ?? prefersReducedMotion();
  if (_muted || reduced) return;

  const resolved = lang === "auto" ? detectLanguage(text) : lang;
  _lastSpokenText = text;

  // ── Optional server-side TTS (ElevenLabs / OpenAI neural voice) ──────────
  if (opts.serverTtsUrl) {
    try {
      const res = await fetch(opts.serverTtsUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, lang: resolved }),
        signal: AbortSignal.timeout(6000),
      });
      if (res.ok) {
        const contentType = res.headers.get("content-type") || "";
        let src;
        let revoke = false;
        if (contentType.includes("application/json")) {
          const data = await res.json();
          if (data?.mode !== "neural" || !data.audioBase64) throw new Error("browser fallback");
          src = `data:${data.mimeType || "audio/mpeg"};base64,${data.audioBase64}`;
        } else {
          const blob = await res.blob();
          src = URL.createObjectURL(blob);
          revoke = true;
        }
        const audio = new Audio(src);
        if (revoke) audio.onended = () => URL.revokeObjectURL(src);
        await audio.play();
        return;
      }
    } catch {
      // Silently fall through to browser TTS
    }
  }

  // ── Browser TTS fallback ──────────────────────────────────────────────────
  if (typeof speechSynthesis === "undefined") return;
  loadVoices();

  const utter = new SpeechSynthesisUtterance(text);
  utter.rate  = 0.95;
  utter.pitch = 1.0;

  if (resolved === "ur" || resolved === "roman-ur") {
    utter.lang  = "ur-PK";
    utter.voice = _urVoice || null;
    if (!_urVoice) {
      // No Urdu voice → speak in English at a slightly slower rate so at least
      // the digits and English words are intelligible.
      utter.lang  = "en-US";
      utter.voice = _enVoice || null;
      utter.rate  = 0.88;
    }
  } else {
    utter.lang  = "en-US";
    utter.voice = _enVoice || null;
  }

  if (!opts.queue) speechSynthesis.cancel(); // stop any currently speaking utterance
  speechSynthesis.speak(utter);
}

// ─── STT Engine (SpeechRecognition wrapper) ───────────────────────────────────
/**
 * @typedef {Object} SttSession
 * @property {function(): void} stop  — Stop the active recognition session.
 * @property {boolean}          active
 */

/**
 * Start speech recognition and return a session handle.
 *
 * @param {object} opts
 * @param {string}   opts.lang            — "en" | "ur" | "roman-ur" | "auto"
 * @param {string}   [opts.recLocale]     — Explicit BCP-47 locale ("en-US" | "ur-PK").
 * @param {function} opts.onInterim       — Called with live (partial) transcript string.
 * @param {function} opts.onResult        — Called with final transcript string.
 * @param {function} [opts.onError]       — Called with error message string.
 * @param {function} [opts.onEnd]         — Called when recognition ends (any reason).
 * @returns {SttSession|null}             — null if SpeechRecognition unsupported.
 */
export function startSpeechRecognition({ lang = "auto", recLocale = null, onInterim, onResult, onError, onEnd }) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    onError?.("SpeechRecognition is not supported in this browser.");
    return null;
  }

  const rec = new SpeechRec();
  rec.continuous    = false;
  rec.interimResults= true;
  rec.maxAlternatives = 1;

  // Map our lang codes to BCP-47 recognition locales (explicit en-US / ur-PK toggle supported)
  rec.lang = recLocale === "en-US" || recLocale === "ur-PK" ? recLocale : sttLocaleFor(lang);

  rec.onresult = (event) => {
    let interim = "";
    let final_  = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const t = event.results[i][0].transcript;
      if (event.results[i].isFinal) final_ += t;
      else             interim += t;
    }
    if (interim) onInterim?.(interim);
    if (final_)  onResult?.(final_);
  };

  rec.onerror = (event) => {
    onError?.(event.error || "Speech recognition error.");
  };

  const session = {
    active: true,
    stop: () => {
      session.active = false;
      try { rec.stop(); } catch {}
    },
  };

  rec.onend = () => {
    session.active = false;
    onEnd?.();
  };

  try {
    rec.start();
  } catch (e) {
    session.active = false;
    onError?.(e.message || "Could not start microphone.");
    return null;
  }

  return session;
}

// ─── Available voice info (for UI display) ────────────────────────────────────
export function getVoiceInfo() {
  loadVoices();
  return {
    urduVoice:    _urVoice  ? `${_urVoice.name}  (${_urVoice.lang})`  : "none — will use English",
    englishVoice: _enVoice  ? `${_enVoice.name} (${_enVoice.lang})` : "default",
    ttsSupported: typeof speechSynthesis !== "undefined",
    sttSupported: Boolean(window.SpeechRecognition || window.webkitSpeechRecognition),
  };
}

// ─── Language selector helper ─────────────────────────────────────────────────
/** Returns the BCP-47 locale string to use with SpeechRecognition.lang */
export function sttLocaleFor(uiLang) {
  // Urdu script uses ur-PK; English and Roman Urdu (Latin script) use en-US.
  return uiLang === "ur" ? "ur-PK" : "en-US";
}

/** Human-readable label for the language selector pill */
export const LANG_OPTIONS = [
  { value: "auto",      label: "Auto",         flag: "🌐" },
  { value: "en",        label: "English",       flag: "🇬🇧" },
  { value: "ur",        label: "اردو",          flag: "🇵🇰" },
  { value: "roman-ur",  label: "Roman Urdu",    flag: "🔤" },
];
