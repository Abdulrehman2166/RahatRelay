import assert from "node:assert/strict";
import test from "node:test";
import { getUiText } from "../src/i18n.js";
import {
  WORKSPACE_IDS,
  buildWorkspaceNav,
  landingPageForRole,
  workspaceForRole
} from "../src/workspaces/registry.js";

const t = getUiText("en");

test("each seeded demo role resolves to its dedicated workspace", () => {
  assert.equal(workspaceForRole("ADMIN"), "governance");
  assert.equal(workspaceForRole("COORDINATOR"), "coordinator");
  assert.equal(workspaceForRole("VOLUNTEER"), "volunteer");
  assert.equal(workspaceForRole("DONOR"), "donor");
  assert.equal(workspaceForRole("PROVIDER"), "provider");
  assert.equal(workspaceForRole("RESIDENT"), "resident");
  assert.equal(workspaceForRole("GUEST"), "resident");
  assert.equal(workspaceForRole("SHELTER_MANAGER"), "coordinator");
  assert.equal(workspaceForRole("AUDITOR"), "governance");
  // Unknown / missing roles fall back to the resident workspace.
  assert.equal(workspaceForRole(undefined), "resident");
  assert.equal(workspaceForRole("mystery"), "resident");
});

test("each workspace lands on its tailored page", () => {
  assert.equal(landingPageForRole("RESIDENT"), "hub");
  assert.equal(landingPageForRole("GUEST"), "hub");
  assert.equal(landingPageForRole("DONOR"), "relief");
  assert.equal(landingPageForRole("VOLUNTEER"), "hub");
  assert.equal(landingPageForRole("COORDINATOR"), "command");
  assert.equal(landingPageForRole("PROVIDER"), "provider");
  assert.equal(landingPageForRole("ADMIN"), "logbook");
});

test("donor nav only shows food-partner pages, never staff or audit desks", () => {
  const groups = buildWorkspaceNav("donor", t);
  const keys = groups.flatMap((group) => group.pages.map(([key]) => key));
  assert.deepEqual(keys, ["hub", "relief", "tracker", "guide"]);
  assert.ok(!keys.includes("command"));
  assert.ok(!keys.includes("logbook"));
  assert.ok(!keys.includes("provider"));
  assert.equal(groups[0].label, t.workspaces.donor.title);
});

test("workspace nav labels stay bilingual and hub label is per workspace", () => {
  const donor = buildWorkspaceNav("donor", t);
  const hubEntry = donor[0].pages.find(([key]) => key === "hub");
  assert.equal(hubEntry[1], t.workspaces.donor.hubLabel);

  const urdu = getUiText("ur");
  const resident = buildWorkspaceNav("resident", urdu);
  assert.equal(resident[0].label, urdu.workspaces.resident.title);
  const urHub = resident[0].pages.find(([key]) => key === "hub");
  assert.equal(urHub[1], urdu.workspaces.resident.hubLabel);
});

test("workspace nav respects canViewPage and never grants extra access", () => {
  // Simulate a signed-in user who only holds public page access.
  const publicOnly = new Set(["hub", "home", "resident", "relief", "tracker", "homehelp", "guide", "account"]);
  const groups = buildWorkspaceNav("governance", t, (key) => publicOnly.has(key));
  const keys = groups.flatMap((group) => group.pages.map(([key]) => key));
  assert.deepEqual(keys, ["relief", "guide"]);
});

test("every workspace defines title, hub label and role badge in both languages", () => {
  for (const lang of ["en", "ur"]) {
    const dict = getUiText(lang);
    for (const id of WORKSPACE_IDS) {
      const ws = dict.workspaces[id];
      assert.ok(ws && ws.title && ws.hubLabel && ws.roleBadge, `${lang}.${id} workspace copy`);
    }
  }
});
