import assert from "node:assert/strict";
import test from "node:test";
import { parseSmsPayload, priorityBand, scoreTriage } from "../src/domain.js";

test("triage explains medical, vulnerable-household, urgent, and household factors", () => {
  const result = scoreTriage({
    need: "MEDICAL",
    medical: true,
    children: true,
    elderly: true,
    householdSize: 8,
    notes: "Water rising"
  });

  assert.equal(result.score, 83);
  assert.deepEqual(result.scoreBreakdown, [
    "Medical (+35)",
    "Children and elderly present (+25)",
    "Urgent / trapped need (+20)",
    "Household size (8: +3)",
    "Wait 0m (+0)"
  ]);
});

test("triage caps household contribution and maps score bands", () => {
  const result = scoreTriage({ need: "FOOD", householdSize: 30 });

  assert.equal(result.score, 10);
  assert.equal(result.scoreBreakdown[0], "Household size (30: +10)");
  assert.equal(priorityBand(80).label, "Critical");
  assert.equal(priorityBand(50).label, "High");
  assert.equal(priorityBand(49).label, "Standard");
});

test("SMS payload parser converts a supported message to a request", () => {
  assert.deepEqual(parseSmsPayload("RR#GULSHAN#5#MED,KID#NEED_WATER"), {
    location: "GULSHAN",
    area: "GULSHAN",
    householdSize: 5,
    need: "RESCUE",
    medical: true,
    children: true,
    elderly: false,
    notes: "SMS bridge: NEED_WATER"
  });
});

test("SMS payload parser rejects malformed, overlong, and duplicate flags", () => {
  assert.throws(() => parseSmsPayload("RR#A#4##NEED_WATER"), /Zone must be/);
  assert.throws(() => parseSmsPayload(`RR#GULSHAN#5#MED,KID#NEED_WATER${"X".repeat(130)}`), /160 characters/);
  assert.throws(() => parseSmsPayload("RR#GULSHAN#5#MED,MED#NEED_WATER"), /no duplicates/);
  assert.throws(() => parseSmsPayload("RR#GULSHAN#31#MED#NEED_WATER"), /between 1 and 30/);
});
