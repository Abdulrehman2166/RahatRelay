import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { GENESIS_HASH, PasswordHasher, hashAuditRecord } from "./security.js";
import { scoreTriage } from "./domain.js";

function toPgSql(sql) {
  let index = 0;
  let out = "";
  let inSingleQuote = false;
  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === "'") {
      if (inSingleQuote && sql[i + 1] === "'") {
        out += "''";
        i++;
        continue;
      }
      inSingleQuote = !inSingleQuote;
      out += ch;
      continue;
    }
    if (ch === "?" && !inSingleQuote) {
      index += 1;
      out += `$${index}`;
    } else {
      out += ch;
    }
  }
  return out;
}

function normalizePgParams(params) {
  return params.map((v) => {
    if (v === undefined) return null;
    if (typeof v === "boolean") return v ? 1 : 0;
    return v;
  });
}

async function createPostgresAdapter(connectionString) {
  const { default: pg } = await import("pg");
  const isLocal =
    /localhost|127\.0\.0\.1/i.test(connectionString) ||
    /sslmode=disable/i.test(connectionString);
  const pool = new pg.Pool({
    connectionString,
    max: 5,
    ssl: isLocal ? false : { rejectUnauthorized: false }
  });

  function wrapClient(client) {
    return {
      dialect: "postgres",
      async queryAll(sql, params = []) {
        const res = await client.query(toPgSql(sql), normalizePgParams(params));
        return res.rows;
      },
      async queryOne(sql, params = []) {
        const res = await client.query(toPgSql(sql), normalizePgParams(params));
        return res.rows[0] || null;
      },
      async execute(sql, params = []) {
        const res = await client.query(toPgSql(sql), normalizePgParams(params));
        return { changes: res.rowCount ?? 0 };
      },
      async execRaw(sql) {
        await client.query(sql);
      }
    };
  }

  const root = wrapClient(pool);
  return {
    driver: "postgres",
    persistent: true,
    label: "PostgreSQL (Persistent)",
    dialect: "postgres",
    auditOrderColumn: "seq",
    ...root,
    async transaction(fn) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const tx = wrapClient(client);
        const result = await fn(tx);
        await client.query("COMMIT");
        return result;
      } catch (err) {
        try {
          await client.query("ROLLBACK");
        } catch {}
        throw err;
      } finally {
        client.release();
      }
    },
    async close() {
      await pool.end();
    }
  };
}

function encodeTursoArg(value) {
  if (value === null || value === undefined) return { type: "null" };
  if (typeof value === "boolean") return { type: "integer", value: value ? "1" : "0" };
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return { type: "null" };
    return Number.isInteger(value)
      ? { type: "integer", value: String(value) }
      : { type: "float", value };
  }
  return { type: "text", value: String(value) };
}

function decodeTursoCell(cell) {
  if (!cell || cell.type === "null") return null;
  if (cell.type === "integer") return Number.parseInt(cell.value, 10);
  if (cell.type === "float") return Number(cell.value);
  return cell.value ?? null;
}

function decodeTursoRows(result) {
  const cols = (result?.cols || []).map((c) => c.name);
  return (result?.rows || []).map((row) => {
    const obj = {};
    for (let i = 0; i < cols.length; i++) {
      obj[cols[i]] = decodeTursoCell(row[i]);
    }
    return obj;
  });
}

function createTursoAdapter(rawUrl, authToken) {
  const baseEndpoint = rawUrl.replace(/^libsql:\/\//i, "https://").replace(/\/+$/, "");

  async function callPipeline(requests, baton = null, overrideBase = null) {
    const target = `${(overrideBase || baseEndpoint).replace(/\/+$/, "")}/v2/pipeline`;
    const headers = { "Content-Type": "application/json" };
    if (authToken) headers.Authorization = `Bearer ${authToken}`;
    const body = baton ? { baton, requests } : { requests };
    const resp = await fetch(target, {
      method: "POST",
      headers,
      body: JSON.stringify(body)
    });
    if (!resp.ok) {
      const text = await resp.text();
      throw new Error(`Turso pipeline error (${resp.status}): ${text}`);
    }
    const json = await resp.json();
    for (const item of json.results || []) {
      if (item.type === "error") {
        throw new Error(item.error?.message || "Turso SQL execution failed");
      }
    }
    return json;
  }

  function makeRunner(state) {
    async function runStmt(sql, params = [], closeImmediately = !state.baton) {
      const requests = [{ type: "execute", stmt: { sql, args: params.map(encodeTursoArg) } }];
      if (closeImmediately) requests.push({ type: "close" });
      const res = await callPipeline(requests, state.baton, state.baseUrl);
      if (res.baton !== undefined) state.baton = res.baton;
      if (res.base_url) state.baseUrl = res.base_url;
      return res.results[0]?.response?.result || {};
    }

    return {
      dialect: "turso",
      async queryAll(sql, params = []) {
        return decodeTursoRows(await runStmt(sql, params));
      },
      async queryOne(sql, params = []) {
        const rows = decodeTursoRows(await runStmt(sql, params));
        return rows[0] || null;
      },
      async execute(sql, params = []) {
        const r = await runStmt(sql, params);
        return { changes: r.affected_row_count ?? 0 };
      },
      async execRaw(sql) {
        const stmts = sql
          .split(";")
          .map((s) => s.trim())
          .filter(Boolean);
        for (const stmt of stmts) {
          await runStmt(stmt, []);
        }
      }
    };
  }

  const root = makeRunner({ baton: null, baseUrl: baseEndpoint });
  return {
    driver: "turso",
    persistent: true,
    label: "Turso libSQL (Persistent SQLite)",
    dialect: "sqlite",
    auditOrderColumn: "rowid",
    ...root,
    async transaction(fn) {
      const state = { baton: null, baseUrl: baseEndpoint };
      const beginRes = await callPipeline(
        [{ type: "execute", stmt: { sql: "BEGIN IMMEDIATE" } }],
        null,
        baseEndpoint
      );
      state.baton = beginRes.baton || null;
      state.baseUrl = beginRes.base_url || baseEndpoint;
      const tx = makeRunner(state);
      try {
        const out = await fn(tx);
        await callPipeline(
          [{ type: "execute", stmt: { sql: "COMMIT" } }, { type: "close" }],
          state.baton,
          state.baseUrl
        );
        return out;
      } catch (err) {
        try {
          if (state.baton) {
            await callPipeline(
              [{ type: "execute", stmt: { sql: "ROLLBACK" } }, { type: "close" }],
              state.baton,
              state.baseUrl
            );
          }
        } catch {}
        throw err;
      }
    },
    async close() {}
  };
}

function normalizeSqliteParams(params) {
  return params.map((v) => {
    if (v === undefined) return null;
    if (typeof v === "boolean") return v ? 1 : 0;
    return v;
  });
}

async function createSqliteAdapter(filePath, persistent) {
  const dir = path.dirname(filePath);
  if (dir && dir !== ".") fs.mkdirSync(dir, { recursive: true });

  let mode = "node:sqlite";
  let db;
  let flush = () => {};

  const useNodeSqlite = process.env.RAHATRELAY_SQLITE_ENGINE !== "sqljs";
  if (useNodeSqlite) {
    try {
      const sqlite = await import("node:sqlite");
      db = new sqlite.DatabaseSync(filePath);
      db.exec("PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000;");
    } catch {
      db = null;
    }
  }

  if (!db) {
    mode = "sql.js";
    let initSqlJs;
    try {
      const inlineMod = await import("sql.js/dist/sql-wasm-inline.js");
      initSqlJs = inlineMod.default || inlineMod;
    } catch {
      const stdMod = await import("sql.js");
      initSqlJs = stdMod.default || stdMod;
    }
    const SQL = await initSqlJs();
    const existing = fs.existsSync(filePath) ? fs.readFileSync(filePath) : null;
    const wasmDb = existing ? new SQL.Database(existing) : new SQL.Database();
    wasmDb.exec("PRAGMA foreign_keys = ON;");
    flush = () => {
      const data = wasmDb.export();
      fs.writeFileSync(filePath, Buffer.from(data));
    };
    db = {
      exec(sql) {
        wasmDb.exec(sql);
      },
      prepare(sql) {
        return {
          all(...params) {
            const stmt = wasmDb.prepare(sql);
            try {
              if (params.length) stmt.bind(params);
              const rows = [];
              while (stmt.step()) rows.push(stmt.getAsObject());
              return rows;
            } finally {
              stmt.free();
            }
          },
          get(...params) {
            const stmt = wasmDb.prepare(sql);
            try {
              if (params.length) stmt.bind(params);
              return stmt.step() ? stmt.getAsObject() : undefined;
            } finally {
              stmt.free();
            }
          },
          run(...params) {
            if (params.length) wasmDb.run(sql, params);
            else wasmDb.run(sql);
            return { changes: wasmDb.getRowsModified() };
          }
        };
      },
      close() {
        flush();
        wasmDb.close();
      }
    };
  }

  let txDepth = 0;
  let queue = Promise.resolve();
  const withLock = (fn) => {
    const next = queue.then(fn, fn);
    queue = next.catch(() => {});
    return next;
  };

  const runner = {
    dialect: "sqlite",
    async queryAll(sql, params = []) {
      return db.prepare(sql).all(...normalizeSqliteParams(params));
    },
    async queryOne(sql, params = []) {
      return db.prepare(sql).get(...normalizeSqliteParams(params)) || null;
    },
    async execute(sql, params = []) {
      const res = db.prepare(sql).run(...normalizeSqliteParams(params));
      if (txDepth === 0) flush();
      return { changes: Number(res?.changes ?? 0) };
    },
    async execRaw(sql) {
      db.exec(sql);
      if (txDepth === 0) flush();
    }
  };

  return {
    driver: persistent ? `sqlite (${mode})` : `sqlite-ephemeral (${mode})`,
    persistent,
    label: persistent ? "SQLite (Local File)" : "SQLite (/tmp Serverless)",
    path: filePath,
    dialect: "sqlite",
    auditOrderColumn: "rowid",
    queryAll: (sql, params) => withLock(() => runner.queryAll(sql, params)),
    queryOne: (sql, params) => withLock(() => runner.queryOne(sql, params)),
    execute: (sql, params) => withLock(() => runner.execute(sql, params)),
    execRaw: (sql) => withLock(() => runner.execRaw(sql)),
    transaction: (fn) =>
      withLock(async () => {
        txDepth += 1;
        db.exec("BEGIN IMMEDIATE");
        try {
          const out = await fn(runner);
          db.exec("COMMIT");
          txDepth -= 1;
          flush();
          return out;
        } catch (err) {
          txDepth = Math.max(0, txDepth - 1);
          try {
            db.exec("ROLLBACK");
          } catch {}
          throw err;
        }
      }),
    async close() {
      db.close();
    }
  };
}

async function initSchemaAndSeed(adapter) {
  if (adapter.dialect === "postgres") {
    return adapter.transaction(async (tx) => {
      await tx.queryOne("SELECT pg_advisory_xact_lock(882103)");
      await runSchemaAndSeed(tx, true);
    });
  }
  return runSchemaAndSeed(adapter, false);
}

async function addColumnIfMissing(adapter, table, column, definition) {
  try {
    await adapter.execRaw(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  } catch {
    // Column already exists (or the driver rejects a duplicate) — safe to ignore.
  }
}

async function runSchemaAndSeed(adapter, isPg) {
  const auditSeqCol = isPg ? "seq BIGSERIAL," : "";

  await adapter.execRaw(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS organizations (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS districts (
      id TEXT PRIMARY KEY,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      name TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS users (
      username TEXT PRIMARY KEY,
      role TEXT NOT NULL,
      salt_base64 TEXT NOT NULL,
      hash_base64 TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE',
      organization_id TEXT NOT NULL DEFAULT 'demo-org',
      district_id TEXT NOT NULL DEFAULT 'demo-district',
      failed_login_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until TEXT,
      phone TEXT NOT NULL DEFAULT '',
      display_name TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT '',
      verified_at TEXT
    );
    CREATE TABLE IF NOT EXISTS sessions (
      token_hash TEXT PRIMARY KEY,
      username TEXT NOT NULL REFERENCES users(username),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL,
      device_label TEXT NOT NULL DEFAULT '',
      revoked_at TEXT
    );
    CREATE INDEX IF NOT EXISTS sessions_username_idx ON sessions(username);
    CREATE TABLE IF NOT EXISTS otp_challenges (
      id TEXT PRIMARY KEY,
      phone TEXT NOT NULL,
      code_hash TEXT NOT NULL,
      purpose TEXT NOT NULL,
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      resend_after TEXT NOT NULL,
      attempts INTEGER NOT NULL DEFAULT 0,
      consumed_at TEXT
    );
    CREATE INDEX IF NOT EXISTS otp_phone_purpose_idx ON otp_challenges(phone, purpose);
    CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      organization_id TEXT NOT NULL REFERENCES organizations(id),
      district_id TEXT NOT NULL REFERENCES districts(id),
      role TEXT NOT NULL,
      created_by TEXT NOT NULL REFERENCES users(username),
      created_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      accepted_at TEXT,
      accepted_by TEXT
    );
    CREATE TABLE IF NOT EXISTS requests (
      id TEXT PRIMARY KEY,
      location TEXT NOT NULL,
      area TEXT NOT NULL,
      household_size INTEGER NOT NULL,
      need TEXT NOT NULL,
      medical INTEGER NOT NULL,
      children INTEGER NOT NULL,
      elderly INTEGER NOT NULL,
      notes TEXT,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      assigned_resource_id TEXT,
      organization_id TEXT NOT NULL DEFAULT 'demo-org',
      district_id TEXT NOT NULL DEFAULT 'demo-district',
      priority_score INTEGER NOT NULL DEFAULT 0,
      score_breakdown TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'WEB',
      email TEXT
    );
    CREATE TABLE IF NOT EXISTS resources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL,
      area TEXT NOT NULL,
      available INTEGER NOT NULL,
      assigned_request_id TEXT,
      organization_id TEXT NOT NULL DEFAULT 'demo-org',
      district_id TEXT NOT NULL DEFAULT 'demo-district'
    );
    CREATE TABLE IF NOT EXISTS donations (
      id TEXT PRIMARY KEY,
      donor_name TEXT NOT NULL,
      category TEXT NOT NULL,
      total_boxes INTEGER NOT NULL,
      remaining_boxes INTEGER NOT NULL,
      prepared_at TEXT NOT NULL,
      expires_at TEXT NOT NULL,
      organization_id TEXT NOT NULL DEFAULT 'demo-org',
      district_id TEXT NOT NULL DEFAULT 'demo-district'
    );
    CREATE TABLE IF NOT EXISTS audit_events (
      ${auditSeqCol}
      id TEXT PRIMARY KEY,
      at TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      details TEXT NOT NULL,
      organization_id TEXT NOT NULL DEFAULT 'demo-org',
      district_id TEXT NOT NULL DEFAULT 'demo-district',
      target_type TEXT,
      target_id TEXT,
      before_after TEXT,
      reason TEXT,
      request_id TEXT,
      source_ip TEXT,
      actor_organization_id TEXT,
      prev_hash TEXT,
      record_hash TEXT
    );
    CREATE TABLE IF NOT EXISTS surge_runs (
      id TEXT PRIMARY KEY,
      active INTEGER NOT NULL,
      planned INTEGER NOT NULL,
      submitted INTEGER NOT NULL,
      failed INTEGER NOT NULL,
      sla_alerts INTEGER NOT NULL,
      started_at TEXT,
      completed_at TEXT,
      message TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS service_listings (
      id TEXT PRIMARY KEY,
      provider_username TEXT NOT NULL REFERENCES users(username),
      provider_name TEXT NOT NULL,
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL,
      area TEXT NOT NULL,
      phone TEXT NOT NULL,
      pkr_min INTEGER NOT NULL,
      pkr_max INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'PENDING',
      created_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS home_service_requests (
      id TEXT PRIMARY KEY,
      listing_id TEXT NOT NULL REFERENCES service_listings(id),
      customer_username TEXT NOT NULL DEFAULT 'guest',
      customer_name TEXT NOT NULL,
      customer_phone TEXT NOT NULL,
      customer_email TEXT NOT NULL DEFAULT '',
      issue TEXT NOT NULL,
      address TEXT NOT NULL,
      preferred_time TEXT NOT NULL DEFAULT '',
      estimated_pkr_min INTEGER NOT NULL DEFAULT 0,
      estimated_pkr_max INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'REQUESTED',
      created_at TEXT NOT NULL
    );
  `);

  // Additive column migrations so databases created before a column existed keep working.
  // `ALTER TABLE ... ADD COLUMN` is idempotent-guarded by try/catch across SQLite/libSQL/Postgres.
  await addColumnIfMissing(adapter, "requests", "email", "TEXT");
  await addColumnIfMissing(adapter, "home_service_requests", "customer_email", "TEXT NOT NULL DEFAULT ''");

  const now = new Date().toISOString();
  await adapter.execute(
    "INSERT INTO organizations(id,name,created_at) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING",
    ["demo-org", "RahatRelay", now]
  );
  await adapter.execute(
    "INSERT INTO districts(id,organization_id,name) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING",
    ["demo-district", "demo-org", "RahatRelay District"]
  );
  for (const ver of [1, 2, 3, 4, 5]) {
    await adapter.execute(
      "INSERT INTO schema_migrations(version,applied_at) VALUES(?,?) ON CONFLICT(version) DO NOTHING",
      [ver, now]
    );
  }

  const resCount = await adapter.queryOne("SELECT COUNT(*) AS c FROM resources");
  if (Number(resCount?.c || 0) === 0) {
    const seedRes = [
      ["BOAT-01", "Boat 01", "BOAT", "Sector A"],
      ["BOAT-02", "Boat 02", "BOAT", "Sector B"],
      ["VAN-01", "Relief Van 01", "VEHICLE", "Sector C"],
      ["TEAM-01", "Medical Team 01", "MEDICAL_TEAM", "Sector A"]
    ];
    for (const [id, name, type, area] of seedRes) {
      await adapter.execute(
        "INSERT INTO resources(id,name,type,area,available,assigned_request_id) VALUES(?,?,?,?,1,NULL) ON CONFLICT(id) DO NOTHING",
        [id, name, type, area]
      );
    }
  }

  const donCount = await adapter.queryOne("SELECT COUNT(*) AS c FROM donations");
  if (Number(donCount?.c || 0) === 0) {
    const nowMs = Date.now();
    await adapter.execute(
      "INSERT INTO donations(id,donor_name,category,total_boxes,remaining_boxes,prepared_at,expires_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        "DON-501",
        "Al-Khair NGO",
        "Food",
        40,
        40,
        new Date(nowMs - 3600_000).toISOString(),
        new Date(nowMs + 6 * 3600_000).toISOString()
      ]
    );
    await adapter.execute(
      "INSERT INTO donations(id,donor_name,category,total_boxes,remaining_boxes,prepared_at,expires_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        "DON-502",
        "City Bakery",
        "Food",
        20,
        20,
        new Date(nowMs - 1800_000).toISOString(),
        new Date(nowMs + 75 * 60_000).toISOString()
      ]
    );
    await adapter.execute(
      "INSERT INTO donations(id,donor_name,category,total_boxes,remaining_boxes,prepared_at,expires_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        "DON-503",
        "Green Crescent Cold-Chain",
        "Infant Milk & Meds",
        15,
        15,
        new Date(nowMs - 8 * 3600_000).toISOString(),
        new Date(nowMs - 30 * 60_000).toISOString()
      ]
    );
  }

  const reqCount = await adapter.queryOne("SELECT COUNT(*) AS c FROM requests");
  if (Number(reqCount?.c || 0) === 0) {
    const createdAt = new Date(Date.now() - 1200_000).toISOString();
    const draft = {
      location: "Street 4, near Govt School",
      area: "Sector A",
      householdSize: 6,
      need: "MEDICAL",
      medical: true,
      children: true,
      elderly: false,
      notes: "Water rising",
      createdAt
    };
    const triage = scoreTriage(draft, new Date());
    await adapter.execute(
      "INSERT INTO requests(id,location,area,household_size,need,medical,children,elderly,notes,status,created_at,assigned_resource_id,priority_score,score_breakdown,source) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO NOTHING",
      [
        crypto.randomUUID(),
        draft.location,
        draft.area,
        draft.householdSize,
        draft.need,
        1,
        1,
        0,
        draft.notes,
        "PENDING",
        createdAt,
        null,
        triage.score,
        triage.breakdown.join("\n"),
        "WEB"
      ]
    );
  }

  const demoUsers = [
    ["admin", "admin123", "ADMIN", "Ayesha Khan"],
    ["coord", "coord123", "COORDINATOR", "Bilal Ahmed"],
    ["volunteer", "vol123", "VOLUNTEER", "Sara Malik"],
    ["hotel", "hotel123", "DONOR", "Crescent Hotel & Kitchen"],
    ["mart", "mart123", "DONOR", "Al-Noor Super Mart"],
    ["electrician", "electric123", "PROVIDER", "Raza Electrical"],
    ["plumber", "plumber123", "PROVIDER", "Zainab Plumbing"],
    ["sanitary", "sanitary123", "PROVIDER", "Hamza Sanitary Works"],
    ["technician", "tech123", "PROVIDER", "Faisal Appliance Care"]
  ];
  for (const [username, password, role, displayName] of demoUsers) {
    const existing = await adapter.queryOne("SELECT username FROM users WHERE username=?", [username]);
    if (!existing) {
      const salt = PasswordHasher.newSaltBase64();
      const hash = PasswordHasher.hashBase64(password, salt);
      await adapter.execute(
        "INSERT INTO users(username,role,salt_base64,hash_base64,status,organization_id,district_id,failed_login_attempts,display_name,created_at) VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(username) DO NOTHING",
        [username, role, salt, hash, "ACTIVE", "demo-org", "demo-district", 0, displayName, now]
      );
    } else if (!existing.display_name) {
      await adapter.execute("UPDATE users SET display_name=? WHERE username=?", [displayName, username]);
    }
  }

  const listingsCount = await adapter.queryOne("SELECT COUNT(*) AS c FROM service_listings");
  if (Number(listingsCount?.c || 0) === 0) {
    const demoListings = [
      ["LST-RAZA-01", "electrician", "Raza Electrical", "ELECTRICAL", "Certified home wiring, sockets & fan repair", "Same-day safe wiring, socket, breaker, fan and light repairs. Free inspection with booking.", "Sector A & B", "+923001112233", 800, 3500],
      ["LST-ZAINAB-01", "plumber", "Zainab Plumbing", "PLUMBING", "Tap, mixer, pipe leak & drain clearing", "Leaking taps, blocked drains, U-trap cleaning and pipe joint sealing with genuine parts.", "Sector A & C", "+923002223344", 700, 2800],
      ["LST-HAMZA-01", "sanitary", "Hamza Sanitary Works", "SANITARY", "Toilet flush, commode fitting & bathroom hygiene", "Running toilets, cistern parts, silicone sealing and deep bathroom sanitation.", "Sector B", "+923003334455", 600, 2500],
      ["LST-FAISAL-01", "technician", "Faisal Appliance Care", "APPLIANCE", "Geyser, fridge, AC & washing machine service", "Trained technician for heaters, fridges, AC filters and washer maintenance.", "Sector C", "+923004445566", 1200, 4500],
      ["LST-BILAL-01", "coord", "Bilal Civil & Paint", "CIVIL", "Wall crack patching, plaster & interior paint", "Damp-proof patching, putty, primer and clean interior finishing after leak repair.", "Sector A & B", "+923005556677", 2000, 6500]
    ];
    for (const [id, u, name, cat, title, desc, area, phone, min, max] of demoListings) {
      await adapter.execute(
        "INSERT INTO service_listings(id,provider_username,provider_name,category,title,description,area,phone,pkr_min,pkr_max,status,created_at) VALUES(?,?,?,?,?,?,?,?,?,?,'APPROVED',?) ON CONFLICT(id) DO NOTHING",
        [id, u, name, cat, title, desc, area, phone, min, max, now]
      );
    }
  }
}

export async function appendAudit(txOrDb, actor, action, details) {
  const id = crypto.randomUUID();
  const at = new Date().toISOString();
  const orderCol = txOrDb.auditOrderColumn || (txOrDb.dialect === "postgres" ? "seq" : "rowid");

  const runAppend = async (runner) => {
    if (runner.dialect === "postgres") {
      await runner.queryOne("SELECT pg_advisory_xact_lock(882104)");
    }
    const last = await runner.queryOne(
      `SELECT record_hash FROM audit_events ORDER BY ${orderCol} DESC LIMIT 1`
    );
    const previousHash = last?.record_hash || GENESIS_HASH;
    const recordHash = hashAuditRecord(previousHash, id, at, actor, action, details);
    await runner.execute(
      "INSERT INTO audit_events(id,at,actor,action,details,prev_hash,record_hash) VALUES(?,?,?,?,?,?,?)",
      [id, at, actor, action, details, previousHash, recordHash]
    );
    return { id, at, actor, action, details, previousHash, recordHash };
  };

  if (typeof txOrDb.transaction === "function") {
    return txOrDb.transaction(runAppend);
  }
  return runAppend(txOrDb);
}

export async function verifyAuditChain(db) {
  const orderCol = db.auditOrderColumn || (db.dialect === "postgres" ? "seq" : "rowid");
  const rows = await db.queryAll(
    `SELECT id,at,actor,action,details,prev_hash,record_hash FROM audit_events ORDER BY ${orderCol} ASC`
  );
  let previousHash = GENESIS_HASH;
  let totalRecords = 0;
  for (const row of rows) {
    totalRecords += 1;
    const expected = hashAuditRecord(
      previousHash,
      row.id,
      row.at,
      row.actor,
      row.action,
      row.details
    );
    if (previousHash !== row.prev_hash || expected !== row.record_hash) {
      return {
        valid: false,
        totalRecords,
        brokenAtId: row.id,
        message: `Audit chain verification failed at record ${row.id}.`
      };
    }
    previousHash = row.record_hash;
  }
  return {
    valid: true,
    totalRecords,
    brokenAtId: null,
    message: `Verified all ${totalRecords} audit records.`
  };
}

export async function createConfiguredDb(overrides = {}) {
  const pgUrl =
    overrides.postgresUrl ??
    (process.env.DATABASE_URL ||
      process.env.POSTGRES_URL ||
      process.env.POSTGRES_PRISMA_URL ||
      process.env.POSTGRES_URL_NON_POOLING ||
      process.env.NEON_DATABASE_URL ||
      "");
  const tursoUrl =
    overrides.tursoUrl ?? (process.env.TURSO_DATABASE_URL || process.env.LIBSQL_URL || "");
  const tursoToken =
    overrides.tursoToken ??
    (process.env.TURSO_AUTH_TOKEN || process.env.LIBSQL_AUTH_TOKEN || "");

  let adapter;
  if (pgUrl && !overrides.sqlitePath) {
    adapter = await createPostgresAdapter(pgUrl.trim());
  } else if (tursoUrl && !overrides.sqlitePath) {
    adapter = createTursoAdapter(tursoUrl.trim(), tursoToken.trim());
  } else {
    const isVercel = Boolean(process.env.VERCEL || process.env.VERCEL_ENV);
    const defaultSqlitePath = isVercel
      ? "/tmp/rahatrelay.db"
      : path.resolve("rahatrelay-vercel.db");
    const dbFile = overrides.sqlitePath || process.env.RAHATRELAY_DB_PATH || defaultSqlitePath;
    const persistent = Boolean(overrides.sqlitePath || process.env.RAHATRELAY_DB_PATH || !isVercel);
    adapter = await createSqliteAdapter(dbFile, persistent);
  }

  await initSchemaAndSeed(adapter);
  return adapter;
}

let cachedEntry = null;

export async function getDb() {
  const key = [
    process.env.DATABASE_URL || "",
    process.env.POSTGRES_URL || "",
    process.env.POSTGRES_PRISMA_URL || "",
    process.env.POSTGRES_URL_NON_POOLING || "",
    process.env.NEON_DATABASE_URL || "",
    process.env.TURSO_DATABASE_URL || "",
    process.env.LIBSQL_URL || "",
    process.env.RAHATRELAY_DB_PATH || ""
  ].join("|");

  if (cachedEntry && cachedEntry.key === key) {
    return cachedEntry.promise;
  }

  const promise = createConfiguredDb().catch((err) => {
    if (cachedEntry?.key === key) cachedEntry = null;
    throw err;
  });
  cachedEntry = { key, promise };
  return promise;
}

export async function closeCachedDb() {
  if (!cachedEntry) return;
  const entry = cachedEntry;
  cachedEntry = null;
  try {
    const db = await entry.promise;
    await db.close();
  } catch {}
}
