export function scoreTriage(request) {
  const householdSize = Math.max(1, Number(request.householdSize || 1));
  const medical = Boolean(request.medical) || request.need === "MEDICAL";
  const children = Boolean(request.children);
  const elderly = Boolean(request.elderly);
  const notes = String(request.notes || "").toUpperCase();
  const urgent = request.need === "RESCUE" || /TRAPPED|URGENT|NEED_WATER|WATER RISING/.test(notes);
  const scoreBreakdown = [];
  let score = 0;

  if (medical) {
    score += 35;
    scoreBreakdown.push("Medical (+35)");
  }
  if (children || elderly) {
    score += 25;
    scoreBreakdown.push(
      children && elderly
        ? "Children and elderly present (+25)"
        : children
          ? "Children present (+25)"
          : "Elderly present (+25)"
    );
  }
  if (urgent) {
    score += 20;
    scoreBreakdown.push("Urgent / trapped need (+20)");
  }

  const householdPoints = Math.min(10, Math.ceil(householdSize / 3));
  score += householdPoints;
  scoreBreakdown.push(`Household size (${householdSize}: +${householdPoints})`);
  scoreBreakdown.push("Wait 0m (+0)");

  return {
    score: Math.min(100, score),
    scoreBreakdown
  };
}

export function parseSmsPayload(message) {
  if (!message || message.length > 160) {
    throw new Error("Enter a message up to 160 characters.");
  }

  const parts = message.trim().split("#");
  if (parts.length !== 5 || parts[0].trim().toUpperCase() !== "RR") {
    throw new Error("Use RR#ZONE#PEOPLE#FLAGS#NEED format.");
  }

  const zone = parts[1].trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9 _-]{1,39}$/.test(zone)) {
    throw new Error("Zone must be 2-40 letters/numbers.");
  }

  const householdSize = Number(parts[2].trim());
  if (!Number.isInteger(householdSize) || householdSize < 1 || householdSize > 30) {
    throw new Error("People count must be between 1 and 30.");
  }

  const flags = parts[3].trim()
    ? parts[3].split(",").map((flag) => flag.trim().toUpperCase())
    : [];
  const allowedFlags = new Set(["MED", "KID", "ELDERLY", "TRAPPED", "URGENT"]);
  if (flags.some((flag) => !allowedFlags.has(flag)) || new Set(flags).size !== flags.length) {
    throw new Error("Flags may be MED, KID, ELDERLY, TRAPPED or URGENT (no duplicates).");
  }

  const needCode = parts[4].trim().toUpperCase();
  const needs = {
    NEED_WATER: "RESCUE",
    NEED_RESCUE: "RESCUE",
    NEED_MEDICAL: "MEDICAL",
    NEED_FOOD: "FOOD",
    NEED_SHELTER: "SHELTER"
  };
  if (!needs[needCode]) {
    throw new Error("Choose a supported NEED_* code.");
  }

  const notes = [
    `SMS bridge: ${needCode}`,
    flags.includes("TRAPPED") && "TRAPPED",
    flags.includes("URGENT") && "URGENT"
  ].filter(Boolean).join("; ");

  return {
    location: zone,
    area: zone,
    householdSize,
    need: needs[needCode],
    medical: flags.includes("MED"),
    children: flags.includes("KID"),
    elderly: flags.includes("ELDERLY"),
    notes
  };
}

export function priorityBand(score) {
  if (Number(score) >= 80) return { label: "Critical", className: "critical" };
  if (Number(score) >= 50) return { label: "High", className: "high" };
  return { label: "Standard", className: "normal" };
}

export function requestStatus(status) {
  const labels = {
    PENDING: "Pending",
    ASSIGNED: "Assigned",
    ENROUTE: "En route",
    COMPLETED: "Completed",
    EXPIRED: "Expired",
    REJECTED: "Rejected",
    QUEUED_OFFLINE: "Queued offline"
  };
  return labels[status] || status || "Unknown";
}

export const LOCATION_PRESETS = [
  { id: "sec-a-school", area: "Sector A", label: "Street 4, near Govt School", x: 145, y: 58 },
  { id: "sec-a-canal", area: "Sector A", label: "Canal View Point", x: 235, y: 92 },
  { id: "sec-b-bridge", area: "Sector B", label: "Main Market Bridge", x: 420, y: 58 },
  { id: "sec-b-clinic", area: "Sector B", label: "Riverbank Clinic Gate", x: 520, y: 92 },
  { id: "sec-c-stand", area: "Sector C", label: "Highland Bus Stand", x: 145, y: 162 },
  { id: "sec-c-bakery", area: "Sector C", label: "City Bakery Relief Point", x: 235, y: 194 },
  { id: "sec-d-mosque", area: "Sector D", label: "Mosque Courtyard, Block D", x: 420, y: 162 },
  { id: "sec-d-pump", area: "Sector D", label: "Drainage Pumping Station", x: 520, y: 194 }
];

export function inferSectorFromPoint(x, y) {
  const right = Number(x) >= 320;
  const bottom = Number(y) >= 120;
  if (!right && !bottom) return "Sector A";
  if (right && !bottom) return "Sector B";
  if (!right && bottom) return "Sector C";
  return "Sector D";
}

export function inferSectorFromPlace(placeText, fallbackArea = "") {
  const text = String(placeText || "").toUpperCase();
  const match = text.match(/SECTOR\s*([ABCD])\b/);
  if (match) return `Sector ${match[1]}`;
  // Never invent a sector: keep the caller's area (which may be empty so the
  // citizen explicitly chooses), rather than silently defaulting to "Sector A".
  return fallbackArea || "";
}

export function formatGpsLocation(lat, lng, accuracyMeters, placeName = "") {
  const latStr = Number(lat).toFixed(5);
  const lngStr = Number(lng).toFixed(5);
  const shortCoords = `(${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)})`;
  const cleanPlace = String(placeName || "").replace(/\s+/g, " ").trim();
  if (cleanPlace) {
    const combined = `${cleanPlace} ${shortCoords}`;
    if (combined.length <= 80) return combined;
    const room = Math.max(12, 80 - shortCoords.length - 2);
    return `${cleanPlace.slice(0, room).trim()}… ${shortCoords}`;
  }
  const acc = Number.isFinite(Number(accuracyMeters)) && Number(accuracyMeters) > 0
    ? ` (±${Math.round(Number(accuracyMeters))}m)`
    : "";
  return `GPS ${latStr}, ${lngStr}${acc}`.slice(0, 80);
}

export function mergeGpsNotes(existingNotes, lat, lng, accuracyMeters) {
  const latStr = Number(lat).toFixed(5);
  const lngStr = Number(lng).toFixed(5);
  const acc = Number.isFinite(Number(accuracyMeters)) && Number(accuracyMeters) > 0
    ? ` ±${Math.round(Number(accuracyMeters))}m`
    : "";
  const gpsTag = `[GPS: ${latStr}, ${lngStr}${acc}]`;
  const stripped = String(existingNotes || "")
    .replace(/\[GPS:[^\]]+\]/gi, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!stripped) return gpsTag;
  const joined = `${stripped} ${gpsTag}`;
  return joined.length <= 400 ? joined : `${stripped.slice(0, Math.max(0, 399 - gpsTag.length)).trim()} ${gpsTag}`;
}

export function extractGpsCoords(text) {
  const match = String(text || "").match(/(-?\d{1,2}\.\d{3,7})\s*,\s*(-?\d{1,3}\.\d{3,7})/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lng = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    return null;
  }
  return { lat, lng };
}

export async function reverseGeocodeNominatim(lat, lng, isOnline = true) {
  if (!isOnline || typeof fetch !== "function") return "";
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? globalThis.setTimeout(() => controller.abort(), 3500) : null;
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lng)}&zoom=16`;
    const response = await fetch(url, {
      headers: { Accept: "application/json" },
      signal: controller?.signal
    });
    if (!response.ok) return "";
    const data = await response.json();
    const addr = data?.address || {};
    const primary = addr.road || addr.neighbourhood || addr.suburb || addr.village || addr.town || addr.hamlet || "";
    const secondary = addr.city || addr.county || addr.state_district || "";
    const joined = [primary, secondary].filter(Boolean).join(", ");
    return joined || String(data?.display_name || "").split(",").slice(0, 2).join(", ").trim();
  } catch {
    return "";
  } finally {
    if (timer) globalThis.clearTimeout(timer);
  }
}

export function mapPoint(area, index, resource = false) {
  const sector = String(area || "").toUpperCase().match(/(?:SECTOR\s*)?([ABCD])$/);
  const centers = {
    A: [162, 108],
    B: [478, 108],
    C: [162, 282],
    D: [478, 282]
  };
  const center = sector ? centers[sector[1]] : [320, 180];
  const step = resource ? index + 3 : index;
  return {
    x: center[0] + ((step % 5) - 2) * 22,
    y: center[1] + (Math.floor(step / 5) % 3 - 1) * 22
  };
}
