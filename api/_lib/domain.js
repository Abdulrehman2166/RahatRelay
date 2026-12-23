export const VALID_NEEDS = new Set(["RESCUE", "MEDICAL", "FOOD", "SHELTER"]);
export const VALID_RESOURCE_TYPES = new Set(["BOAT", "VEHICLE", "MEDICAL_TEAM", "VOLUNTEER_TEAM"]);
export const VALID_OTP_PURPOSES = new Set(["REGISTRATION", "SIGN_IN", "PASSWORD_RESET", "INVITATION"]);
export const VALID_ACCOUNT_STATUSES = new Set([
  "ACTIVE",
  "PENDING_APPROVAL",
  "SUSPENDED",
  "DEACTIVATED",
  "LOCKED"
]);

export function scoreTriage(request, now = new Date()) {
  let total = 0;
  const breakdown = [];

  if (request.medical || request.need === "MEDICAL") {
    total += 35;
    breakdown.push("Medical (+35)");
  }
  if (request.children || request.elderly) {
    total += 25;
    breakdown.push(
      request.children && request.elderly
        ? "Children and elderly present (+25)"
        : request.children
          ? "Children present (+25)"
          : "Elderly present (+25)"
    );
  }

  const notes = String(request.notes || "").toUpperCase();
  const urgent =
    request.need === "RESCUE" ||
    notes.includes("TRAPPED") ||
    notes.includes("URGENT") ||
    notes.includes("NEED_WATER") ||
    notes.includes("WATER RISING");
  if (urgent) {
    total += 20;
    breakdown.push("Urgent / trapped need (+20)");
  }

  const householdSize = Number(request.householdSize || 1);
  const householdPoints = Math.min(10, Math.floor((householdSize + 2) / 3));
  total += householdPoints;
  breakdown.push(`Household size (${householdSize}: +${householdPoints})`);

  const createdMs = new Date(request.createdAt).getTime();
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const waitMinutes = Number.isFinite(createdMs) ? Math.max(0, Math.floor((nowMs - createdMs) / 60000)) : 0;
  const waitPoints = Math.min(20, waitMinutes);
  total += waitPoints;
  breakdown.push(`Wait ${waitMinutes}m (+${waitPoints})`);

  return {
    score: Math.min(100, total),
    breakdown
  };
}

export function parseSmsPayload(message) {
  if (typeof message !== "string" || [...message].length > 160) {
    throw new Error("Message must be 160 characters or fewer.");
  }
  const parts = message.trim().split("#");
  if (parts.length !== 5 || parts[0].trim().toUpperCase() !== "RR") {
    throw new Error("Use RR#ZONE#PEOPLE#FLAGS#NEED format.");
  }

  const zone = parts[1].trim().toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9 _-]{1,39}$/.test(zone)) {
    throw new Error("Zone must be 2-40 letters, numbers, spaces, '_' or '-'.");
  }

  const peopleRaw = parts[2].trim();
  if (!/^-?[0-9]+$/.test(peopleRaw)) {
    throw new Error("People count must be a number from 1 to 30.");
  }
  const householdSize = Number.parseInt(peopleRaw, 10);
  if (householdSize < 1 || householdSize > 30) {
    throw new Error("People count must be a number from 1 to 30.");
  }

  const flags = new Set();
  const allowedFlags = new Set(["MED", "KID", "ELDERLY", "TRAPPED", "URGENT"]);
  const flagField = parts[3].trim();
  if (flagField) {
    for (const rawFlag of flagField.split(",")) {
      const flag = rawFlag.trim().toUpperCase();
      if (!allowedFlags.has(flag)) {
        throw new Error(`Unknown flag: ${flag}`);
      }
      if (flags.has(flag)) {
        throw new Error(`Duplicate flag: ${flag}`);
      }
      flags.add(flag);
    }
  }

  const needCode = parts[4].trim().toUpperCase();
  const needMap = {
    NEED_WATER: "RESCUE",
    NEED_RESCUE: "RESCUE",
    NEED_MEDICAL: "MEDICAL",
    NEED_FOOD: "FOOD",
    NEED_SHELTER: "SHELTER"
  };
  const need = needMap[needCode];
  if (!need) {
    throw new Error("Need must be NEED_WATER, NEED_RESCUE, NEED_MEDICAL, NEED_FOOD or NEED_SHELTER.");
  }

  let notes = `SMS bridge: ${needCode}`;
  if (flags.has("TRAPPED")) notes += "; TRAPPED";
  if (flags.has("URGENT")) notes += "; URGENT";

  return {
    location: zone,
    area: zone,
    householdSize,
    need,
    medical: flags.has("MED"),
    children: flags.has("KID"),
    elderly: flags.has("ELDERLY"),
    notes
  };
}

const NEED_FIT_SCORES = {
  MEDICAL: { MEDICAL_TEAM: 100, BOAT: 65, VEHICLE: 55, VOLUNTEER_TEAM: 45 },
  RESCUE: { BOAT: 100, VEHICLE: 75, VOLUNTEER_TEAM: 65, MEDICAL_TEAM: 50 },
  FOOD: { VEHICLE: 100, VOLUNTEER_TEAM: 80, BOAT: 65, MEDICAL_TEAM: 35 },
  SHELTER: { VOLUNTEER_TEAM: 100, VEHICLE: 85, BOAT: 70, MEDICAL_TEAM: 40 }
};

export function recommendResource(request, resources) {
  const available = resources.filter((r) => Boolean(r.available));
  if (!available.length) return null;

  let best = null;
  for (const resource of available) {
    const needFit = NEED_FIT_SCORES[request.need]?.[resource.type] ?? 0;
    const sameArea =
      String(request.area || "").trim().toLowerCase() ===
      String(resource.area || "").trim().toLowerCase();
    const matchScore = needFit + (sameArea ? 20 : 0);
    const reason = sameArea
      ? `Best available fit for ${String(request.need).toLowerCase()} in ${resource.area}.`
      : `Best available fit for ${String(request.need).toLowerCase()}; no available resource is in ${request.area}.`;
    const candidate = { resource, matchScore, reason };

    if (
      !best ||
      candidate.matchScore > best.matchScore ||
      (candidate.matchScore === best.matchScore && candidate.resource.id < best.resource.id)
    ) {
      best = candidate;
    }
  }
  return best;
}

export const SURGE_SAMPLES = [
  { location: "Canal View Street 9", area: "Sector A", householdSize: 7, need: "MEDICAL", medical: true, children: true, elderly: true, notes: "Trapped family; urgent medical help" },
  { location: "Gulshan Main Road", area: "Sector B", householdSize: 4, need: "RESCUE", medical: false, children: true, elderly: false, notes: "Water rising near the entrance" },
  { location: "North Market", area: "Sector C", householdSize: 3, need: "FOOD", medical: false, children: false, elderly: true, notes: "Food and drinking water needed" },
  { location: "School Road Shelter Point", area: "Sector D", householdSize: 6, need: "SHELTER", medical: false, children: true, elderly: false, notes: "Shelter needed for children" },
  { location: "Canal Bridge Homes", area: "Sector A", householdSize: 5, need: "RESCUE", medical: false, children: true, elderly: true, notes: "People trapped on the upper floor" },
  { location: "Clinic Lane", area: "Sector C", householdSize: 2, need: "MEDICAL", medical: true, children: false, elderly: true, notes: "Urgent medicine and evacuation" },
  { location: "East Park", area: "Sector D", householdSize: 8, need: "FOOD", medical: false, children: true, elderly: true, notes: "Food packs requested" },
  { location: "Bus Depot", area: "Sector B", householdSize: 3, need: "RESCUE", medical: false, children: false, elderly: false, notes: "Road is flooded; urgent evacuation" },
  { location: "Riverbend Homes", area: "Sector A", householdSize: 9, need: "SHELTER", medical: false, children: true, elderly: true, notes: "Families need a safe shelter" },
  { location: "West Clinic", area: "Sector C", householdSize: 4, need: "MEDICAL", medical: true, children: false, elderly: false, notes: "Urgent medical assistance" }
];

const EXPIRING_SOON_MS = 2 * 3600 * 1000;

export function assessDonationExpiry(donation, now = new Date()) {
  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const expiresMs = new Date(donation.expiresAt || donation.expires_at).getTime();
  const diffMs = expiresMs - nowMs;
  if (!Number.isFinite(diffMs) || diffMs <= 0) {
    const agoMin = Number.isFinite(diffMs) ? Math.max(0, Math.floor(Math.abs(diffMs) / 60000)) : 0;
    const label = agoMin >= 60
      ? `Expired ${Math.floor(agoMin / 60)}h ${agoMin % 60}m ago`
      : agoMin === 0 ? "Expired just now" : `Expired ${agoMin}m ago`;
    return {
      expiryStatus: "EXPIRED",
      remainingSeconds: 0,
      remainingMinutes: 0,
      remainingLabel: label,
      sortOrder: 2
    };
  }
  const remainingSeconds = Math.floor(diffMs / 1000);
  const remainingMinutes = Math.max(1, Math.ceil(diffMs / 60000));
  const hours = Math.floor(remainingMinutes / 60);
  const remMin = remainingMinutes % 60;
  const remainingLabel = hours === 0
    ? `${remainingMinutes}m left`
    : remMin === 0 ? `${hours}h left` : `${hours}h ${remMin}m left`;
  const expiryStatus = diffMs <= EXPIRING_SOON_MS ? "EXPIRING_SOON" : "OK";
  return {
    expiryStatus,
    remainingSeconds,
    remainingMinutes,
    remainingLabel,
    sortOrder: expiryStatus === "EXPIRING_SOON" ? 0 : 1
  };
}

const FLOOD_NETWORK = [
  { id: "R-AB", from: "Sector A", to: "Sector B", name: "Canal Causeway", weight: 3, blockedAtFloodLevel: 2 },
  { id: "R-AC", from: "Sector A", to: "Sector C", name: "West Link Road", weight: 5, blockedAtFloodLevel: 3 },
  { id: "R-BC", from: "Sector B", to: "Sector C", name: "Highland Bypass Bridge", weight: 4, blockedAtFloodLevel: 99 },
  { id: "R-BD", from: "Sector B", to: "Sector D", name: "Riverbank Road", weight: 3, blockedAtFloodLevel: 1 },
  { id: "R-CD", from: "Sector C", to: "Sector D", name: "East Pumping Causeway", weight: 6, blockedAtFloodLevel: 3 }
];

const ROUTING_SECTORS = ["Sector A", "Sector B", "Sector C", "Sector D"];

export function normalizeSector(raw) {
  const cleaned = String(raw || "").trim().toUpperCase().replace(/[_-]+/g, " ");
  if (cleaned === "A" || cleaned === "SECTOR A") return "Sector A";
  if (cleaned === "B" || cleaned === "SECTOR B") return "Sector B";
  if (cleaned === "C" || cleaned === "SECTOR C") return "Sector C";
  if (cleaned === "D" || cleaned === "SECTOR D") return "Sector D";
  throw new Error(`Unsupported sector '${String(raw || "").trim()}'. Choose Sector A, Sector B, Sector C, or Sector D.`);
}

export function shortestFloodRoute(rawFrom, rawTo, rawFloodLevel = 0) {
  const from = normalizeSector(rawFrom);
  const to = normalizeSector(rawTo);
  const parsedLevel = Number.parseInt(String(rawFloodLevel ?? 0), 10);
  const floodLevel = Math.max(0, Math.min(3, Number.isFinite(parsedLevel) ? parsedLevel : 0));

  const adj = Object.fromEntries(ROUTING_SECTORS.map((s) => [s, []]));
  const roads = FLOOD_NETWORK.map((edge) => {
    const blocked = floodLevel >= edge.blockedAtFloodLevel;
    if (!blocked) {
      adj[edge.from].push({ to: edge.to, weight: edge.weight });
      adj[edge.to].push({ to: edge.from, weight: edge.weight });
    }
    return { ...edge, blocked };
  });

  const dist = Object.fromEntries(ROUTING_SECTORS.map((s) => [s, Number.POSITIVE_INFINITY]));
  const prev = {};
  const visited = new Set();
  dist[from] = 0;

  while (visited.size < ROUTING_SECTORS.length) {
    let cur = null;
    let best = Number.POSITIVE_INFINITY;
    for (const node of ROUTING_SECTORS) {
      if (!visited.has(node) && dist[node] < best) {
        best = dist[node];
        cur = node;
      }
    }
    if (!cur || !Number.isFinite(best)) break;
    visited.add(cur);
    if (cur === to) break;
    for (const edge of adj[cur]) {
      const next = dist[cur] + edge.weight;
      if (next < dist[edge.to]) {
        dist[edge.to] = next;
        prev[edge.to] = cur;
      }
    }
  }

  const routeAvailable = Number.isFinite(dist[to]) && (from === to || Boolean(prev[to]));
  const path = [];
  if (routeAvailable) {
    let step = to;
    path.push(step);
    while (step !== from) {
      step = prev[step];
      path.push(step);
    }
    path.reverse();
  }

  return {
    ok: true,
    from,
    to,
    floodLevel,
    routeAvailable,
    path,
    distance: routeAvailable ? dist[to] : null,
    blockedRoads: roads.filter((r) => r.blocked),
    roads
  };
}
