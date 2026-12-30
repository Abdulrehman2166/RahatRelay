/**
 * Tests for POST /api/register (self-registration) in the Vercel serverless router.
 *
 * Covers:
 *   1. Successful RESIDENT signup → 201, token, greeting "Assalam-o-Alaikum, <fullName>!"
 *   2. Successful VOLUNTEER signup
 *   3. Duplicate username → 409 Conflict
 *   4. Blocking self-assigned ADMIN → 403
 *   5. Blocking self-assigned COORDINATOR → 403
 *   6. Invalid username format → 400
 *   7. Password too short → 400
 *   8. Missing fullName → 400
 *   9. Invalid phone format → 400
 *  10. Personalised trilingual greeting fields returned on signup
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { createConfiguredDb } from "../_lib/db.js";
import { handleApiRequest } from "../_lib/router.js";

function tempDb(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rr-reg-test-"));
  return { dir, file: path.join(dir, name) };
}

async function register(db, body) {
  return handleApiRequest({ db, method: "POST", path: "/api/register", body });
}

test("POST /api/register — full register, login, and greeting lifecycle", async () => {
  const { dir, file } = tempDb("reg-lifecycle.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });

    // ── 1. Successful RESIDENT registration ──────────────────────────────
    const res = await register(db, {
      fullName: "Fatima Noor",
      username: "fatima_noor",
      phone: "+923001234567",
      password: "Secure@Pass1",
      role: "RESIDENT"
    });
    assert.equal(res.status, 201, `Expected 201, got ${res.status}: ${JSON.stringify(res.body)}`);
    assert.ok(res.body.ok);
    assert.ok(res.body.token, "token must be present");

    // Personalized greeting "Assalam-o-Alaikum, <fullName>!"
    assert.equal(res.body.greeting, "Assalam-o-Alaikum, Fatima Noor!");
    assert.equal(res.body.urduGreeting, "السلام علیکم، Fatima Noor!");
    assert.equal(res.body.displayName, "Fatima Noor");
    assert.equal(res.body.role, "RESIDENT");
    assert.ok(Array.isArray(res.body.permissions), "permissions must be an array");

    // User map inside response
    assert.equal(res.body.user?.fullName, "Fatima Noor");
    assert.equal(res.body.user?.username, "fatima_noor");
    assert.equal(res.body.user?.role, "RESIDENT");

    // Role-aware subtitle present
    assert.ok(res.body.subtitle?.length > 0, "subtitle must be non-empty");
    assert.ok(res.body.urduSubtitle?.length > 0, "urduSubtitle must be non-empty");

    // ── 2. Can immediately sign in with new credentials ───────────────────
    const login = await handleApiRequest({
      db, method: "POST", path: "/api/login",
      body: { username: "fatima_noor", password: "Secure@Pass1" }
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.greeting, "Assalam-o-Alaikum, Fatima Noor!");
    assert.equal(login.body.username, "fatima_noor");

  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — VOLUNTEER role is permitted for self-registration", async () => {
  const { dir, file } = tempDb("reg-vol.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    const res = await register(db, {
      fullName: "Zara Volunteer",
      username: "zara_vol",
      password: "VolPass123!",
      role: "VOLUNTEER"
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.role, "VOLUNTEER");
    assert.equal(res.body.greeting, "Assalam-o-Alaikum, Zara Volunteer!");
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — duplicate username returns 409 Conflict", async () => {
  const { dir, file } = tempDb("reg-dup.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    // First registration succeeds
    const first = await register(db, {
      fullName: "Ahmed Khan", username: "ahmed_k", password: "Password1!", role: "RESIDENT"
    });
    assert.equal(first.status, 201);

    // Second with same username must return 409
    const second = await register(db, {
      fullName: "Ahmed Duplicate", username: "ahmed_k", password: "AnotherPass2!", role: "VOLUNTEER"
    });
    assert.equal(second.status, 409);
    assert.ok(!second.body.ok);
    assert.match(second.body.error, /already registered/i);
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — ADMIN self-assignment is blocked (403)", async () => {
  const { dir, file } = tempDb("reg-admin.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    const res = await register(db, {
      fullName: "Evil Admin", username: "evil_admin", password: "GoodPass1!", role: "ADMIN"
    });
    assert.equal(res.status, 403);
    assert.ok(!res.body.ok);
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — COORDINATOR self-assignment is blocked (403)", async () => {
  const { dir, file } = tempDb("reg-coord.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    const res = await register(db, {
      fullName: "Sneaky Coord", username: "sneaky_coord", password: "Password1!", role: "COORDINATOR"
    });
    assert.equal(res.status, 403);
    assert.ok(!res.body.ok);
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — invalid username format returns 400", async () => {
  const { dir, file } = tempDb("reg-baduser.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    // Too short
    const short = await register(db, { fullName: "Test User", username: "ab", password: "Password1!" });
    assert.equal(short.status, 400);
    // Contains space
    const space = await register(db, { fullName: "Test User", username: "has space", password: "Password1!" });
    assert.equal(space.status, 400);
    // Contains @
    const at = await register(db, { fullName: "Test User", username: "has@at", password: "Password1!" });
    assert.equal(at.status, 400);
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — password shorter than 8 chars returns 400", async () => {
  const { dir, file } = tempDb("reg-shortpw.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    const res = await register(db, {
      fullName: "Test User", username: "testuser99", password: "short", role: "RESIDENT"
    });
    assert.equal(res.status, 400);
    assert.ok(!res.body.ok);
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — missing or blank fullName returns 400", async () => {
  const { dir, file } = tempDb("reg-noname.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    const blank = await register(db, { fullName: "   ", username: "validuser1", password: "Password1!" });
    assert.equal(blank.status, 400);
    const missing = await register(db, { username: "validuser2", password: "Password1!" });
    assert.equal(missing.status, 400);
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — invalid phone format returns 400", async () => {
  const { dir, file } = tempDb("reg-phone.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    const res = await register(db, {
      fullName: "Phone Test", username: "phonetest1", password: "Password1!",
      phone: "not-a-phone", role: "RESIDENT"
    });
    assert.equal(res.status, 400);
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("POST /api/register — omitting role defaults to RESIDENT", async () => {
  const { dir, file } = tempDb("reg-norole.db");
  let db;
  try {
    db = await createConfiguredDb({ sqlitePath: file });
    const res = await register(db, {
      fullName: "No Role User", username: "norole_usr", password: "Password1!"
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.role, "RESIDENT");
  } finally {
    if (db) await db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
