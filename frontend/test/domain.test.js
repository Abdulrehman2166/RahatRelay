import assert from "node:assert/strict";
import test from "node:test";
import {
  extractGpsCoords,
  formatGpsLocation,
  inferSectorFromPlace,
  inferSectorFromPoint,
  mergeGpsNotes,
  parseSmsPayload,
  priorityBand,
  scoreTriage
} from "../src/domain.js";
import { buildRescuePassPayload, encodeQrMatrix, renderQrSvgMarkup } from "../src/qr.js";
import { matchVoiceCommand, parseVoiceTranscript } from "../src/voice.js";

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

test("location picker helpers format GPS, infer sectors, and extract coordinates", () => {
  assert.equal(inferSectorFromPoint(100, 50), "Sector A");
  assert.equal(inferSectorFromPoint(500, 50), "Sector B");
  assert.equal(inferSectorFromPoint(100, 200), "Sector C");
  assert.equal(inferSectorFromPoint(500, 200), "Sector D");

  assert.equal(inferSectorFromPlace("Street 4, Sector C, Lahore", "Sector A"), "Sector C");
  assert.equal(inferSectorFromPlace("Canal Road", "Sector B"), "Sector B");

  const formatted = formatGpsLocation(31.52037, 74.35874, 14, "Canal Road, Lahore");
  assert.ok(formatted.length <= 80);
  assert.ok(formatted.includes("Canal Road, Lahore"));

  const merged = mergeGpsNotes("Water rising", 31.52037, 74.35874, 18);
  assert.equal(merged, "Water rising [GPS: 31.52037, 74.35874 ±18m]");
  assert.deepEqual(extractGpsCoords(merged), { lat: 31.52037, lng: 74.35874 });
});

test("voice transcript parser extracts sector, people, need, flags, and notes cleanly", () => {
  const parsed = parseVoiceTranscript(
    "We have six family members trapped in Sector B near the bridge, two children and an elderly grandmother need urgent medicine"
  );
  assert.equal(parsed.area, "Sector B");
  assert.equal(parsed.householdSize, 6);
  assert.equal(parsed.need, "MEDICAL");
  assert.equal(parsed.medical, true);
  assert.equal(parsed.children, true);
  assert.equal(parsed.elderly, true);
  assert.ok(parsed.notes.includes("six family members"));

  const clamped = parseVoiceTranscript("There are 99 people needing food in Sector C");
  assert.equal(clamped.area, "Sector C");
  assert.equal(clamped.householdSize, 30);
  assert.equal(clamped.need, "FOOD");
});

test("voice command matcher recognizes navigation, flood, surge, and ledger commands", () => {
  assert.deepEqual(matchVoiceCommand("go to command").page, "command");
  assert.equal(matchVoiceCommand("open dispatch").page, "command");
  assert.equal(matchVoiceCommand("open relief").page, "relief");
  assert.equal(matchVoiceCommand("run crisis surge").type, "RUN_SURGE");
  assert.equal(matchVoiceCommand("verify ledger").type, "VERIFY_LEDGER");
  assert.equal(matchVoiceCommand("flood level high").severity, "WARNING");
  assert.equal(matchVoiceCommand("flood level normal").severity, "CALM");
  assert.equal(matchVoiceCommand("random gibberish phrase").type, "UNKNOWN");
});

test("offline QR generator formats rescue pass payload and renders valid SVG matrix", () => {
  const payload = buildRescuePassPayload({
    id: "12345678-1234-4123-8123-1234567890ab",
    area: "Sector A",
    assignedResourceId: "BOAT-01",
    householdSize: 6
  });
  assert.equal(payload, "RRPASS#12345678-1234-4123-8123-1234567890ab#Sector A#BOAT-01#6");

  const matrix = encodeQrMatrix(payload);
  assert.ok(matrix.length >= 29);
  assert.equal(matrix.length, matrix[0].length);
  // Top-left 7x7 finder outer border must be dark
  assert.equal(matrix[0][0], true);
  assert.equal(matrix[0][6], true);
  assert.equal(matrix[6][0], true);

  const svg = renderQrSvgMarkup(payload, 180);
  assert.ok(svg.startsWith("<svg "));
  assert.ok(svg.includes("<rect "));
  assert.ok(svg.endsWith("</svg>"));
});
