import assert from "node:assert/strict";
import test from "node:test";
import {
  PALETTE_QUICK_ACTIONS,
  buildPaletteItems,
  filterPaletteItems,
  fuzzyScore,
  nextIndex
} from "../src/commandPalette.js";
import { MAX_TOASTS, dismissToast, enqueueToast } from "../src/toastRail.js";

// ---------------------------------------------------------------------------
// ToastRail queue limits (max 3 visible)
// ---------------------------------------------------------------------------

test("toast queue keeps only the newest MAX_TOASTS entries", () => {
  assert.equal(MAX_TOASTS, 3);
  let queue = [];
  ["A", "B", "C", "D"].forEach((message, index) => {
    queue = enqueueToast(queue, { id: index + 1, message, tone: "neutral" });
  });
  assert.equal(queue.length, 3);
  assert.deepEqual(queue.map((toast) => toast.id), [2, 3, 4]);
});

test("toast queue replaces an identical on-screen message instead of duplicating", () => {
  let queue = enqueueToast([], { id: 1, message: "Ticket assigned", tone: "success" });
  queue = enqueueToast(queue, { id: 2, message: "Ticket assigned", tone: "success" });
  assert.equal(queue.length, 1);
  assert.equal(queue[0].id, 2);
});

test("toast queue keeps same message text when the tone differs", () => {
  let queue = enqueueToast([], { id: 1, message: "Sync", tone: "success" });
  queue = enqueueToast(queue, { id: 2, message: "Sync", tone: "error" });
  assert.deepEqual(queue.map((toast) => toast.id), [1, 2]);
});

test("dismissToast removes a single toast by id and tolerates bad input", () => {
  const queue = [{ id: 1 }, { id: 2 }, { id: 3 }];
  assert.deepEqual(dismissToast(queue, 2).map((toast) => toast.id), [1, 3]);
  assert.deepEqual(dismissToast(undefined, 1), []);
  assert.equal(enqueueToast(null, { id: 9, message: "Z", tone: "neutral" }).length, 1);
});

// ---------------------------------------------------------------------------
// CommandPalette — RBAC gating
// ---------------------------------------------------------------------------

test("palette only includes pages the user may view", () => {
  const pageGroups = [{ label: "Workspace", pages: [["home", "Home", "01"], ["logbook", "Logbook", "07"]] }];
  const canViewPage = (key) => key !== "logbook";
  const items = buildPaletteItems({ pageGroups, canViewPage, requests: [], permissions: [] });
  const pageIds = items.filter((item) => item.group === "Navigate").map((item) => item.id);
  assert.deepEqual(pageIds, ["page:home"]);
});

test("palette hides permission-gated quick actions the user lacks", () => {
  const publicItems = buildPaletteItems({ pageGroups: [], canViewPage: () => true, permissions: [] });
  const ids = publicItems.map((item) => item.id);
  assert.ok(ids.includes("action:rahat-ai"));
  assert.ok(ids.includes("action:toggle-motion"));
  assert.ok(!ids.includes("action:verify-ledger"));
  assert.ok(!ids.includes("action:crisis-surge"));

  const privileged = buildPaletteItems({ pageGroups: [], permissions: ["audit.verify", "demo.surge"] });
  const privilegedIds = privileged.map((item) => item.id);
  assert.ok(privilegedIds.includes("action:verify-ledger"));
  assert.ok(privilegedIds.includes("action:crisis-surge"));
});

test("palette builds jump targets for loaded tickets", () => {
  const items = buildPaletteItems({
    requests: [{ id: "abc12345678xyz", area: "Sector B", location: "Canal Road" }],
    permissions: []
  });
  const ticket = items.find((item) => item.id === "ticket:abc12345678xyz");
  assert.ok(ticket);
  assert.equal(ticket.target.type, "ticket");
  assert.equal(ticket.target.page, "tracker");
  assert.ok(ticket.hint.includes("Sector B"));
});

// ---------------------------------------------------------------------------
// CommandPalette — fuzzy filtering + keyboard index
// ---------------------------------------------------------------------------

test("fuzzy filter ranks matching quick actions by best field", () => {
  const items = buildPaletteItems({ pageGroups: [], permissions: ["audit.verify"] });
  const filtered = filterPaletteItems(items, "ledger");
  assert.ok(filtered.some((item) => item.id === "action:verify-ledger"));
  assert.deepEqual(filterPaletteItems(items, "zzznomatchq"), []);
});

test("fuzzyScore rewards substring hits and returns 0 for misses", () => {
  assert.ok(fuzzyScore("ledger", "Verify Ledger") > 0);
  assert.equal(fuzzyScore("ledger", "Open Copilot"), 0);
  assert.equal(fuzzyScore("", "anything"), 1);
});

test("filterPaletteItems returns the full list for an empty query", () => {
  const items = buildPaletteItems({ pageGroups: [], permissions: [] });
  assert.equal(filterPaletteItems(items, "  ").length, items.length);
});

test("nextIndex wraps around in both directions", () => {
  assert.equal(nextIndex(0, -1, 3), 2);
  assert.equal(nextIndex(2, 1, 3), 0);
  assert.equal(nextIndex(0, 1, 0), 0);
});

test("PALETTE_QUICK_ACTIONS exposes the promised set", () => {
  const actions = PALETTE_QUICK_ACTIONS.map((action) => action.action);
  assert.deepEqual(actions, ["rahat-ai", "copilot", "verify-ledger", "crisis-surge", "toggle-motion"]);
});
