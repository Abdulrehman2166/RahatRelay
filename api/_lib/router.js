import crypto from "node:crypto";
import { appendAudit, verifyAuditChain } from "./db.js";
import {
  SURGE_SAMPLES,
  VALID_ACCOUNT_STATUSES,
  VALID_NEEDS,
  VALID_OTP_PURPOSES,
  VALID_RESOURCE_TYPES,
  assessDonationExpiry,
  parseSmsPayload,
  recommendResource,
  scoreTriage,
  shortestFloodRoute
} from "./domain.js";
import {
  AccountStateMachine,
  PasswordHasher,
  RolePermissions,
  issueSignedSession,
  sha256Hex,
  verifySignedSession
} from "./security.js";
import { greetingFor, handleDualModeApi } from "./dualmode.js";

const SESSION_LIFETIME_MS = 8 * 3600 * 1000;
const FAILED_LOGIN_LIMIT = 5;
const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(v) {
  return typeof v === "string" && UUID_REGEX.test(v.trim());
}

function toBool(v) {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v === 1;
  return String(v || "").toLowerCase() === "true" || String(v || "") === "1";
}

function toInt(v, fallback) {
  const n = Number.parseInt(String(v ?? ""), 10);
  return Number.isFinite(n) ? n : fallback;
}

function createSessionToken(db, username, nowIso, expiresIso) {
  return db.persistent === false
    ? issueSignedSession(username, nowIso, expiresIso)
    : crypto.randomUUID() + crypto.randomUUID().replace(/-/g, "");
}

function requestRowToJson(row) {
  const rawBreakdown = row.score_breakdown ?? "";
  return {
    id: row.id,
    location: row.location,
    area: row.area,
    householdSize: Number(row.household_size),
    need: row.need,
    medical: Boolean(Number(row.medical)),
    children: Boolean(Number(row.children)),
    elderly: Boolean(Number(row.elderly)),
    notes: row.notes ?? "",
    email: row.email ?? null,
    status: row.status,
    createdAt: row.created_at,
    assignedResourceId: row.assigned_resource_id ?? null,
    priorityScore: Number(row.priority_score ?? 0),
    scoreBreakdown: rawBreakdown ? String(rawBreakdown).split("\n") : [],
    source: row.source || "WEB"
  };
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** Lower-cases and trims an email for case-insensitive private lookups. */
function normalizeEmail(value) {
  return String(value ?? "").trim().toLowerCase();
}

/** Roles allowed to read the full dispatch queue (every stranger's ticket) and teams. */
const FULL_QUEUE_ROLES = new Set(["COORDINATOR", "ADMIN", "AGENCY_ADMIN", "SUPER_ADMIN", "AUDITOR"]);

function resourceRowToJson(row) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    area: row.area,
    available: Boolean(Number(row.available)),
    assignedRequestId: row.assigned_request_id ?? null
  };
}

function donationRowToJson(row, now = new Date()) {
  const base = {
    id: row.id,
    donorName: row.donor_name,
    category: row.category,
    totalBoxes: Number(row.total_boxes),
    remainingBoxes: Number(row.remaining_boxes),
    preparedAt: row.prepared_at,
    expiresAt: row.expires_at
  };
  const assessment = assessDonationExpiry(base, now);
  return {
    ...base,
    expiryStatus: assessment.expiryStatus,
    remainingSeconds: assessment.remainingSeconds,
    remainingMinutes: assessment.remainingMinutes,
    remainingLabel: assessment.remainingLabel
  };
}

async function refreshTriageRow(db, row) {
  const reqObj = requestRowToJson(row);
  if (reqObj.status !== "PENDING" && reqObj.status !== "QUEUED_OFFLINE") {
    return reqObj;
  }
  const scored = scoreTriage(reqObj, new Date());
  const encoded = scored.breakdown.join("\n");
  if (reqObj.priorityScore !== scored.score || (row.score_breakdown ?? "") !== encoded) {
    await db.execute(
      "UPDATE requests SET priority_score=?, score_breakdown=? WHERE id=?",
      [scored.score, encoded, reqObj.id]
    );
    return {
      ...reqObj,
      priorityScore: scored.score,
      scoreBreakdown: scored.breakdown
    };
  }
  return reqObj;
}

async function optionalSession(db, headers) {
  const rawAuth = headers?.authorization || headers?.Authorization || "";
  let token = String(rawAuth).trim();
  if (token.toLowerCase().startsWith("bearer ")) {
    token = token.slice(7).trim();
  }
  if (!token) return null;

  const now = new Date();
  const nowIso = now.toISOString();
  const tokenHash = sha256Hex(token);

  const row = await db.queryOne(
    "SELECT s.username, s.created_at, u.role FROM sessions s " +
      "JOIN users u ON u.username = s.username " +
      "WHERE s.token_hash=? AND s.revoked_at IS NULL AND s.expires_at>? AND u.status='ACTIVE'",
    [tokenHash, nowIso]
  );
  if (!row && db.persistent === false) {
    // Ephemeral Vercel /tmp DB: accept a signed token issued by any instance.
    const signed = verifySignedSession(token, now);
    if (signed) {
      const user = await db.queryOne("SELECT username, role, status FROM users WHERE username=?", [
        signed.username
      ]);
      if (user && user.status === "ACTIVE") {
        return {
          token,
          tokenHash: sha256Hex(token),
          username: user.username,
          role: user.role,
          createdAt: signed.issuedAt
        };
      }
    }
    return null;
  }
  if (!row) return null;

  const nextExpiry = new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString();
  await db.execute(
    "UPDATE sessions SET last_seen_at=?, expires_at=? WHERE token_hash=? AND revoked_at IS NULL",
    [nowIso, nextExpiry, tokenHash]
  );
  return {
    token,
    tokenHash,
    username: row.username,
    role: row.role,
    createdAt: row.created_at
  };
}

async function requirePermission(db, headers, permissions) {
  const session = await optionalSession(db, headers);
  if (!session) {
    return { error: { status: 401, body: { ok: false, error: "Sign-in required." } } };
  }
  const list = Array.isArray(permissions) ? permissions : [permissions];
  if (!list.some((perm) => RolePermissions.allows(session.role, perm))) {
    return {
      error: {
        status: 403,
        body: { ok: false, error: "You do not have permission for this action." }
      }
    };
  }
  return { session };
}

function normalizePhone(phone) {
  if (!phone) throw new Error("Phone number is required.");
  const normalized = String(phone).replace(/[\s()-]/g, "");
  if (!/^\+?[1-9][0-9]{6,14}$/.test(normalized)) {
    throw new Error("Enter a valid phone number with country code.");
  }
  return normalized;
}

export async function handleApiRequest({ db, method, path: rawPath, search = "", headers = {}, body = {} }) {
  const [path, inlineSearch = ""] = String(rawPath || "/").split("?");
  const queryString = search || (inlineSearch ? `?${inlineSearch}` : "");
  const query = new URLSearchParams(queryString.startsWith("?") ? queryString.slice(1) : queryString);
  const upperMethod = String(method || "GET").toUpperCase();
  if (upperMethod === "OPTIONS") {
    return { status: 204, body: null };
  }

  // Year-round dual-mode: greeting name, home advisor, provider listings, bookings, AI companion
  let cachedSession;
  let sessionLoaded = false;
  const loadSession = async () => {
    if (!sessionLoaded) {
      cachedSession = await optionalSession(db, headers);
      sessionLoaded = true;
    }
    return cachedSession;
  };
  const dualMode = await handleDualModeApi({
    db, method: upperMethod, path, query, body,
    auth: await loadSession(),
    optionalSession: loadSession,
    requirePermission: (permission) => requirePermission(db, headers, permission)
  });
  if (dualMode) return dualMode;

  // Flood-aware Dijkstra shortest route
  if (path === "/api/routes/shortest") {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    try {
      const plan = shortestFloodRoute(query.get("from") || "", query.get("to") || "", query.get("floodLevel") || "0");
      return { status: 200, body: plan };
    } catch (err) {
      return { status: 400, body: { ok: false, error: err.message || "Invalid route parameters." } };
    }
  }

  // Health
  if (path === "/api/health") {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    return {
      status: 200,
      body: {
        ok: true,
        service: "RahatRelay",
        mode: "serverless",
        sseSupported: false,
        database: {
          driver: db.driver,
          persistent: Boolean(db.persistent),
          label: db.label || db.driver
        }
      }
    };
  }

  // Events notice (SSE fallback info for serverless)
  if (path === "/api/events") {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    return {
      status: 200,
      body: { ok: true, mode: "serverless", sseSupported: false }
    };
  }

  // Recommend resource
  if (path.startsWith("/api/requests/") && path.endsWith("/recommend-resource")) {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const auth = await requirePermission(db, headers, "requests.assign");
    if (auth.error) return auth.error;
    const requestId = path.slice("/api/requests/".length, -"/recommend-resource".length);
    if (!isUuid(requestId)) {
      return { status: 400, body: { ok: false, error: "Invalid request id." } };
    }
    const row = await db.queryOne("SELECT * FROM requests WHERE id=?", [requestId]);
    if (!row) return { status: 404, body: { ok: false, error: "Request not found" } };
    const reqObj = await refreshTriageRow(db, row);
    const resRows = await db.queryAll("SELECT * FROM resources");
    const rec = recommendResource(reqObj, resRows.map(resourceRowToJson));
    return {
      status: 200,
      body: {
        requestId,
        recommendation: rec
          ? {
              ...rec.resource,
              matchScore: rec.matchScore,
              reason: rec.reason
            }
          : null
      }
    };
  }

  // Complete request
  if (path.startsWith("/api/requests/") && path.endsWith("/complete")) {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const auth = await requirePermission(db, headers, "requests.assign");
    if (auth.error) return auth.error;
    const requestId = path.slice("/api/requests/".length, -"/complete".length);
    if (!isUuid(requestId)) {
      return { status: 400, body: { ok: false, error: "Invalid request id." } };
    }

    try {
      const updated = await db.transaction(async (tx) => {
        const row = await tx.queryOne("SELECT * FROM requests WHERE id=?", [requestId]);
        if (!row) {
          const err = new Error("Request not found");
          err.httpStatus = 404;
          throw err;
        }
        if (row.status !== "ASSIGNED") {
          const err = new Error(`Request is not assigned: ${row.status}`);
          err.httpStatus = 409;
          throw err;
        }
        const reqUpdate = await tx.execute(
          "UPDATE requests SET status='COMPLETED' WHERE id=? AND status='ASSIGNED'",
          [requestId]
        );
        if (reqUpdate.changes !== 1) {
          const err = new Error("Request status changed concurrently");
          err.httpStatus = 409;
          throw err;
        }
        const resourceId = row.assigned_resource_id;
        if (resourceId) {
          await tx.execute(
            "UPDATE resources SET available=1, assigned_request_id=NULL WHERE id=? AND assigned_request_id=?",
            [resourceId, requestId]
          );
        }
        await appendAudit(
          tx,
          auth.session.username,
          "COMPLETED",
          `Completed request ${requestId}${resourceId ? ` (released ${resourceId})` : ""}`
        );
        return tx.queryOne("SELECT * FROM requests WHERE id=?", [requestId]);
      });

      return {
        status: 200,
        body: {
          ok: true,
          request: requestRowToJson(updated),
          actor: auth.session.username
        }
      };
    } catch (err) {
      return {
        status: err.httpStatus || 409,
        body: { ok: false, error: err.message || "Could not complete request." }
      };
    }
  }

  // Private email + ticket lookup. Guests/residents can ONLY reach their own tickets here.
  if (path === "/api/requests/track") {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const session = await optionalSession(db, headers);
    const isStaff = session && FULL_QUEUE_ROLES.has(session.role);
    const email = normalizeEmail(query.get("email"));
    const ticketId = String(query.get("ticketId") || "").trim();

    if (isStaff && !email) {
      // Staff may look a ticket up by id alone.
      if (!ticketId) return { status: 400, body: { ok: false, error: "Provide a ticketId." } };
      const row = await db.queryOne("SELECT * FROM requests WHERE id=?", [ticketId]);
      if (!row) return { status: 404, body: { ok: false, error: "No ticket found for that id." } };
      return { status: 200, body: { ok: true, items: [await refreshTriageRow(db, row)] } };
    }
    if (!email || !EMAIL_REGEX.test(email)) {
      return { status: 400, body: { ok: false, error: "Enter the email address you used to submit the request." } };
    }
    if (ticketId) {
      const row = await db.queryOne("SELECT * FROM requests WHERE id=?", [ticketId]);
      if (!row || normalizeEmail(row.email) !== email) {
        return { status: 404, body: { ok: false, error: "No ticket found for that email and ticket ID." } };
      }
      return { status: 200, body: { ok: true, items: [await refreshTriageRow(db, row)] } };
    }
    const rows = await db.queryAll(
      "SELECT * FROM requests WHERE LOWER(email)=? ORDER BY created_at DESC",
      [email]
    );
    const items = [];
    for (const row of rows) items.push(await refreshTriageRow(db, row));
    return { status: 200, body: { ok: true, items } };
  }

  // Single request GET /api/requests/:id
  if (path.startsWith("/api/requests/") && path.length > "/api/requests/".length) {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const requestId = path.slice("/api/requests/".length);
    if (!isUuid(requestId)) {
      return { status: 400, body: { ok: false, error: "Invalid request id." } };
    }
    const row = await db.queryOne("SELECT * FROM requests WHERE id=?", [requestId]);
    if (!row) return { status: 404, body: { ok: false, error: "Request not found" } };
    // Privacy: only the owner (matching email) or dispatch staff may read a ticket by id.
    const session = await optionalSession(db, headers);
    const isStaff = session && FULL_QUEUE_ROLES.has(session.role);
    if (!isStaff) {
      const email = normalizeEmail(query.get("email"));
      if (!email || normalizeEmail(row.email) !== email) {
        return { status: 403, body: { ok: false, error: "This ticket is private. Track it with the email you submitted it with." } };
      }
    }
    return {
      status: 200,
      body: { ok: true, request: await refreshTriageRow(db, row) }
    };
  }

  // /api/requests
  if (path === "/api/requests") {
    if (upperMethod === "GET") {
      const session = await optionalSession(db, headers);
      const isStaff = session && FULL_QUEUE_ROLES.has(session.role);
      let rows;
      if (isStaff) {
        rows = await db.queryAll("SELECT * FROM requests ORDER BY created_at DESC");
      } else {
        // Guests and residents only ever see their OWN tickets, matched by email.
        const email = normalizeEmail(query.get("email"));
        if (!email) return { status: 200, body: { items: [] } };
        rows = await db.queryAll(
          "SELECT * FROM requests WHERE LOWER(email)=? ORDER BY created_at DESC",
          [email]
        );
      }
      const items = [];
      for (const row of rows) {
        items.push(await refreshTriageRow(db, row));
      }
      return { status: 200, body: { items } };
    }
    if (upperMethod === "POST") {
      try {
        const location = String(body.location ?? "").trim();
        const area = String(body.area ?? "Unknown").trim();
        const householdSize = toInt(body.householdSize ?? 1, 1);
        const need = String(body.need ?? "RESCUE").trim().toUpperCase();
        const email = normalizeEmail(body.email);
        if (location.length < 3) throw new Error("Location is required");
        if (!area) throw new Error("Area is required");
        if (householdSize < 1 || householdSize > 30) throw new Error("Household size must be 1-30");
        if (!VALID_NEEDS.has(need)) throw new Error("Invalid need type");
        if (!EMAIL_REGEX.test(email)) throw new Error("A valid email address is required to track your request.");

        const medical = toBool(body.medical);
        const children = toBool(body.children);
        const elderly = toBool(body.elderly);
        const notes = String(body.notes ?? "").trim();
        const rawId = body.id ? String(body.id).trim() : "";
        if (rawId && !isUuid(rawId)) throw new Error("Invalid request UUID");
        const id = rawId || crypto.randomUUID();

        const existing = await db.queryOne("SELECT id FROM requests WHERE id=?", [id]);
        if (existing) {
          return { status: 409, body: { ok: false, error: `Duplicate request id: ${id}` } };
        }

        const now = new Date();
        const createdAt = now.toISOString();
        const triage = scoreTriage(
          { location, area, householdSize, need, medical, children, elderly, notes, createdAt },
          now
        );

        await db.transaction(async (tx) => {
          await tx.execute(
            "INSERT INTO requests(id,location,area,household_size,need,medical,children,elderly,notes,status,created_at,assigned_resource_id,priority_score,score_breakdown,source,email) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
              id,
              location,
              area,
              householdSize,
              need,
              medical ? 1 : 0,
              children ? 1 : 0,
              elderly ? 1 : 0,
              notes,
              "PENDING",
              createdAt,
              null,
              triage.score,
              triage.breakdown.join("\n"),
              "WEB",
              email
            ]
          );
          await appendAudit(tx, "resident", "REQUEST_SUBMITTED", `Request ${id} status=PENDING source=WEB`);
        });

        const saved = await db.queryOne("SELECT * FROM requests WHERE id=?", [id]);
        return {
          status: 201,
          body: { ok: true, request: requestRowToJson(saved) }
        };
      } catch (err) {
        if (err?.code === "23505" || /unique constraint/i.test(String(err?.message || ""))) {
          return { status: 409, body: { ok: false, error: "Duplicate request id" } };
        }
        return { status: 400, body: { ok: false, error: err.message || "Invalid request." } };
      }
    }
    return { status: 405, body: { ok: false, error: "Method not allowed" } };
  }

  // /api/sms-bridge
  if (path === "/api/sms-bridge") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    try {
      const parsed = parseSmsPayload(String(body.message ?? ""));
      const rawId = body.id ? String(body.id).trim() : "";
      if (rawId && !isUuid(rawId)) {
        return { status: 400, body: { ok: false, error: "Invalid request UUID" } };
      }
      const id = rawId || crypto.randomUUID();
      const existing = await db.queryOne("SELECT id FROM requests WHERE id=?", [id]);
      if (existing) {
        return { status: 409, body: { ok: false, error: `Duplicate request id: ${id}` } };
      }

      const now = new Date();
      const createdAt = now.toISOString();
      const triage = scoreTriage({ ...parsed, createdAt }, now);

      await db.transaction(async (tx) => {
        await tx.execute(
          "INSERT INTO requests(id,location,area,household_size,need,medical,children,elderly,notes,status,created_at,assigned_resource_id,priority_score,score_breakdown,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            id,
            parsed.location,
            parsed.area,
            parsed.householdSize,
            parsed.need,
            parsed.medical ? 1 : 0,
            parsed.children ? 1 : 0,
            parsed.elderly ? 1 : 0,
            parsed.notes,
            "PENDING",
            createdAt,
            null,
            triage.score,
            triage.breakdown.join("\n"),
            "SMS_BRIDGE"
          ]
        );
        await appendAudit(tx, "resident", "REQUEST_SUBMITTED", `Request ${id} status=PENDING source=SMS_BRIDGE`);
      });

      const saved = await db.queryOne("SELECT * FROM requests WHERE id=?", [id]);
      return {
        status: 201,
        body: {
          ok: true,
          location: parsed.location,
          area: parsed.area,
          need: parsed.need,
          request: requestRowToJson(saved)
        }
      };
    } catch (err) {
      if (err?.code === "23505" || /unique constraint/i.test(String(err?.message || ""))) {
        return { status: 409, body: { ok: false, error: "Duplicate request id" } };
      }
      return { status: 400, body: { ok: false, error: err.message || "Invalid SMS payload." } };
    }
  }

  // /api/demo/surge and /api/demo/surge/status
  if (path === "/api/demo/surge" || path === "/api/demo/surge/status") {
    const isStatus = path === "/api/demo/surge/status";
    if (upperMethod !== (isStatus ? "GET" : "POST")) {
      return { status: 405, body: { ok: false, error: "Method not allowed" } };
    }
    const auth = await requirePermission(db, headers, "demo.surge");
    if (auth.error) return auth.error;

    if (!isStatus) {
      const runId = crypto.randomUUID();
      const startedAt = new Date().toISOString();
      await db.transaction(async (tx) => {
        await appendAudit(
          tx,
          auth.session.username,
          "CRISIS_SURGE_STARTED",
          `Started surge ${runId} with ${SURGE_SAMPLES.length} requests`
        );
        for (let i = 0; i < SURGE_SAMPLES.length; i++) {
          const sample = SURGE_SAMPLES[i];
          const reqId = crypto.randomUUID();
          const created = new Date(Date.now() - (SURGE_SAMPLES.length - 1 - i) * 1000);
          const createdAt = created.toISOString();
          const triage = scoreTriage({ ...sample, createdAt }, new Date());
          await tx.execute(
            "INSERT INTO requests(id,location,area,household_size,need,medical,children,elderly,notes,status,created_at,assigned_resource_id,priority_score,score_breakdown,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [
              reqId,
              sample.location,
              sample.area,
              sample.householdSize,
              sample.need,
              sample.medical ? 1 : 0,
              sample.children ? 1 : 0,
              sample.elderly ? 1 : 0,
              sample.notes,
              "PENDING",
              createdAt,
              null,
              triage.score,
              triage.breakdown.join("\n"),
              "CRISIS_SURGE"
            ]
          );
          await appendAudit(tx, "resident", "REQUEST_SUBMITTED", `Request ${reqId} status=PENDING source=CRISIS_SURGE`);
        }
        const completedAt = new Date().toISOString();
        const message = `Crisis surge complete — ${SURGE_SAMPLES.length} requests added. Existing records were kept.`;
        await appendAudit(
          tx,
          "system",
          "CRISIS_SURGE_COMPLETED",
          `Surge ${runId} added ${SURGE_SAMPLES.length} of ${SURGE_SAMPLES.length} requests`
        );
        await tx.execute(
          "INSERT INTO surge_runs(id,active,planned,submitted,failed,sla_alerts,started_at,completed_at,message) VALUES(?,0,?,?,0,0,?,?,?)",
          [runId, SURGE_SAMPLES.length, SURGE_SAMPLES.length, startedAt, completedAt, message]
        );
      });

      const latest = await db.queryOne("SELECT * FROM surge_runs ORDER BY started_at DESC LIMIT 1");
      return {
        status: 202,
        body: {
          started: true,
          active: false,
          runId: latest.id,
          planned: Number(latest.planned),
          submitted: Number(latest.submitted),
          failed: Number(latest.failed),
          slaAlerts: Number(latest.sla_alerts),
          startedAt: latest.started_at,
          completedAt: latest.completed_at,
          message: latest.message
        }
      };
    }

    const latest = await db.queryOne("SELECT * FROM surge_runs ORDER BY started_at DESC LIMIT 1");
    if (!latest) {
      return {
        status: 200,
        body: {
          active: false,
          runId: null,
          planned: SURGE_SAMPLES.length,
          submitted: 0,
          failed: 0,
          slaAlerts: 0,
          startedAt: null,
          completedAt: null,
          message: "Ready — no surge is running."
        }
      };
    }
    const surgeRows = await db.queryAll(
      "SELECT id, created_at, priority_score FROM requests WHERE source='CRISIS_SURGE' AND status='PENDING'"
    );
    const nowMs = Date.now();
    const slaAlerts = surgeRows.filter(
      (r) => Number(r.priority_score) >= 80 && nowMs - new Date(r.created_at).getTime() >= 30_000
    ).length;

    return {
      status: 200,
      body: {
        active: Boolean(Number(latest.active)),
        runId: latest.id,
        planned: Number(latest.planned),
        submitted: Number(latest.submitted),
        failed: Number(latest.failed),
        slaAlerts,
        startedAt: latest.started_at,
        completedAt: latest.completed_at,
        message: slaAlerts
          ? `SLA alert: ${slaAlerts} critical surge request(s) pending beyond 30 seconds.`
          : latest.message
      }
    };
  }

  // /api/resources
  if (path === "/api/resources") {
    if (upperMethod === "GET") {
      // Fleet/teams and sector capacity are internal dispatch data — never public.
      const auth = await requirePermission(db, headers, ["resources.manage", "requests.assign"]);
      if (auth.error) return auth.error;
      const rows = await db.queryAll("SELECT * FROM resources");
      return { status: 200, body: { items: rows.map(resourceRowToJson) } };
    }
    if (upperMethod === "POST") {
      const auth = await requirePermission(db, headers, "resources.manage");
      if (auth.error) return auth.error;
      try {
        const id = String(body.id ?? "").trim();
        const name = String(body.name ?? "").trim();
        const type = String(body.type ?? "BOAT").trim().toUpperCase();
        const area = String(body.area ?? "Sector A").trim();
        const available = body.available === undefined ? true : toBool(body.available);
        if (!id || !name) throw new Error("Resource id and name are required");
        if (!VALID_RESOURCE_TYPES.has(type)) throw new Error("Invalid resource type");

        await db.transaction(async (tx) => {
          await tx.execute(
            "INSERT INTO resources(id,name,type,area,available,assigned_request_id) VALUES(?,?,?,?,?,NULL) " +
              "ON CONFLICT(id) DO UPDATE SET name=excluded.name,type=excluded.type,area=excluded.area,available=excluded.available,assigned_request_id=NULL",
            [id, name, type, area, available ? 1 : 0]
          );
          await appendAudit(tx, auth.session.username, "RESOURCE_CREATE", `Created resource ${id}`);
        });
        const saved = await db.queryOne("SELECT * FROM resources WHERE id=?", [id]);
        return { status: 201, body: { ok: true, resource: resourceRowToJson(saved) } };
      } catch (err) {
        return { status: 400, body: { ok: false, error: err.message || "Invalid resource." } };
      }
    }
    return { status: 405, body: { ok: false, error: "Method not allowed" } };
  }

  // /api/donations
  if (path === "/api/donations") {
    if (upperMethod === "GET") {
      const now = new Date();
      const rows = await db.queryAll("SELECT * FROM donations");
      const items = rows.map((row) => donationRowToJson(row, now)).sort((a, b) => {
        const rank = { EXPIRING_SOON: 0, OK: 1, EXPIRED: 2 };
        const diff = (rank[a.expiryStatus] ?? 9) - (rank[b.expiryStatus] ?? 9);
        if (diff !== 0) return diff;
        const expDiff = new Date(a.expiresAt) - new Date(b.expiresAt);
        return expDiff !== 0 ? expDiff : a.id.localeCompare(b.id);
      });
      return { status: 200, body: { items } };
    }
    if (upperMethod === "POST") {
      const auth = await requirePermission(db, headers, ["donations.manage", "donations.create"]);
      if (auth.error) return auth.error;
      try {
        const rawId = String(body.id ?? "").trim();
        const id = rawId || `DON-${crypto.randomUUID().slice(0, 6).toUpperCase()}`;
        const donorName = String(body.donorName ?? "Anonymous").trim();
        const category = String(body.category ?? "Food").trim();
        const boxes = toInt(body.boxes ?? 0, 0);
        const expiresInMinutes = toInt(body.expiresInMinutes ?? 360, 360);
        const targetArea = String(body.targetArea ?? "").trim();
        const partnerType = String(body.partnerType ?? "").trim();
        if (!id || boxes <= 0) throw new Error("Donation id and positive boxes are required");
        const preparedAt = new Date().toISOString();
        const expiresAt = new Date(Date.now() + expiresInMinutes * 60_000).toISOString();

        await db.transaction(async (tx) => {
          await tx.execute(
            "INSERT INTO donations(id,donor_name,category,total_boxes,remaining_boxes,prepared_at,expires_at) VALUES(?,?,?,?,?,?,?) " +
              "ON CONFLICT(id) DO UPDATE SET donor_name=excluded.donor_name,category=excluded.category,total_boxes=excluded.total_boxes,remaining_boxes=excluded.remaining_boxes,prepared_at=excluded.prepared_at,expires_at=excluded.expires_at",
            [id, donorName, category, boxes, boxes, preparedAt, expiresAt]
          );
          const extra = [
            partnerType ? `partner=${partnerType}` : "",
            targetArea ? `target=${targetArea}` : ""
          ].filter(Boolean).join(" ");
          await appendAudit(
            tx,
            auth.session.username,
            "DONATION_CREATE",
            `Created donation ${id} boxes=${boxes}${extra ? ` ${extra}` : ""}`
          );
        });
        const saved = await db.queryOne("SELECT * FROM donations WHERE id=?", [id]);
        return {
          status: 201,
          body: {
            ok: true,
            donation: donationRowToJson(saved),
            ...(targetArea ? { targetArea } : {}),
            ...(partnerType ? { partnerType } : {})
          }
        };
      } catch (err) {
        return { status: 400, body: { ok: false, error: err.message || "Invalid donation." } };
      }
    }
    return { status: 405, body: { ok: false, error: "Method not allowed" } };
  }

  // /api/assign
  if (path === "/api/assign") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const auth = await requirePermission(db, headers, "requests.assign");
    if (auth.error) return auth.error;

    const requestId = String(body.requestId ?? "").trim();
    const resourceId = String(body.resourceId ?? "").trim();
    if (!requestId || !resourceId) {
      return { status: 409, body: { ok: false, error: "requestId and resourceId required" } };
    }

    try {
      await db.transaction(async (tx) => {
        const reqRow = await tx.queryOne("SELECT * FROM requests WHERE id=?", [requestId]);
        if (!reqRow) throw new Error("Request not found");
        if (reqRow.status !== "PENDING") {
          throw new Error(`Request is not pending: ${reqRow.status}`);
        }
        const resRow = await tx.queryOne("SELECT * FROM resources WHERE id=?", [resourceId]);
        if (!resRow) throw new Error("Resource not found");

        const reserved = await tx.execute(
          "UPDATE resources SET available=0, assigned_request_id=? WHERE id=? AND available=1",
          [requestId, resourceId]
        );
        if (reserved.changes !== 1) {
          throw new Error(`Resource already assigned: ${resourceId}`);
        }
        const updatedReq = await tx.execute(
          "UPDATE requests SET status='ASSIGNED', assigned_resource_id=? WHERE id=? AND status='PENDING'",
          [resourceId, requestId]
        );
        if (updatedReq.changes !== 1) {
          throw new Error("Request status changed concurrently");
        }
        await appendAudit(tx, auth.session.username, "ASSIGNED", `Request ${requestId} -> ${resourceId}`);
      });

      return {
        status: 200,
        body: { ok: true, requestId, resourceId, actor: auth.session.username }
      };
    } catch (err) {
      return { status: 409, body: { ok: false, error: err.message || "Assignment conflict" } };
    }
  }

  // /api/claim-food
  if (path === "/api/claim-food") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const auth = await requirePermission(db, headers, "donations.claim");
    if (auth.error) return auth.error;

    const donationId = String(body.donationId ?? "").trim();
    const boxes = toInt(body.boxes ?? 1, 1);
    const targetArea = String(body.targetArea ?? "").trim();
    const recipientNote = String(body.recipientNote ?? "").trim();
    if (!donationId || boxes <= 0) {
      return { status: 409, body: { ok: false, error: "boxes must be > 0" } };
    }

    try {
      await db.transaction(async (tx) => {
        const don = await tx.queryOne("SELECT * FROM donations WHERE id=?", [donationId]);
        if (!don) throw new Error("Donation not found");
        const expiry = assessDonationExpiry({ expiresAt: don.expires_at }, new Date());
        if (expiry.expiryStatus === "EXPIRED") {
          await appendAudit(tx, auth.session.username, "CLAIM_EXPIRED_REJECTED", `Expired donation ${donationId}`);
          throw new Error(`Cannot claim expired donation batch: ${donationId}`);
        }
        const updated = await tx.execute(
          "UPDATE donations SET remaining_boxes = remaining_boxes - ? WHERE id=? AND remaining_boxes >= ?",
          [boxes, donationId, boxes]
        );
        if (updated.changes !== 1) {
          throw new Error("Not enough boxes remaining");
        }
        const dest = targetArea ? ` -> Sent to ${targetArea}` : "";
        const note = recipientNote ? ` (${recipientNote})` : "";
        await appendAudit(
          tx,
          auth.session.username,
          "FOOD_CLAIMED",
          `Claimed ${boxes} from ${donationId}${dest}${note}`
        );
      });
      return {
        status: 200,
        body: {
          ok: true,
          actor: auth.session.username,
          donationId,
          boxes,
          ...(targetArea ? { targetArea } : {})
        }
      };
    } catch (err) {
      return { status: 409, body: { ok: false, error: err.message || "Claim failed" } };
    }
  }

  // /api/audit & /api/audit/verify
  if (path === "/api/audit/verify") {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const auth = await requirePermission(db, headers, "audit.verify");
    if (auth.error) return auth.error;
    return { status: 200, body: await verifyAuditChain(db) };
  }

  if (path === "/api/audit") {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const orderCol = db.auditOrderColumn || (db.dialect === "postgres" ? "seq" : "rowid");
    const rows = await db.queryAll(
      `SELECT id, at, actor, action, details FROM audit_events ORDER BY ${orderCol} DESC`
    );
    return { status: 200, body: { items: rows } };
  }

  // /api/register (public self-registration strictly limited to RESIDENT or VOLUNTEER)
  if (path === "/api/register") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    try {
      const fullNameRaw = body.fullName !== undefined && String(body.fullName).trim() ? body.fullName : body.displayName;
      const fullName = String(fullNameRaw ?? "").trim().replace(/\s+/g, " ");
      if (fullName.length < 2 || fullName.length > 60 || /[\u0000-\u001f\u007f<>\"]/.test(fullName)) {
        return { status: 400, body: { ok: false, error: "Full name must be 2–60 valid characters." } };
      }
      const username = String(body.username ?? "").trim();
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
        return {
          status: 400,
          body: { ok: false, error: "Username must be 3-32 letters, digits, dots, underscores or hyphens." }
        };
      }
      const rawPhone = String(body.phone ?? "").trim();
      const phone = rawPhone ? rawPhone.replace(/[\s()-]/g, "") : "";
      if (phone && !/^\+?[0-9]{7,15}$/.test(phone)) {
        return { status: 400, body: { ok: false, error: "Enter a valid phone number (7-15 digits, optional +)." } };
      }
      const password = String(body.password ?? "");
      if (!password.trim() || password.length < 8 || password.length > 128) {
        return { status: 400, body: { ok: false, error: "Password must be at least 8 characters." } };
      }

      const rawRole = String(body.role ?? "").trim().toUpperCase();
      const role = rawRole || "RESIDENT";
      const knownRoles = new Set([
        "RESIDENT", "VOLUNTEER", "DONOR", "SHELTER_MANAGER", "PROVIDER",
        "COORDINATOR", "AGENCY_ADMIN", "SUPER_ADMIN", "AUDITOR", "ADMIN"
      ]);
      if (!knownRoles.has(role)) {
        return { status: 400, body: { ok: false, error: "Unsupported role. Choose RESIDENT or VOLUNTEER." } };
      }
      if (role !== "RESIDENT" && role !== "VOLUNTEER") {
        return { status: 403, body: { ok: false, error: "Self-registration is restricted to RESIDENT or VOLUNTEER roles." } };
      }

      const salt = PasswordHasher.newSaltBase64();
      const hash = PasswordHasher.hashBase64(password, salt);
      const now = new Date();
      const nowIso = now.toISOString();
      const expiresIso = new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString();
      const token = createSessionToken(db, username, nowIso, expiresIso);

      await db.transaction(async (tx) => {
        const dup = await tx.queryOne("SELECT username FROM users WHERE LOWER(username)=LOWER(?)", [username]);
        if (dup) {
          const err = new Error("That username is already registered.");
          err.httpStatus = 409;
          throw err;
        }
        await tx.execute(
          "INSERT INTO users(username,role,salt_base64,hash_base64,status,organization_id,district_id,failed_login_attempts,phone,display_name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
          [username, role, salt, hash, "ACTIVE", "demo-org", "demo-district", 0, phone, fullName, nowIso]
        );
        await tx.execute(
          "INSERT INTO sessions(token_hash,username,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)",
          [sha256Hex(token), username, nowIso, expiresIso, nowIso]
        );
        await appendAudit(tx, username, "USER_REGISTERED", `Self-registered ${username} (${role})`);
      });

      const permissions = RolePermissions.codesFor(role);
      const greet = greetingFor({ username, role, display_name: fullName });
      return {
        status: 201,
        body: {
          ok: true,
          token,
          user: {
            username,
            fullName: greet.displayName,
            displayName: greet.displayName,
            phone,
            role,
            status: "ACTIVE",
            permissions
          },
          username,
          role,
          permissions,
          ...greet
        }
      };
    } catch (err) {
      if (err?.httpStatus === 409 || err?.code === "23505" || /unique constraint/i.test(String(err?.message || ""))) {
        return { status: 409, body: { ok: false, error: "That username is already registered." } };
      }
      return { status: 400, body: { ok: false, error: err.message || "Invalid registration details." } };
    }
  }

  // /api/tts (optional neural TTS hook with zero-crash browser fallback)
  if (path === "/api/tts") {
    const elevenKey = String(process.env.ELEVENLABS_API_KEY || "").trim();
    const openAiKey = String(process.env.OPENAI_API_KEY || "").trim();
    const configuredProvider = elevenKey ? "elevenlabs" : openAiKey ? "openai" : "browser";
    if (upperMethod === "GET") {
      return {
        status: 200,
        body: { ok: true, neuralConfigured: configuredProvider !== "browser", provider: configuredProvider }
      };
    }
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const text = String(body.text ?? "").trim();
    if (!text || text.length > 1500) {
      return { status: 400, body: { ok: false, error: "Provide 1–1500 characters for TTS." } };
    }
    try {
      if (elevenKey) {
        const voiceId = String(process.env.ELEVENLABS_VOICE_ID || "21m00Tcm4TlvDq8ikWAM").trim();
        const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "xi-api-key": elevenKey },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify({ text, model_id: "eleven_multilingual_v2" })
        });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          return {
            status: 200,
            body: { ok: true, mode: "neural", provider: "elevenlabs", mimeType: "audio/mpeg", audioBase64: buf.toString("base64") }
          };
        }
      }
      if (openAiKey) {
        const model = String(process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts").trim();
        const voice = String(process.env.OPENAI_TTS_VOICE || "alloy").trim();
        const res = await fetch("https://api.openai.com/v1/audio/speech", {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: `Bearer ${openAiKey}` },
          signal: AbortSignal.timeout(6000),
          body: JSON.stringify({ model, voice, input: text })
        });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          return {
            status: 200,
            body: { ok: true, mode: "neural", provider: "openai", mimeType: "audio/mpeg", audioBase64: buf.toString("base64") }
          };
        }
      }
    } catch {
      // Seamless browser fallback
    }
    return { status: 200, body: { ok: true, mode: "browser-tts", provider: "browser", mimeType: "", audioBase64: null } };
  }

  // /api/login
  if (path === "/api/login") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const username = String(body.username ?? "").trim();
    const password = String(body.password ?? "");
    if (!username || !password.trim()) {
      await appendAudit(db, username || "unknown", "LOGIN_FAILED", "Failed sign-in attempt");
      return { status: 401, body: { ok: false, error: "Invalid username or password" } };
    }

    const user = await db.queryOne("SELECT * FROM users WHERE username=?", [username]);
    if (!user || !PasswordHasher.matches(password, user.salt_base64, user.hash_base64)) {
      if (user) {
        await db.execute(
          "UPDATE users SET failed_login_attempts = failed_login_attempts + 1, " +
            "status = CASE WHEN failed_login_attempts + 1 >= ? THEN 'LOCKED' ELSE status END " +
            "WHERE username=? AND status='ACTIVE'",
          [FAILED_LOGIN_LIMIT, username]
        );
      }
      await appendAudit(db, username || "unknown", "LOGIN_FAILED", "Failed sign-in attempt");
      return { status: 401, body: { ok: false, error: "Invalid username or password" } };
    }
    if (user.status === "LOCKED") {
      return {
        status: 401,
        body: { ok: false, error: "Account locked. Contact an agency administrator." }
      };
    }
    if (user.status !== "ACTIVE") {
      return {
        status: 401,
        body: {
          ok: false,
          error: `Account is ${String(user.status).toLowerCase().replace(/_/g, " ")}.`
        }
      };
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const expiresIso = new Date(now.getTime() + SESSION_LIFETIME_MS).toISOString();
    const token = createSessionToken(db, user.username, nowIso, expiresIso);

    await db.transaction(async (tx) => {
      await tx.execute("UPDATE users SET failed_login_attempts=0 WHERE username=? AND status='ACTIVE'", [
        username
      ]);
      await tx.execute(
        "INSERT INTO sessions(token_hash,username,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)",
        [sha256Hex(token), username, nowIso, expiresIso, nowIso]
      );
      await appendAudit(tx, username, "LOGIN", `User signed in (${user.role})`);
    });

    return {
      status: 200,
      body: {
        ok: true,
        token,
        username: user.username,
        role: user.role,
        permissions: RolePermissions.codesFor(user.role),
        ...greetingFor(user)
      }
    };
  }

  // /api/me
  if (path === "/api/me") {
    if (upperMethod !== "GET") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const session = await optionalSession(db, headers);
    if (!session) return { status: 401, body: { ok: false, error: "Not signed in" } };
    const user = await db.queryOne("SELECT * FROM users WHERE username=?", [session.username]);
    return {
      status: 200,
      body: {
        ok: true,
        username: session.username,
        role: session.role,
        permissions: RolePermissions.codesFor(session.role),
        signedInAt: session.createdAt,
        ...(user ? greetingFor(user) : {})
      }
    };
  }

  // /api/logout
  if (path === "/api/logout") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const session = await optionalSession(db, headers);
    if (session) {
      await db.transaction(async (tx) => {
        await tx.execute(
          "UPDATE sessions SET revoked_at=? WHERE token_hash=? AND revoked_at IS NULL",
          [new Date().toISOString(), session.tokenHash]
        );
        await appendAudit(tx, session.username, "LOGOUT", "User signed out");
      });
    }
    return { status: 200, body: { ok: true } };
  }

  // /api/auth/otp/request
  if (path === "/api/auth/otp/request") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    try {
      const purpose = String(body.purpose ?? "REGISTRATION").trim().toUpperCase();
      if (!VALID_OTP_PURPOSES.has(purpose)) throw new Error("Unsupported OTP purpose.");
      const phone = normalizePhone(body.phone);
      const now = new Date();
      const nowIso = now.toISOString();

      const prev = await db.queryOne(
        "SELECT resend_after FROM otp_challenges WHERE phone=? AND purpose=? ORDER BY created_at DESC LIMIT 1",
        [phone, purpose]
      );
      if (prev && prev.resend_after > nowIso) {
        return {
          status: 400,
          body: { ok: false, error: "Please wait before requesting another code." }
        };
      }

      const challengeId = crypto.randomUUID();
      const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
      const salt = Buffer.from(challengeId, "utf8").toString("base64");
      const codeHash = PasswordHasher.hashBase64(code, salt);
      const expiresAt = new Date(now.getTime() + 5 * 60_000).toISOString();
      const resendAfter = new Date(now.getTime() + 60_000).toISOString();

      await db.execute(
        "INSERT INTO otp_challenges(id,phone,code_hash,purpose,created_at,expires_at,resend_after,attempts) VALUES(?,?,?,?,?,?,?,0)",
        [challengeId, phone, codeHash, purpose, nowIso, expiresAt, resendAfter]
      );
      return {
        status: 201,
        body: { ok: true, challengeId, expiresAt, demoCode: code }
      };
    } catch (err) {
      return { status: 400, body: { ok: false, error: err.message || "Invalid OTP request." } };
    }
  }

  // /api/auth/otp/verify
  if (path === "/api/auth/otp/verify") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    try {
      const challengeId = String(body.challengeId ?? "").trim();
      const code = String(body.code ?? "").trim();
      const phone = body.phone ? normalizePhone(body.phone) : null;
      const purpose = body.purpose ? String(body.purpose).trim().toUpperCase() : null;
      if (purpose && !VALID_OTP_PURPOSES.has(purpose)) throw new Error("Invalid purpose");
      const verified = await verifyOtpChallenge(db, challengeId, code, phone, purpose);
      return {
        status: verified ? 200 : 400,
        body: { ok: verified, verified, error: verified ? "" : "Code invalid or expired." }
      };
    } catch {
      return { status: 400, body: { ok: false, error: "Code invalid or expired." } };
    }
  }

  // /api/invites
  if (path === "/api/invites") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const auth = await requirePermission(db, headers, "invitations.manage");
    if (auth.error) return auth.error;
    try {
      const actor = await db.queryOne("SELECT * FROM users WHERE username=?", [auth.session.username]);
      const role = String(body.role ?? "").trim().toUpperCase();
      if (role !== "COORDINATOR" && role !== "SHELTER_MANAGER") {
        throw new Error("Only coordinator and shelter-manager invitations are allowed.");
      }
      const expiryMinutes = body.expiryMinutes !== undefined && String(body.expiryMinutes).trim()
        ? toInt(body.expiryMinutes, 1440)
        : 1440;
      if (expiryMinutes < 10 || expiryMinutes > 7 * 1440) {
        throw new Error("Invitation expiry must be between 10 minutes and 7 days.");
      }
      const token = crypto.randomBytes(32).toString("base64url");
      const now = new Date();
      const expiresAt = new Date(now.getTime() + expiryMinutes * 60_000).toISOString();
      await db.transaction(async (tx) => {
        await tx.execute(
          "INSERT INTO invites(id,token_hash,organization_id,district_id,role,created_by,created_at,expires_at) VALUES(?,?,?,?,?,?,?,?)",
          [
            crypto.randomUUID(),
            sha256Hex(token),
            actor.organization_id,
            actor.district_id,
            role,
            actor.username,
            now.toISOString(),
            expiresAt
          ]
        );
        await appendAudit(tx, auth.session.username, "INVITATION_CREATED", `Created invitation for ${role}`);
      });
      return { status: 201, body: { ok: true, token, role, expiresAt } };
    } catch (err) {
      return { status: 400, body: { ok: false, error: err.message || "Invalid invitation request." } };
    }
  }

  // /api/invites/accept
  if (path === "/api/invites/accept") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    try {
      const token = String(body.token ?? "").trim();
      const phone = String(body.phone ?? "").trim();
      const username = String(body.username ?? "").trim();
      const password = String(body.password ?? "");
      if (!token) throw new Error("Invitation token is required.");
      if (!/^[A-Za-z0-9._-]{3,32}$/.test(username)) {
        throw new Error("Username must be 3-32 letters, digits, dots, underscores or hyphens.");
      }
      if (password.length < 12) {
        throw new Error("Password must contain at least 12 characters.");
      }
      if (!phone) throw new Error("Verified phone number is required.");

      const tokenHash = sha256Hex(token);
      const nowIso = new Date().toISOString();
      const invite = await db.queryOne(
        "SELECT * FROM invites WHERE token_hash=? AND accepted_at IS NULL AND expires_at>?",
        [tokenHash, nowIso]
      );
      if (!invite) {
        return {
          status: 400,
          body: { ok: false, error: "Invitation is invalid, expired or already used." }
        };
      }
      const existingUser = await db.queryOne("SELECT username FROM users WHERE username=?", [username]);
      if (existingUser) {
        return { status: 400, body: { ok: false, error: "That username is already in use." } };
      }

      const verified = await verifyOtpChallenge(
        db,
        String(body.challengeId ?? "").trim(),
        String(body.code ?? "").trim(),
        normalizePhone(phone),
        "INVITATION"
      );
      if (!verified) {
        return { status: 400, body: { ok: false, error: "Code invalid or expired." } };
      }

      const salt = PasswordHasher.newSaltBase64();
      const passwordHash = PasswordHasher.hashBase64(password, salt);

      await db.transaction(async (tx) => {
        const res = await tx.execute(
          "UPDATE invites SET accepted_at=?, accepted_by=? WHERE id=? AND accepted_at IS NULL AND expires_at>?",
          [nowIso, username, invite.id, nowIso]
        );
        if (res.changes !== 1) {
          throw new Error("Invitation is invalid, expired or already used.");
        }
        await tx.execute(
          "INSERT INTO users(username,role,salt_base64,hash_base64,status,organization_id,district_id,failed_login_attempts,phone,display_name,created_at,verified_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",
          [
            username,
            invite.role,
            salt,
            passwordHash,
            "ACTIVE",
            invite.organization_id,
            invite.district_id,
            0,
            phone,
            username,
            nowIso,
            nowIso
          ]
        );
        await appendAudit(tx, username, "INVITATION_ACCEPTED", `Accepted invitation as ${invite.role}`);
      });

      return { status: 201, body: { ok: true, username, role: invite.role } };
    } catch (err) {
      return { status: 400, body: { ok: false, error: err.message || "Could not accept invitation." } };
    }
  }

  // /api/admin/users/status
  if (path === "/api/admin/users/status") {
    if (upperMethod !== "POST") return { status: 405, body: { ok: false, error: "Method not allowed" } };
    const auth = await requirePermission(db, headers, "users.manage");
    if (auth.error) return auth.error;
    try {
      const actor = await db.queryOne("SELECT * FROM users WHERE username=?", [auth.session.username]);
      const targetUsername = String(body.username ?? "").trim();
      const targetStatus = String(body.status ?? "").trim().toUpperCase();
      const reason = String(body.reason ?? "").trim();

      if (!VALID_ACCOUNT_STATUSES.has(targetStatus)) throw new Error("Invalid status.");
      if (!targetUsername) throw new Error("Target username is required.");
      if (targetUsername === actor.username) {
        throw new Error("You cannot change your own account status.");
      }
      if ((targetStatus === "SUSPENDED" || targetStatus === "DEACTIVATED") && !reason) {
        throw new Error("A reason is required for this account change.");
      }

      const target = await db.queryOne("SELECT * FROM users WHERE username=?", [targetUsername]);
      if (!target) throw new Error("Account not found.");
      if (actor.role === "AGENCY_ADMIN" && actor.organization_id !== target.organization_id) {
        return { status: 403, body: { ok: false, error: "Account is outside your organization." } };
      }
      if (
        actor.role !== "SUPER_ADMIN" &&
        actor.role !== "ADMIN" &&
        (target.role === "SUPER_ADMIN" || target.role === "ADMIN")
      ) {
        return {
          status: 403,
          body: { ok: false, error: "You cannot change a platform administrator account." }
        };
      }
      if (!AccountStateMachine.canTransition(target.status, targetStatus)) {
        throw new Error(`Account cannot transition from ${target.status} to ${targetStatus}.`);
      }

      const isAdmin = (r) => r === "ADMIN" || r === "AGENCY_ADMIN" || r === "SUPER_ADMIN";
      if (isAdmin(target.role) && targetStatus !== "ACTIVE") {
        const countRow = await db.queryOne(
          "SELECT COUNT(*) AS c FROM users WHERE status='ACTIVE' AND role IN ('ADMIN','AGENCY_ADMIN','SUPER_ADMIN')"
        );
        if (Number(countRow?.c || 0) <= 1) {
          throw new Error("The last active administrator cannot be disabled.");
        }
      }

      await db.transaction(async (tx) => {
        const res = await tx.execute(
          "UPDATE users SET status=?, failed_login_attempts=CASE WHEN CAST(? AS TEXT)='ACTIVE' THEN 0 ELSE failed_login_attempts END WHERE username=? AND status=?",
          [targetStatus, targetStatus, target.username, target.status]
        );
        if (res.changes !== 1) throw new Error("Account changed concurrently; reload and try again.");
        await appendAudit(
          tx,
          actor.username,
          "ACCOUNT_STATUS_CHANGED",
          `target=${target.username},from=${target.status},to=${targetStatus},reason=${reason}`
        );
      });

      return { status: 200, body: { ok: true, username: target.username, status: targetStatus } };
    } catch (err) {
      return { status: 400, body: { ok: false, error: err.message || "Invalid account update." } };
    }
  }

  return { status: 404, body: { ok: false, error: `Unknown API route: ${path}` } };
}

async function verifyOtpChallenge(db, challengeId, code, expectedPhone, expectedPurpose) {
  if (!challengeId || !/^[0-9]{6}$/.test(code)) return false;
  const nowIso = new Date().toISOString();
  const ch = await db.queryOne("SELECT * FROM otp_challenges WHERE id=?", [challengeId]);
  if (!ch) return false;
  if (expectedPhone !== null && ch.phone !== expectedPhone) return false;
  if (expectedPurpose !== null && ch.purpose !== expectedPurpose) return false;

  const attemptRes = await db.execute(
    "UPDATE otp_challenges SET attempts = attempts + 1 WHERE id=? AND consumed_at IS NULL AND expires_at>? AND attempts<5",
    [challengeId, nowIso]
  );
  if (attemptRes.changes !== 1) return false;

  const salt = Buffer.from(challengeId, "utf8").toString("base64");
  if (!PasswordHasher.matches(code, salt, ch.code_hash)) return false;

  const consumeRes = await db.execute(
    "UPDATE otp_challenges SET consumed_at=? WHERE id=? AND consumed_at IS NULL AND expires_at>? AND attempts<=5",
    [nowIso, challengeId, nowIso]
  );
  return consumeRes.changes === 1;
}
