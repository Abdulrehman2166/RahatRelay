/**
 * Deterministic client-side Voice-to-Ticket Intake parser and Hands-Free Voice Command matcher.
 * Powered solely by the browser Web Speech API (zero external API keys).
 */

const NUMBER_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15,
  sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30
};

export function parseVoiceTranscript(rawTranscript) {
  const text = String(rawTranscript || "").trim().replace(/\s+/g, " ");
  const lower = text.toLowerCase();

  // 1. Area / Sector detection
  let area = null;
  const explicitSector = lower.match(/\bsector\s*([a-d])\b/);
  if (explicitSector) {
    area = `Sector ${explicitSector[1].toUpperCase()}`;
  } else if (/\b(canal|govt school|government school|riverbend|street 4)\b/.test(lower)) {
    area = "Sector A";
  } else if (/\b(gulshan|market bridge|riverbank|depot)\b/.test(lower)) {
    area = "Sector B";
  } else if (/\b(north market|bakery|highland|bus stand)\b/.test(lower)) {
    area = "Sector C";
  } else if (/\b(mosque|school road|east park|drainage|pumping)\b/.test(lower)) {
    area = "Sector D";
  }

  // 2. Household size detection (digits or number words, clamped 1..30)
  let householdSize = null;
  const digitWithUnit = lower.match(/\b(\d{1,3})\s*(?:people|persons|members|family|adults|residents)\b/);
  const familyOfDigit = lower.match(/\b(?:family|household|group)\s*(?:of)?\s*(\d{1,3})\b/);
  if (digitWithUnit) {
    householdSize = Number(digitWithUnit[1]);
  } else if (familyOfDigit) {
    householdSize = Number(familyOfDigit[1]);
  } else {
    const wordKeys = Object.keys(NUMBER_WORDS).join("|");
    const wordMatch = lower.match(new RegExp(`\\b(${wordKeys})\\s*(?:people|persons|members|family|adults|residents)\\b`));
    if (wordMatch) {
      householdSize = NUMBER_WORDS[wordMatch[1]];
    } else {
      const anyDigit = lower.match(/\b(\d{1,2})\b/);
      if (anyDigit && !/sector\s*\d/i.test(lower)) {
        householdSize = Number(anyDigit[1]);
      } else {
        const standaloneWord = lower.match(new RegExp(`\\b(${wordKeys})\\b`));
        if (standaloneWord) householdSize = NUMBER_WORDS[standaloneWord[1]];
      }
    }
  }
  if (householdSize !== null && Number.isFinite(householdSize)) {
    householdSize = Math.max(1, Math.min(30, householdSize));
  } else {
    householdSize = null;
  }

  // 3. Vulnerability flags
  const medical = /\b(medical|medicine|doctor|hospital|ambulance|injured|hurt|pregnant|bleeding|sick|insulin|fever|dialysis|oxygen)\b/.test(lower);
  const children = /\b(child|children|kid|kids|baby|babies|infant|toddler|newborn|son|daughter)\b/.test(lower);
  const elderly = /\b(elder|elderly|older|senior|aged|grandmother|grandfather|grandma|grandpa)\b/.test(lower);

  // 4. Need type
  let need = null;
  if (medical || /\bfirst aid\b/.test(lower)) {
    need = "MEDICAL";
  } else if (/\b(rescue|trapped|stuck|evacuat|boat|drown|roof|rooftop|water rising|flooded)\b/.test(lower)) {
    need = "RESCUE";
  } else if (/\b(food|ration|hungry|meal|bread|milk|water bottle|drinking water|clean water|supplies)\b/.test(lower)) {
    need = "FOOD";
  } else if (/\b(shelter|tent|camp|blanket|place to stay|homeless)\b/.test(lower)) {
    need = "SHELTER";
  }

  const locationHint = area ? `${area} (Voice intake)` : null;

  return {
    area,
    householdSize,
    need,
    medical,
    children,
    elderly,
    locationHint,
    notes: text.slice(0, 400)
  };
}

export function matchVoiceCommand(rawTranscript) {
  const raw = String(rawTranscript || "").trim();
  const normalized = raw.toLowerCase().replace(/[^\w\s]/g, " ").replace(/\s+/g, " ").trim();
  if (!normalized) return { type: "UNKNOWN", raw };

  if (/^(go to |open |show )?(command|dispatch|command desk|dispatch desk)$/.test(normalized) ||
      normalized.includes("go to command") || normalized.includes("open dispatch")) {
    return { type: "NAVIGATE", page: "command", label: "Dispatch desk", raw };
  }
  if (/^(go to |open |show )?(relief|food|supplies|food and supplies)$/.test(normalized) ||
      normalized.includes("open relief") || normalized.includes("go to relief")) {
    return { type: "NAVIGATE", page: "relief", label: "Food & supplies", raw };
  }
  if (/^(go to |open |show )?(tracker|track|track request)$/.test(normalized) ||
      normalized.includes("open tracker") || normalized.includes("go to tracker")) {
    return { type: "NAVIGATE", page: "tracker", label: "Track request", raw };
  }
  if (/^(go to |open |show )?(home|landing|overview)$/.test(normalized) ||
      normalized.includes("open home") || normalized.includes("go to home")) {
    return { type: "NAVIGATE", page: "home", label: "Home", raw };
  }
  if (/^(go to |open |show )?(logbook|audit|activity|activity record)$/.test(normalized) ||
      normalized.includes("open logbook") || normalized.includes("go to logbook")) {
    return { type: "NAVIGATE", page: "logbook", label: "Activity record", raw };
  }
  if (/^(go to |open |show )?(resident|request help|help form)$/.test(normalized) ||
      normalized.includes("open resident") || normalized.includes("go to resident")) {
    return { type: "NAVIGATE", page: "resident", label: "Request help", raw };
  }
  if (/^(go to |open |show )?(account|sign in|login)$/.test(normalized) ||
      normalized.includes("open account")) {
    return { type: "NAVIGATE", page: "account", label: "Team account", raw };
  }

  if (normalized.includes("run crisis surge") || normalized.includes("start crisis surge") || normalized === "crisis surge") {
    return { type: "RUN_SURGE", label: "Run Crisis Surge", raw };
  }
  if (normalized.includes("verify ledger") || normalized.includes("verify audit") || normalized.includes("check ledger")) {
    return { type: "VERIFY_LEDGER", label: "Verify Ledger Integrity", raw };
  }
  if (normalized.includes("generate sitrep") || normalized.includes("situation report") || normalized.includes("open sitrep")) {
    return { type: "GENERATE_SITREP", label: "Generate SITREP", raw };
  }

  if (/flood level (emergency|severe|critical|max)/.test(normalized)) {
    return { type: "SET_FLOOD", severity: "EMERGENCY", label: "Flood level: Severe flooding", raw };
  }
  if (/flood level (high|warning)/.test(normalized)) {
    return { type: "SET_FLOOD", severity: "WARNING", label: "Flood level: Flood warning", raw };
  }
  if (/flood level (watch|medium|moderate)/.test(normalized)) {
    return { type: "SET_FLOOD", severity: "WATCH", label: "Flood level: Watch", raw };
  }
  if (/flood level (normal|calm|low|dry|clear)/.test(normalized)) {
    return { type: "SET_FLOOD", severity: "CALM", label: "Flood level: Calm", raw };
  }

  return { type: "UNKNOWN", raw };
}
