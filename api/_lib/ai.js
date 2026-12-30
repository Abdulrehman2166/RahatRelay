import { verifyAuditChain } from "./db.js";
import { assessDonationExpiry, scoreTriage, shortestFloodRoute } from "./domain.js";

const URDU_SCRIPT_RE = /[\u0600-\u06FF]/;
const ROMAN_URDU_RE = /\b(paani|pani|madad|bachao|bacha|bachay|bachon|bache|ammi|ami|abbu|abu|baba|dada|dadi|nana|nani|walid|walida|bimar|beemar|dawai|dawa|mariz|mareez|khanay|khana|khane|roti|ration|rashan|log|afraad|afrad|aadmi|bande|ghar|chhat|chat|doob|doobay|phans|phas|phanse|phansi|ghus|bhar|behta|zyada|jaldi|foran|fori|meharbani|shukriya|mera|meri|hamaray|hamare|ham|hum|kahan|kitne|kitnay|bhai|behen|chahiye|zaroorat|zarurat|hspatal|haspatal|zakhmi|bukhar|khoon|khun|kashti|ilaqa|mohalla|basti|gali|pul|masjid|nahar|nehar|tapak|tipta|nalka|nal|bijli|changari|taar|geyser|pankha|deewar|darar|kharcha|hai|hain|gaya|gayi|karo|karein|batao|mein|main|aur|se|par|pe|ke|ki|ka)\b/i;

const WORD_NUMBERS = {
  one: 1, ek: 1, aik: 1, "ایک": 1, two: 2, do: 2, "دو": 2, three: 3, teen: 3, "تین": 3,
  four: 4, char: 4, chaar: 4, "چار": 4, five: 5, paanch: 5, panch: 5, "پانچ": 5,
  six: 6, chhe: 6, che: 6, chay: 6, "چھ": 6, seven: 7, saat: 7, sat: 7, "سات": 7,
  eight: 8, aath: 8, ath: 8, "آٹھ": 8, nine: 9, nau: 9, "نو": 9, ten: 10, das: 10, "دس": 10,
  eleven: 11, gyarah: 11, "گیارہ": 11, twelve: 12, barah: 12, "بارہ": 12,
  fifteen: 15, pandrah: 15, "پندرہ": 15, twenty: 20, bees: 20, "بیس": 20, thirty: 30, tees: 30, "تیس": 30
};

function normalizeArabicDigits(text) {
  return String(text || "")
    .replace(/[\u0660-\u0669]/g, (c) => String(c.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (c) => String(c.charCodeAt(0) - 0x06f0));
}

function clampPeople(n) {
  return Math.max(1, Math.min(30, n));
}

export function resolveAiLanguage(requested, text) {
  const req = String(requested || "").trim().toLowerCase();
  if (req === "en" || req === "ur" || req === "roman-ur") return req;
  if (URDU_SCRIPT_RE.test(String(text || ""))) return "ur";
  if (ROMAN_URDU_RE.test(String(text || ""))) return "roman-ur";
  return "en";
}

function normalizeSectorOrNull(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (!s || s === "NULL") return null;
  if (s === "A" || s === "SECTOR A") return "Sector A";
  if (s === "B" || s === "SECTOR B") return "Sector B";
  if (s === "C" || s === "SECTOR C") return "Sector C";
  if (s === "D" || s === "SECTOR D") return "Sector D";
  return null;
}

function normalizeNeedOrNull(raw) {
  const s = String(raw || "").trim().toUpperCase();
  if (s === "RESCUE" || s === "MEDICAL" || s === "FOOD" || s === "SHELTER") return s;
  return null;
}

function parseIntOrNull(raw) {
  if (raw === null || raw === undefined || raw === "") return null;
  const n = Number.parseInt(String(raw), 10);
  return Number.isFinite(n) && n >= 1 ? clampPeople(n) : null;
}

export function extractIntakeSlots(message, currentSlots = {}) {
  const slots = {
    sector: normalizeSectorOrNull(currentSlots?.sector),
    landmark: currentSlots?.landmark ? String(currentSlots.landmark).trim().slice(0, 80) : null,
    householdSize: parseIntOrNull(currentSlots?.householdSize),
    needType: normalizeNeedOrNull(currentSlots?.needType),
    medicalFlag: Boolean(currentSlots?.medicalFlag),
    childrenFlag: Boolean(currentSlots?.childrenFlag),
    elderlyFlag: Boolean(currentSlots?.elderlyFlag),
    notes: String(currentSlots?.notes || "").trim()
  };

  const text = normalizeArabicDigits(String(message || "").trim());
  if (!text) return slots;
  const lower = text.toLowerCase();

  const secMatch = text.match(/(?:sector|ilaqa|block|سیکٹر)\s*[-:]?\s*([a-d]|1|2|3|4|اے|بی|سی|ڈی)/i);
  if (secMatch) {
    const t = secMatch[1].toUpperCase();
    slots.sector = t === "A" || t === "1" || t === "اے" ? "Sector A"
      : t === "B" || t === "2" || t === "بی" ? "Sector B"
      : t === "C" || t === "3" || t === "سی" ? "Sector C"
      : "Sector D";
  } else if (/\b(canal|govt school|government school|riverbend|street 4)\b|نہر|سرکاری اسکول/i.test(text)) slots.sector = "Sector A";
  else if (/\b(gulshan|market bridge|riverbank|pul|depot)\b|گلشن|پل/i.test(text)) slots.sector = "Sector B";
  else if (/\b(north market|bakery|highland|bus stand|adda)\b|بیکری|بس اسٹینڈ/i.test(text)) slots.sector = "Sector C";
  else if (/\b(mosque|masjid|school road|east park|drainage|pumping)\b|مسجد/i.test(text)) slots.sector = "Sector D";

  const wordAlt = Object.keys(WORD_NUMBERS).join("|");
  const nounNum = text.match(/(\d{1,3})\s*(?:people|person|persons|members|family|adults|residents|log|afraad|afrad|aadmi|bande|ghar walay|لوگ|افراد|بندے)/i);
  const famNum = lower.match(/\b(?:family|household|group|ghar|khandan)\s*(?:of|mein|me)?\s*(\d{1,3})\b/);
  const wordNoun = lower.match(new RegExp(`\\b(${wordAlt})\\s*(?:people|person|persons|members|family|adults|residents|log|afraad|afrad|aadmi|bande|ghar walay|bachay|children|kids)\\b`, "i"));
  const pureNum = lower.match(/^\s*(\d{1,2})\s*(?:log|afraad|people)?\s*$/i);
  if (nounNum) slots.householdSize = clampPeople(Number(nounNum[1]));
  else if (famNum) slots.householdSize = clampPeople(Number(famNum[1]));
  else if (wordNoun && WORD_NUMBERS[wordNoun[1].toLowerCase()]) slots.householdSize = clampPeople(WORD_NUMBERS[wordNoun[1].toLowerCase()]);
  else if (pureNum) slots.householdSize = clampPeople(Number(pureNum[1]));

  const medicalNow = /\b(medical|medicine|doctor|hospital|ambulance|injured|hurt|pregnant|bleeding|sick|insulin|fever|dialysis|oxygen|first aid|bimar|beemar|dawai|dawa|zakhmi|mariz|mareez|tabiyat|khun|khoon|hamila|bukhar|ilaaj|hspatal)\b|بیمار|دوا|دوائی|طبی|ہسپتال|ڈاکٹر|زخمی|حاملہ|خون|بخار/i.test(text);
  const childrenNow = /\b(child|children|kid|kids|baby|babies|infant|toddler|newborn|son|daughter|bacha|bachay|bachon|bache|bachi|munna|chotay)\b|بچہ|بچے|بچوں|بچی/i.test(text);
  const elderlyNow = /\b(elder|elderly|older|senior|aged|grandmother|grandfather|grandma|grandpa|buzurg|boodha|boodhi|ammi|ami|abbu|abu|dada|dadi|nana|nani|walid|walida)\b|بزرگ|بوڑھا|بوڑھی|والد|والدہ|امی|ابو|دادا|دادی|نانا|نانی/i.test(text);
  if (medicalNow) slots.medicalFlag = true;
  if (childrenNow) slots.childrenFlag = true;
  if (elderlyNow) slots.elderlyFlag = true;

  const rescueSig = /\b(rescue|trapped|stuck|evacuat|boat|drown|roof|rooftop|water rising|flood|flooded|paani|pani|doob|doobay|phans|phas|phanse|phansi|chhat|kashti|sailab|bachao)\b|پانی|سیلاب|ڈوب|پھنس|پھنسے|پھنسی|کشتی|ریسکیو|بچاؤ|چھت/i.test(text);
  const foodSig = /\b(food|ration|hungry|meal|bread|milk|drinking water|clean water|supplies|packets|boxes|khana|khanay|khane|roti|bhook|bhookay|rashan|peene ka pani)\b|خوراک|کھانا|کھانے|راشن|روٹی|بھوک|پینے کا پانی/i.test(text);
  const shelterSig = /\b(shelter|tent|camp|blanket|place to stay|homeless|panah|khaima|ghar gira|chhat nahi)\b|پناہ|خیمہ|کیمپ|رہائش/i.test(text);

  if ((medicalNow && !rescueSig) || (medicalNow && !slots.needType)) slots.needType = "MEDICAL";
  else if (rescueSig) slots.needType = "RESCUE";
  else if (foodSig) slots.needType = "FOOD";
  else if (shelterSig) slots.needType = "SHELTER";

  const landmarkExp = text.match(/(?:near|opposite|behind|at|beside|ke paas|ke qareeb|ke samne|ke peeche|paas|road|street|gali|chowk|pul|masjid|mosque|school|market|bridge|hospital|bakery|depot|pump|colony|village|basti|mohalla|کے پاس|کے قریب|گلی|مسجد|اسکول|پل|چوک|مارکیٹ)\s*([^,;.\n]{2,55})/i);
  if (landmarkExp) {
    const cleanLm = landmarkExp[0].replace(/\b(?:sector|block)\s*[a-d1-4]\b/gi, "").replace(/\s+/g, " ").trim();
    if (cleanLm.length >= 3) slots.landmark = cleanLm.slice(0, 80);
  } else {
    const named = text.match(/\b(canal view[^,;]*|street\s*\d+[^,;]*|govt school[^,;]*|main market bridge|riverbank clinic|highland bus stand|city bakery|mosque courtyard|masjid[^,;]*|drainage pumping station|gulshan[^,;]*)\b/i);
    if (named) slots.landmark = named[1].trim().slice(0, 80);
    else if (!slots.landmark && text.length >= 4 && text.length <= 65 && /(near|road|street|gali|chowk|gate|school|mosque|masjid|bridge|pul|home|house|roof|colony|village|basti|گلی|مسجد|اسکول|گھر|روڈ|پل)/i.test(text)) {
      slots.landmark = text.slice(0, 80);
    }
  }

  slots.notes = (slots.notes ? `${slots.notes}; ${text}` : text).slice(0, 400);
  return slots;
}

export function computeMissingSlots(slots) {
  const missing = [];
  if (!slots.sector) missing.push("sector");
  if (!slots.landmark || String(slots.landmark).trim().length < 3) missing.push("landmark");
  if (!slots.householdSize) missing.push("householdSize");
  if (!slots.needType) missing.push("needType");
  return missing;
}

async function buildLiveSnapshot(db) {
  const reqRows = await db.queryAll("SELECT * FROM requests");
  const resRows = await db.queryAll("SELECT * FROM resources");
  const donRows = await db.queryAll("SELECT * FROM donations");
  const audit = await verifyAuditChain(db);
  const now = new Date();

  let pending = 0, assigned = 0, completed = 0, criticalOpen = 0;
  const bySector = Object.fromEntries(["Sector A", "Sector B", "Sector C", "Sector D"].map((s) => [s, { sector: s, pending: 0, critical: 0, total: 0 }]));

  for (const row of reqRows) {
    const score = Number(row.priority_score || 0);
    if (row.status === "PENDING" || row.status === "QUEUED_OFFLINE") {
      pending++;
      if (score >= 80) criticalOpen++;
    } else if (row.status === "ASSIGNED") {
      assigned++;
      if (score >= 80) criticalOpen++;
    } else if (row.status === "COMPLETED") {
      completed++;
    }
    const sec = normalizeSectorOrNull(row.area);
    if (sec && bySector[sec]) {
      bySector[sec].total++;
      if (row.status === "PENDING" || row.status === "QUEUED_OFFLINE") {
        bySector[sec].pending++;
        if (score >= 80) bySector[sec].critical++;
      }
    }
  }

  const sectors = Object.values(bySector).sort((a, b) => (b.critical * 100 + b.pending) - (a.critical * 100 + a.pending));
  const top = sectors[0] || { sector: "Sector A", pending: 0, critical: 0 };

  let freeRes = 0, totalBoats = 0, freeBoats = 0;
  const freeUnitIds = [];
  for (const r of resRows) {
    const avail = Boolean(Number(r.available));
    if (r.type === "BOAT") {
      totalBoats++;
      if (avail) freeBoats++;
    }
    if (avail) {
      freeRes++;
      freeUnitIds.push(`${r.id} (${r.area})`);
    }
  }

  let usableBoxes = 0, expiringSoonBoxes = 0, expiredBatches = 0;
  for (const d of donRows) {
    const exp = assessDonationExpiry({ expiresAt: d.expires_at }, now);
    if (exp.expiryStatus === "EXPIRED") expiredBatches++;
    else {
      usableBoxes += Number(d.remaining_boxes || 0);
      if (exp.expiryStatus === "EXPIRING_SOON") expiringSoonBoxes += Number(d.remaining_boxes || 0);
    }
  }

  const route = shortestFloodRoute("Sector A", "Sector D", 2);
  return {
    totalRequests: reqRows.length,
    pendingRequests: pending,
    assignedRequests: assigned,
    completedRequests: completed,
    criticalOpenRequests: criticalOpen,
    mostCriticalSector: top.sector,
    mostCriticalSectorPending: top.pending,
    mostCriticalSectorCritical: top.critical,
    sectors,
    totalResources: resRows.length,
    freeResources: freeRes,
    totalBoats,
    freeBoats,
    freeUnitIds,
    usableFoodBoxes: usableBoxes,
    expiringSoonBoxes,
    expiredBatches,
    auditValid: Boolean(audit.valid),
    auditTotalRecords: Number(audit.totalRecords || 0),
    auditMessage: audit.message,
    floodWarningBlockedRoads: route.blockedRoads.length
  };
}

function offlineIntakeReply(lang, slots, missing, message) {
  if (!missing.length) {
    if (lang === "ur") {
      return `میں نے آپ کی تفصیلات محفوظ کر لی ہیں: ${slots.sector} (${slots.landmark})، ${slots.householdSize} افراد۔ براہِ کرم نیچے کارڈ چیک کریں اور Confirm & Send Request دبائیں۔`;
    }
    if (lang === "roman-ur") {
      return `Main ne aap ki tafseelat note kar li hain: ${slots.sector} (${slots.landmark}), ${slots.householdSize} afraad (${slots.needType}). Meharbani karke Confirm & Send Request dabayein.`;
    }
    return `I have captured your complete details: ${slots.sector} (${slots.landmark}) for ${slots.householdSize} people (${slots.needType.toLowerCase()}). Please review the card below and press Confirm & Send Request.`;
  }
  const ask = missing.slice(0, 2);
  if (lang === "ur") {
    const qs = [];
    if (ask.includes("sector")) qs.push("آپ کس سیکٹر (Sector A, B, C یا D) میں ہیں؟");
    if (ask.includes("landmark")) qs.push("قریبی کوئی مشہور جگہ یا گلی بتا دیں");
    if (ask.includes("householdSize")) qs.push("کتنے افراد کو مدد چاہیے؟");
    if (ask.includes("needType")) qs.push("سب سے فوری ضرورت کیا ہے (ریسکیو، طبی، خوراک یا پناہ گاہ)؟");
    return `ہم آپ کی مدد کے لیے حاضر ہیں۔ براہِ کرم بتائیں: ${qs.join(" اور ")}۔`;
  }
  if (lang === "roman-ur") {
    const qs = [];
    if (ask.includes("sector")) qs.push("aap kis sector mein hain (Sector A, B, C ya D)?");
    if (ask.includes("landmark")) qs.push("qareebi koi mashhoor jagah ya gali bata dein");
    if (ask.includes("householdSize")) qs.push("wahan kitne log hain?");
    if (ask.includes("needType")) qs.push("fori zaroorat kya hai (rescue, medical, khana ya shelter)?");
    return `Ghabrayein nahi, hum madad ke liye yahan hain. Meharbani karke batayein: ${qs.join(" aur ")}`;
  }
  const qs = [];
  if (ask.includes("sector")) qs.push("which sector you are in (Sector A–D)");
  if (ask.includes("landmark")) qs.push("a nearby street or landmark");
  if (ask.includes("householdSize")) qs.push("how many people need help");
  if (ask.includes("needType")) qs.push("what help you need most (rescue, medical, food, or shelter)");
  return `${!String(message || "").trim() ? "Hello, I am Rahat AI. " : "Got it. "}Could you please share ${qs.join(" and ")}?`;
}

function offlineCopilotReply(question, lang, snap) {
  const q = String(question || "").toLowerCase();
  if (q.includes("audit") || q.includes("ledger") || q.includes("hash") || q.includes("آڈٹ")) {
    return lang === "ur"
      ? `آڈٹ لیجر ${snap.auditValid ? "تصدیق شدہ ہے" : "توجہ طلب ہے"}: کل ${snap.auditTotalRecords} ریکارڈز۔`
      : `Audit ledger integrity is ${snap.auditValid ? "VERIFIED INTACT" : "FLAGGED"} across ${snap.auditTotalRecords} SHA-256 hash-chained records.`;
  }
  if (q.includes("boat") || q.includes("food") || q.includes("box") || q.includes("stock") || q.includes("fleet")) {
    return `Fleet & supply snapshot: ${snap.freeBoats} of ${snap.totalBoats} boats available (${snap.freeResources} of ${snap.totalResources} units free). Relief stock holds ${snap.usableFoodBoxes} usable food boxes (${snap.expiringSoonBoxes} expiring soon, ${snap.expiredBatches} expired locked).`;
  }
  const summary = snap.sectors.map((s) => `${s.sector}: ${s.pending} pending (${s.critical} critical)`).join("; ");
  return `Most critical zone right now is ${snap.mostCriticalSector} (${snap.mostCriticalSectorPending} pending, ${snap.mostCriticalSectorCritical} critical >=80). Overall queue: ${snap.pendingRequests} pending, ${snap.assignedRequests} assigned. Breakdown — ${summary}.`;
}

async function callOptionalLlm({ mode, language, payload, systemPrompt }) {
  const geminiKey = String(process.env.GEMINI_API_KEY || "").trim();
  const openAiKey = String(process.env.OPENAI_API_KEY || "").trim();
  if (!geminiKey && !openAiKey) return null;

  try {
    if (geminiKey) {
      const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${geminiKey}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: [{ role: "user", parts: [{ text: JSON.stringify(payload) }] }],
            generationConfig: { responseMimeType: "application/json", temperature: 0.25 }
          })
        }
      );
      if (!res.ok) return null;
      const json = await res.json();
      const rawText = json?.candidates?.[0]?.content?.parts?.[0]?.text || "";
      return rawText ? JSON.parse(rawText) : null;
    }

    const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
    const res = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${openAiKey}`
      },
      signal: AbortSignal.timeout(6000),
      body: JSON.stringify({
        model,
        temperature: 0.25,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: JSON.stringify(payload) }
        ]
      })
    });
    if (!res.ok) return null;
    const json = await res.json();
    const rawText = json?.choices?.[0]?.message?.content || "";
    return rawText ? JSON.parse(rawText) : null;
  } catch {
    return null;
  }
}

export async function handleAiChat({ db, body, llmOverride = null }) {
  const mode = String(body?.mode || "").trim().toLowerCase() === "coordinator_copilot"
    ? "coordinator_copilot"
    : "resident_intake";
  const message = normalizeArabicDigits(String(body?.message || "").trim());
  const language = resolveAiLanguage(body?.language, message);
  const history = Array.isArray(body?.conversationHistory) ? body.conversationHistory : [];

  if (mode === "coordinator_copilot") {
    const snapshot = await buildLiveSnapshot(db);
    const sys = `You are RahatRelay Command Copilot. Reply strictly in language='${language}' using ONLY numbers from liveDatabaseSnapshot. Return JSON: {"reply":"...","suggestedAction":"jump_to_queue|verify_ledger|open_relief"}.`;
    const llm = message ? await (llmOverride
      ? llmOverride(sys, { question: message, liveDatabaseSnapshot: snapshot, history })
      : callOptionalLlm({ mode, language, payload: { question: message, liveDatabaseSnapshot: snapshot, history }, systemPrompt: sys })) : null;
    const qLower = message.toLowerCase();
    const fallbackAction = qLower.includes("audit") || qLower.includes("ledger") ? "verify_ledger"
      : qLower.includes("food") || qLower.includes("box") || qLower.includes("stock") ? "open_relief" : "jump_to_queue";
    return {
      ok: true,
      reply: llm?.reply ? String(llm.reply).trim() : offlineCopilotReply(message, language, snapshot),
      language,
      extractedSlots: {},
      missingSlots: [],
      readyToSubmit: false,
      suggestedAction: llm?.suggestedAction || fallbackAction,
      engineUsed: llm?.reply ? "llm" : "offline-fallback",
      dataReferences: snapshot
    };
  }

  let slots = extractIntakeSlots(message, body?.currentSlots || {});
  const sys = `You are Rahat AI, an empathetic flood-relief intake assistant. Reply in language='${language}'. Extract JSON slots (sector, landmark, householdSize, needType, medicalFlag, childrenFlag, elderlyFlag) asking at most 1-2 missing items. Return {"reply":"...","extractedSlots":{...}}.`;
  const llm = message ? await (llmOverride
    ? llmOverride(sys, { message, currentSlots: slots, history })
    : callOptionalLlm({ mode, language, payload: { message, currentSlots: slots, history }, systemPrompt: sys })) : null;

  if (llm?.reply && llm.extractedSlots && typeof llm.extractedSlots === "object") {
    const e = llm.extractedSlots;
    slots = {
      ...slots,
      sector: slots.sector || normalizeSectorOrNull(e.sector),
      landmark: (slots.landmark && slots.landmark.length >= 3) ? slots.landmark : (e.landmark ? String(e.landmark).trim().slice(0, 80) : slots.landmark),
      householdSize: slots.householdSize || parseIntOrNull(e.householdSize),
      needType: slots.needType || normalizeNeedOrNull(e.needType),
      medicalFlag: slots.medicalFlag || Boolean(e.medicalFlag),
      childrenFlag: slots.childrenFlag || Boolean(e.childrenFlag),
      elderlyFlag: slots.elderlyFlag || Boolean(e.elderlyFlag)
    };
  }
  const missing = computeMissingSlots(slots);
  const ready = missing.length === 0;
  const triage = scoreTriage({
    need: slots.needType || "RESCUE",
    medical: slots.medicalFlag,
    children: slots.childrenFlag,
    elderly: slots.elderlyFlag,
    householdSize: slots.householdSize || 1,
    notes: slots.notes,
    createdAt: new Date().toISOString()
  });

  return {
    ok: true,
    reply: llm?.reply ? String(llm.reply).trim() : offlineIntakeReply(language, slots, missing, message),
    language,
    extractedSlots: slots,
    missingSlots: missing,
    readyToSubmit: ready,
    suggestedAction: ready ? "confirm_submit" : "ask_followup",
    engineUsed: llm?.reply ? "llm" : "offline-fallback",
    dataReferences: {
      priorityScore: triage.score,
      scoreBreakdown: triage.breakdown
    }
  };
}
