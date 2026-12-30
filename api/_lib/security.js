import crypto from "node:crypto";

const ITERATIONS = 65536;
const KEY_BYTES = 32;

export const GENESIS_HASH = "0".repeat(64);

export const PasswordHasher = {
  newSaltBase64() {
    return crypto.randomBytes(16).toString("base64");
  },

  hashBase64(password, saltBase64) {
    if (!password || !String(password).trim()) {
      throw new Error("Password required");
    }
    const salt = Buffer.from(String(saltBase64), "base64");
    return crypto.pbkdf2Sync(String(password), salt, ITERATIONS, KEY_BYTES, "sha256").toString("base64");
  },

  matches(password, saltBase64, expectedHashBase64) {
    if (!password || !saltBase64 || !expectedHashBase64) return false;
    const actual = Buffer.from(this.hashBase64(password, saltBase64), "utf8");
    const expected = Buffer.from(String(expectedHashBase64), "utf8");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  }
};

export function sha256Hex(value) {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

/** Matches Java AuditHashChain.hash canonical binary length-prefixed encoding. */
export function hashAuditRecord(previousHash, id, at, actor, action, details) {
  const chunks = [];
  for (const field of [previousHash, id, at, actor, action, details]) {
    const buf = Buffer.from(String(field ?? ""), "utf8");
    const len = Buffer.allocUnsafe(4);
    len.writeInt32BE(buf.length, 0);
    chunks.push(len, buf);
  }
  return crypto.createHash("sha256").update(Buffer.concat(chunks)).digest("hex");
}

const BASIC_OPERATIONS = [
  "requests.read",
  "requests.create",
  "resources.read",
  "donations.read"
];

const COORDINATOR_OPERATIONS = [
  ...BASIC_OPERATIONS,
  "requests.assign",
  "resources.manage",
  "donations.manage",
  "donations.claim",
  "audit.read",
  "audit.verify",
  "demo.surge",
  "shelters.read"
];

const AGENCY_ADMIN_OPERATIONS = [
  ...COORDINATOR_OPERATIONS,
  "users.manage",
  "invitations.manage",
  "shelters.manage",
  "reports.read"
];

const ALL_PERMISSIONS = [
  "requests.read",
  "requests.create",
  "requests.assign",
  "requests.update_status",
  "resources.read",
  "resources.manage",
  "donations.read",
  "donations.create",
  "donations.manage",
  "donations.claim",
  "audit.read",
  "audit.verify",
  "users.manage",
  "invitations.manage",
  "shelters.read",
  "shelters.manage",
  "profile.read",
  "profile.update",
  "volunteer.availability.update",
  "volunteer.runs.read",
  "volunteer.runs.update",
  "reports.read",
  "tenants.manage",
  "system.demo",
  "demo.surge",
  "listings.create",
  "listings.approve"
];

const PROVIDER_OPERATIONS = [
  ...BASIC_OPERATIONS,
  "profile.read",
  "profile.update",
  "listings.create"
];

const ROLE_MAP = {
  RESIDENT: new Set([...BASIC_OPERATIONS, "profile.read", "profile.update"]),
  VOLUNTEER: new Set([
    ...BASIC_OPERATIONS,
    "donations.create",
    "donations.claim",
    "profile.read",
    "profile.update",
    "volunteer.availability.update",
    "volunteer.runs.read",
    "volunteer.runs.update"
  ]),
  DONOR: new Set([...BASIC_OPERATIONS, "donations.create", "donations.claim", "profile.read", "profile.update"]),
  SHELTER_MANAGER: new Set([
    ...BASIC_OPERATIONS,
    "donations.claim",
    "shelters.read",
    "shelters.manage",
    "profile.read",
    "profile.update"
  ]),
  PROVIDER: new Set(PROVIDER_OPERATIONS),
  COORDINATOR: new Set(COORDINATOR_OPERATIONS),
  AGENCY_ADMIN: new Set(AGENCY_ADMIN_OPERATIONS),
  AUDITOR: new Set([
    "requests.read",
    "resources.read",
    "donations.read",
    "audit.read",
    "reports.read"
  ]),
  SUPER_ADMIN: new Set(ALL_PERMISSIONS),
  ADMIN: new Set(ALL_PERMISSIONS)
};

export const RolePermissions = {
  allows(role, permission) {
    const perms = ROLE_MAP[role];
    return Boolean(perms && perms.has(permission));
  },
  codesFor(role) {
    const perms = ROLE_MAP[role];
    return perms ? [...perms].sort() : [];
  }
};

const ACCOUNT_TRANSITIONS = {
  PENDING_APPROVAL: new Set(["ACTIVE", "DEACTIVATED"]),
  ACTIVE: new Set(["SUSPENDED", "DEACTIVATED", "LOCKED"]),
  LOCKED: new Set(["ACTIVE", "SUSPENDED", "DEACTIVATED"]),
  SUSPENDED: new Set(["ACTIVE", "DEACTIVATED"]),
  DEACTIVATED: new Set()
};

export const AccountStateMachine = {
  canTransition(from, to) {
    return Boolean(from && to && ACCOUNT_TRANSITIONS[from]?.has(to));
  }
};
