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
