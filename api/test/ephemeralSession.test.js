import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";

import { createConfiguredDb } from "../_lib/db.js";
import { handleApiRequest } from "../_lib/router.js";
import { issueSignedSession, verifySignedSession } from "../_lib/security.js";

const EPHEMERAL_FILE = "/tmp/rahatrelay.db";

async function freshServerlessInstance() {
  try {
    fs.unlinkSync(EPHEMERAL_FILE);
  } catch {
    // no previous /tmp DB
  }
  return createConfiguredDb();
}

test("signed sessions survive isolated /tmp serverless instances", async (t) => {
  const prevVercel = process.env.VERCEL;
  const prevDbPath = process.env.RAHATRELAY_DB_PATH;
  process.env.VERCEL = "1";
  delete process.env.RAHATRELAY_DB_PATH;
  t.after(() => {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
    if (prevDbPath !== undefined) process.env.RAHATRELAY_DB_PATH = prevDbPath;
    try {
      fs.unlinkSync(EPHEMERAL_FILE);
    } catch {
      // ignore
    }
  });

  // Instance A signs in and posts food.
  const a = await freshServerlessInstance();
  const login = await handleApiRequest({
    db: a,
    method: "POST",
    path: "/api/login",
    body: { username: "hotel", password: "hotel123" }
  });
  assert.equal(login.status, 200);
  const token = login.body.token;
  assert.match(token, /^v1\./);
  const post = await handleApiRequest({
    db: a,
    method: "POST",
    path: "/api/donations",
    headers: { authorization: `Bearer ${token}` },
    body: { donorName: "Crescent Hotel & Kitchen", boxes: 12, expiresInMinutes: 360 }
  });
  assert.equal(post.status, 201);
  const donationId = post.body.donation.id;

  // Instance B has a brand-new /tmp DB with no session row for this token.
  const b = await freshServerlessInstance();
  const me = await handleApiRequest({
    db: b,
    method: "GET",
    path: "/api/me",
    headers: { authorization: `Bearer ${token}` }
  });
  assert.equal(me.status, 200);
  assert.equal(me.body.username, "hotel");
  assert.equal(me.body.role, "DONOR");

  const denied = await handleApiRequest({
    db: b,
    method: "POST",
    path: "/api/demo/surge",
    headers: { authorization: `Bearer ${token}` }
  });
  assert.equal(denied.status, 403);

  // Tampered tokens and expired sessions are rejected.
  const bad = await handleApiRequest({
    db: b,
    method: "GET",
    path: "/api/me",
    headers: { authorization: `Bearer ${token.slice(0, -2)}XX` }
  });
  assert.equal(bad.status, 401);

  const now = new Date();
  const expired = issueSignedSession(
    "hotel",
    new Date(now.getTime() - 7200_000).toISOString(),
    new Date(now.getTime() - 60_000).toISOString()
  );
  assert.equal(verifySignedSession(expired, now), null);
  assert.equal(donationId.startsWith("DON-"), true);
});
