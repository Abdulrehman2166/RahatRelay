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
