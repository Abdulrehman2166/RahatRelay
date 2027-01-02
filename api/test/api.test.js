import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { Readable } from "node:stream";
import test from "node:test";

import { closeCachedDb, createConfiguredDb } from "../_lib/db.js";
import { handleApiRequest } from "../_lib/router.js";
import handler from "../index.js";

function tempDbPath(name) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rahatrelay-api-test-"));
  return { dir, file: path.join(dir, name) };
}

function mockRes() {
  const headers = {};
  let resolveDone;
  const done = new Promise((r) => {
    resolveDone = r;
  });
  return {
    statusCode: 200,
    headers,
    bodyText: "",
    setHeader(k, v) {
      headers[k.toLowerCase()] = v;
    },
    end(chunk) {
      if (chunk) this.bodyText += String(chunk);
      resolveDone();
    },
    done
  };
}

for (const engine of ["node", "sqljs"]) {
  test(`Vercel DB + API lifecycle works with ${engine} engine and persists across reopens`, async () => {
    const { dir, file } = tempDbPath(`test-${engine}.db`);
    const prevEngine = process.env.RAHATRELAY_SQLITE_ENGINE;
    if (engine === "sqljs") process.env.RAHATRELAY_SQLITE_ENGINE = "sqljs";
    else delete process.env.RAHATRELAY_SQLITE_ENGINE;

    let db = await createConfiguredDb({ sqlitePath: file });
    try {
      const health = await handleApiRequest({ db, method: "GET", path: "/api/health" });
      assert.equal(health.status, 200);
      assert.equal(health.body.ok, true);
      assert.equal(health.body.database.persistent, true);

      // Submit request & check duplicate 409
      const reqId = crypto.randomUUID();
      const createRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/requests",
        body: {
          id: reqId,
          location: "Bridge Street 9",
          area: "Sector A",
          householdSize: 5,
          need: "MEDICAL",
          medical: true,
          children: true,
          elderly: false,
          notes: "Water rising",
          email: "resident@example.com"
        }
      });
      assert.equal(createRes.status, 201);
      assert.equal(createRes.body.request.priorityScore, 82);

      const dupRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/requests",
        body: { id: reqId, location: "Bridge Street 9", area: "Sector A", householdSize: 5, need: "MEDICAL", email: "resident@example.com" }
      });
      assert.equal(dupRes.status, 409);

      // SMS bridge
      const smsRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/sms-bridge",
        body: { id: crypto.randomUUID(), message: "RR#SECTOR A#4#MED,KID#NEED_WATER" }
      });
      assert.equal(smsRes.status, 201);
      assert.equal(smsRes.body.request.source, "SMS_BRIDGE");

      // Guest cannot assign
      const guestAssign = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/assign",
        body: { requestId: reqId, resourceId: "TEAM-01" }
      });
      assert.equal(guestAssign.status, 401);

      // Login as coord
      const loginRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/login",
        body: { username: "coord", password: "coord123" }
      });
      assert.equal(loginRes.status, 200);
      const token = loginRes.body.token;
      assert.ok(token);

      // Reopen DB from disk to prove persistence across cold starts
      await db.close();
      db = await createConfiguredDb({ sqlitePath: file });

      const meRes = await handleApiRequest({
        db,
        method: "GET",
        path: "/api/me",
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(meRes.status, 200);
      assert.equal(meRes.body.username, "coord");

      // Recommend + assign + conflict + complete
      const recRes = await handleApiRequest({
        db,
        method: "GET",
        path: `/api/requests/${reqId}/recommend-resource`,
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(recRes.status, 200);
      assert.equal(recRes.body.recommendation.id, "TEAM-01");

      const assignRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/assign",
        headers: { authorization: `Bearer ${token}` },
        body: { requestId: reqId, resourceId: "TEAM-01" }
      });
      assert.equal(assignRes.status, 200);

      const doubleAssign = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/assign",
        headers: { authorization: `Bearer ${token}` },
        body: { requestId: smsRes.body.request.id, resourceId: "TEAM-01" }
      });
      assert.equal(doubleAssign.status, 409);

      const completeRes = await handleApiRequest({
        db,
        method: "POST",
        path: `/api/requests/${reqId}/complete`,
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(completeRes.status, 200);
      assert.equal(completeRes.body.request.status, "COMPLETED");

      // Atomic food claim & expiry sorting + expired rejection
      const donationsList = await handleApiRequest({ db, method: "GET", path: "/api/donations" });
      assert.equal(donationsList.status, 200);
      assert.equal(donationsList.body.items[0].id, "DON-502");
      assert.equal(donationsList.body.items[0].expiryStatus, "EXPIRING_SOON");
      assert.equal(donationsList.body.items.at(-1).id, "DON-503");
      assert.equal(donationsList.body.items.at(-1).expiryStatus, "EXPIRED");

      const claimExpired = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/claim-food",
        headers: { authorization: `Bearer ${token}` },
        body: { donationId: "DON-503", boxes: 5 }
      });
      assert.equal(claimExpired.status, 409);
      assert.match(claimExpired.body.error, /expired/i);

      // Shortest route endpoint respects flood blocking
      const dryRoute = await handleApiRequest({
        db,
        method: "GET",
        path: "/api/routes/shortest",
        search: "?from=Sector+A&to=Sector+D&floodLevel=0"
      });
      assert.equal(dryRoute.status, 200);
      assert.deepEqual(dryRoute.body.path, ["Sector A", "Sector B", "Sector D"]);

      const detourRoute = await handleApiRequest({
        db,
        method: "GET",
        path: "/api/routes/shortest",
        search: "?from=Sector+A&to=Sector+D&floodLevel=1"
      });
      assert.equal(detourRoute.status, 200);
      assert.deepEqual(detourRoute.body.path, ["Sector A", "Sector C", "Sector D"]);

      const blockedRoute = await handleApiRequest({
        db,
        method: "GET",
        path: "/api/routes/shortest",
        search: "?from=Sector+A&to=Sector+D&floodLevel=3"
      });
      assert.equal(blockedRoute.status, 200);
      assert.equal(blockedRoute.body.routeAvailable, false);

      // Atomic food claim
      const claimOk = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/claim-food",
        headers: { authorization: `Bearer ${token}` },
        body: { donationId: "DON-502", boxes: 15 }
      });
      assert.equal(claimOk.status, 200);

      const claimOver = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/claim-food",
        headers: { authorization: `Bearer ${token}` },
        body: { donationId: "DON-502", boxes: 10 }
      });
      assert.equal(claimOver.status, 409);

      // Crisis surge
      const surgeRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/demo/surge",
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(surgeRes.status, 202);
      assert.equal(surgeRes.body.submitted, 10);

      // Verify SHA-256 audit hash chain
      const verifyRes = await handleApiRequest({
        db,
        method: "GET",
        path: "/api/audit/verify",
        headers: { authorization: `Bearer ${token}` }
      });
      assert.equal(verifyRes.status, 200);
      assert.equal(verifyRes.body.valid, true);
      assert.ok(verifyRes.body.totalRecords > 5);

      // Admin invite + OTP + accept + status transition
      const adminLogin = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/login",
        body: { username: "admin", password: "admin123" }
      });
      const adminToken = adminLogin.body.token;

      const otpRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/auth/otp/request",
        body: { phone: "+923001234567", purpose: "INVITATION" }
      });
      assert.equal(otpRes.status, 201);

      const inviteRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/invites",
        headers: { authorization: `Bearer ${adminToken}` },
        body: { role: "COORDINATOR", expiryMinutes: 60 }
      });
      assert.equal(inviteRes.status, 201);

      const acceptRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/invites/accept",
        body: {
          token: inviteRes.body.token,
          phone: "+923001234567",
          challengeId: otpRes.body.challengeId,
          code: otpRes.body.demoCode,
          username: "field-coord",
          password: "strong-demo-password"
        }
      });
      assert.equal(acceptRes.status, 201);

      const suspendRes = await handleApiRequest({
        db,
        method: "POST",
        path: "/api/admin/users/status",
        headers: { authorization: `Bearer ${adminToken}` },
        body: { username: "field-coord", status: "SUSPENDED", reason: "Shift ended" }
      });
      assert.equal(suspendRes.status, 200);
      assert.equal(suspendRes.body.status, "SUSPENDED");
    } finally {
      await db.close();
      if (prevEngine === undefined) delete process.env.RAHATRELAY_SQLITE_ENGINE;
      else process.env.RAHATRELAY_SQLITE_ENGINE = prevEngine;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
}

test("Vercel handler routes rewritten /api/index?__path=... requests cleanly", async () => {
  const { dir, file } = tempDbPath("vercel-handler.db");
  const prevDbPath = process.env.RAHATRELAY_DB_PATH;
  const prevPg = process.env.DATABASE_URL;
  process.env.RAHATRELAY_DB_PATH = file;
  delete process.env.DATABASE_URL;

  try {
    const req = Readable.from([]);
    req.method = "GET";
    req.url = "/api/index?__path=health";
    req.headers = {};
    const res = mockRes();
    await handler(req, res);
    await res.done;

    assert.equal(res.statusCode, 200);
    const json = JSON.parse(res.bodyText);
    assert.equal(json.ok, true);
    assert.equal(json.mode, "serverless");
    assert.equal(json.database.persistent, true);

    const postReq = Readable.from([
      JSON.stringify({
        location: "Canal Bank",
        area: "Sector B",
        householdSize: 3,
        need: "RESCUE",
        email: "canal@example.com"
      })
    ]);
    postReq.method = "POST";
    postReq.url = "/api/index?__path=requests";
    postReq.headers = { "content-type": "application/json" };
    const postRes = mockRes();
    await handler(postReq, postRes);
    await postRes.done;

    assert.equal(postRes.statusCode, 201);
    const created = JSON.parse(postRes.bodyText);
    assert.equal(created.ok, true);
    assert.equal(created.request.location, "Canal Bank");
  } finally {
    await closeCachedDb();
    if (prevDbPath === undefined) delete process.env.RAHATRELAY_DB_PATH;
    else process.env.RAHATRELAY_DB_PATH = prevDbPath;
    if (prevPg === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = prevPg;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
