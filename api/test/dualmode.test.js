import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { closeCachedDb, createConfiguredDb } from "../_lib/db.js";
import { handleApiRequest } from "../_lib/router.js";

async function freshDb() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rahatrelay-dualmode-"));
  const file = path.join(dir, "test.db");
  const db = await createConfiguredDb({ sqlitePath: file });
  return { db, dir };
}

async function login(db, username, password) {
  const res = await handleApiRequest({
    db, method: "POST", path: "/api/login",
    body: { username, password }
  });
  assert.equal(res.status, 200, res.body.error);
  return { Authorization: `Bearer ${res.body.token}` };
}

test("Serverless greeting calls signed-in users by name and allows updating display name", async () => {
  const { db, dir } = await freshDb();
  try {
    const headers = await login(db, "admin", "admin123");
    const me = await handleApiRequest({ db, method: "GET", path: "/api/me", headers });
    assert.equal(me.body.displayName, "Ayesha Khan");
    assert.equal(me.body.greeting, "Assalam-o-Alaikum, Ayesha Khan!");
    assert.match(me.body.subtitle, /Administrator desk/);

    const update = await handleApiRequest({
      db, method: "POST", path: "/api/profile/name", headers,
      body: { displayName: "  Sana   Mirza  " }
    });
    assert.equal(update.status, 200);
    assert.equal(update.body.greeting, "Assalam-o-Alaikum, Sana Mirza!");

    const invalid = await handleApiRequest({
      db, method: "POST", path: "/api/profile/name", headers,
      body: { displayName: "A" }
    });
    assert.equal(invalid.status, 400);
  } finally {
    await db.close();
    await closeCachedDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Serverless Home Advisor returns trilingual DIY plans, PKR estimates and blocks unsafe DIY", async () => {
  const { db, dir } = await freshDb();
  try {
    const en = await handleApiRequest({
      db, method: "POST", path: "/api/home/advise",
      body: { issue: "Leaking kitchen tap", language: "auto" }
    });
    assert.equal(en.status, 200);
    assert.equal(en.body.category, "PLUMBING");
    assert.equal(en.body.safetyLevel, "DIY_SAFE");
    assert.equal(en.body.estimate.currency, "PKR");
    assert.ok(en.body.estimate.totalMax > en.body.estimate.totalMin);
    assert.ok(en.body.steps.length >= 3);
    assert.ok(en.body.parts.length >= 2);
    assert.ok(en.body.listings.length >= 1);

    const ur = await handleApiRequest({
      db, method: "POST", path: "/api/home/advise",
      body: { issue: "نل سے پانی ٹپکتا ہے", language: "auto" }
    });
    assert.equal(ur.body.language, "ur");
    assert.match(ur.body.title, /[\u0600-\u06FF]/);

    const roman = await handleApiRequest({
      db, method: "POST", path: "/api/home/advise",
      body: { issue: "Nap se pani tipta hai", language: "auto" }
    });
    assert.equal(roman.body.language, "roman_urdu");

    const danger = await handleApiRequest({
      db, method: "POST", path: "/api/home/advise",
      body: { issue: "Sparking exposed wire in the main panel" }
    });
    assert.equal(danger.body.safetyLevel, "CALL_PROFESSIONAL");
    assert.equal(danger.body.diyAllowed, false);
    assert.equal(danger.body.parts.length, 0);
  } finally {
    await db.close();
    await closeCachedDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Serverless provider listing approval is RBAC-gated and bookings are atomic", async () => {
  const { db, dir } = await freshDb();
  try {
    const providerHeaders = await login(db, "plumber", "plumber123");
    const adminHeaders = await login(db, "admin", "admin123");

    const draft = {
      category: "PLUMBING", title: "Fast Drain Care", description: "Drain and tap repairs in Sector D",
      area: "Sector D", phone: "+923009998877", pkrMin: 500, pkrMax: 2000
    };
    const guestCreate = await handleApiRequest({ db, method: "POST", path: "/api/listings", body: draft });
    assert.equal(guestCreate.status, 401);

    const created = await handleApiRequest({ db, method: "POST", path: "/api/listings", headers: providerHeaders, body: draft });
    assert.equal(created.status, 201);
    assert.equal(created.body.listing.status, "PENDING");

    const selfApprove = await handleApiRequest({
      db, method: "POST", path: `/api/listings/${created.body.listing.id}/approve`, headers: providerHeaders
    });
    assert.equal(selfApprove.status, 403);

    const approved = await handleApiRequest({
      db, method: "POST", path: `/api/listings/${created.body.listing.id}/approve`, headers: adminHeaders
    });
    assert.equal(approved.status, 200);
    assert.equal(approved.body.listing.status, "APPROVED");

    const booking = {
      id: crypto.randomUUID(), listingId: created.body.listing.id,
      issue: "Kitchen sink pipe leaking", customerName: "Amina", customerPhone: "+923001234567",
      address: "House 4, Street 2, Sector D", preferredTime: "Tomorrow 10am"
    };
    const first = await handleApiRequest({ db, method: "POST", path: "/api/home/requests", body: booking });
    assert.equal(first.status, 201);
    const replay = await handleApiRequest({ db, method: "POST", path: "/api/home/requests", body: booking });
    assert.equal(replay.status, 200);
    assert.equal(replay.body.request.id, first.body.request.id);

    const second = await handleApiRequest({
      db, method: "POST", path: "/api/home/requests",
      body: { ...booking, id: crypto.randomUUID() }
    });
    assert.equal(second.status, 409);

    const accept = await handleApiRequest({
      db, method: "POST", path: `/api/home/requests/${booking.id}/accept`, headers: providerHeaders
    });
    assert.equal(accept.status, 200);
    assert.equal(accept.body.request.status, "ACCEPTED");

    const complete = await handleApiRequest({
      db, method: "POST", path: `/api/home/requests/${booking.id}/complete`, headers: providerHeaders
    });
    assert.equal(complete.status, 200);
    assert.equal(complete.body.request.status, "COMPLETED");
  } finally {
    await db.close();
    await closeCachedDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Serverless Rahat AI extracts trilingual intake slots and grounds copilot answers", async () => {
  const { db, dir } = await freshDb();
  try {
    const one = await handleApiRequest({
      db, method: "POST", path: "/api/ai/chat",
      body: { mode: "resident_intake", language: "auto", message: "Sector A, near the school, 4 people need food" }
    });
    assert.equal(one.status, 200);
    assert.equal(one.body.extractedSlots.sector, "Sector A");
    assert.equal(one.body.extractedSlots.householdSize, 4);
    assert.equal(one.body.extractedSlots.needType, "FOOD");
    assert.equal(one.body.readyToSubmit, true);

    const urdu = await handleApiRequest({
      db, method: "POST", path: "/api/ai/chat",
      body: { mode: "resident_intake", language: "auto", message: "سیکٹر B میں ۵ لوگوں کو پانی چاہیے" }
    });
    assert.equal(urdu.body.language, "ur");
    assert.equal(urdu.body.extractedSlots.sector, "Sector B");
    assert.equal(urdu.body.extractedSlots.householdSize, 5);
    assert.equal(urdu.body.extractedSlots.needType, "WATER");

    const guestCopilot = await handleApiRequest({
      db, method: "POST", path: "/api/ai/chat",
      body: { mode: "coordinator_copilot", message: "How many boats are available?" }
    });
    assert.equal(guestCopilot.status, 401);

    const coordHeaders = await login(db, "coord", "coord123");
    const copilot = await handleApiRequest({
      db, method: "POST", path: "/api/ai/chat", headers: coordHeaders,
      body: { mode: "coordinator_copilot", message: "How many boats are available?" }
    });
    assert.equal(copilot.status, 200);
    assert.match(copilot.body.reply, /boats available/);
    assert.equal(copilot.body.dataReferences.length, 3);
  } finally {
    await db.close();
    await closeCachedDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Serverless Rahat AI returns safety-first solution plan and live suggested services", async () => {
  const { db, dir } = await freshDb();
  try {
    const safe = await handleApiRequest({
      db, method: "POST", path: "/api/ai/chat",
      body: { mode: "resident_intake", language: "auto", message: "Kitchen tap is leaking" }
    });
    assert.equal(safe.status, 200);
    assert.equal(safe.body.safetyLevel, "DIY_SAFE");
    assert.equal(safe.body.solutionPlan.category, "PLUMBING");
    assert.ok(safe.body.solutionPlan.whatToDoNow);
    assert.ok(safe.body.solutionPlan.howToSolve.length > 0);
    assert.ok(safe.body.solutionPlan.toolsAndParts.length > 0);
    assert.ok(safe.body.solutionPlan.estimatedPkrRange);
    assert.ok(safe.body.suggestedServices.some((s) => s.category === "PLUMBING" && s.status === "APPROVED"));

    const danger = await handleApiRequest({
      db, method: "POST", path: "/api/ai/chat",
      body: { mode: "resident_intake", language: "auto", message: "Gas leak smell in the kitchen" }
    });
    assert.equal(danger.body.safetyLevel, "CALL_PROFESSIONAL");
    assert.equal(danger.body.solutionPlan.diyAllowed, false);
  } finally {
    await db.close();
    await closeCachedDb();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
