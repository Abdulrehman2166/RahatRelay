/**
 * Role → Workspace registry.
 *
 * RahatRelay gives every user type a dedicated, tailored workspace instead of
 * one generic shell. This module is intentionally pure (no React, no DOM) so it
 * can be unit-tested and reused by the App shell, the sidebar and the command
 * palette.
 *
 * IMPORTANT: this layer only chooses WHICH pages a role sees by default and
 * which page they land on. It never grants access — the real RBAC gate stays in
 * PAGE_ACCESS / canViewPage (mirroring RolePermissions.java + security.js). Any
 * page in a workspace that the signed-in user cannot view is filtered out.
 */

export const WORKSPACE_IDS = [
  "resident",
  "donor",
  "volunteer",
  "coordinator",
  "provider",
  "governance"
];

const WORKSPACE_DEFS = {
  resident: {
    id: "resident",
    roles: ["RESIDENT", "GUEST"],
    landing: "hub",
    accent: "coral",
    pages: ["hub", "resident", "relief", "tracker", "homehelp", "guide", "home"]
  },
  donor: {
    id: "donor",
    roles: ["DONOR"],
    landing: "relief",
    accent: "amber",
    pages: ["hub", "relief", "tracker", "guide"]
  },
  volunteer: {
    id: "volunteer",
    roles: ["VOLUNTEER"],
    landing: "hub",
    accent: "emerald",
    pages: ["hub", "relief", "tracker", "guide"]
  },
  coordinator: {
    id: "coordinator",
    roles: ["COORDINATOR", "SHELTER_MANAGER"],
    landing: "command",
    accent: "navy",
    pages: ["command", "provider", "relief", "logbook", "guide"]
  },
  provider: {
    id: "provider",
    roles: ["PROVIDER"],
    landing: "provider",
    accent: "teal",
    pages: ["provider", "guide"]
  },
  governance: {
    id: "governance",
    roles: ["ADMIN", "SUPER_ADMIN", "AGENCY_ADMIN", "AUDITOR"],
    landing: "logbook",
    accent: "gold",
    pages: ["command", "logbook", "provider", "relief", "guide"]
  }
};

/**
 * Quick actions shown in the personalized workspace header.
 * `kind` is resolved by the header: "page" → navigate, "drawer" → open an AI
 * drawer, "action" → run a protected command (ledger verify / crisis surge).
 * Labels come from the i18n dictionary (t.workspaces[id].actions[key]).
 */
export const WORKSPACE_ACTIONS = {
  resident: [
    { key: "help", icon: "🛟", kind: "page", target: "resident" },
    { key: "ai", icon: "✦", kind: "drawer", target: "ai" },
    { key: "repairs", icon: "🔧", kind: "page", target: "homehelp" },
    { key: "track", icon: "📍", kind: "page", target: "tracker" }
  ],
  donor: [
    { key: "post", icon: "🍱", kind: "page", target: "relief" },
    { key: "send", icon: "🚚", kind: "page", target: "relief" },
    { key: "board", icon: "📋", kind: "page", target: "relief" },
    { key: "ai", icon: "✦", kind: "drawer", target: "ai" }
  ],
  volunteer: [
    { key: "available", icon: "🟢", kind: "page", target: "hub" },
    { key: "active", icon: "🚚", kind: "page", target: "hub" },
    { key: "food", icon: "🍚", kind: "page", target: "relief" },
    { key: "ai", icon: "✦", kind: "drawer", target: "ai" }
  ],
  coordinator: [
    { key: "command", icon: "🗺", kind: "page", target: "command" },
    { key: "copilot", icon: "▤", kind: "drawer", target: "copilot" },
    { key: "surge", icon: "⚡", kind: "action", target: "surge" },
    { key: "ai", icon: "✦", kind: "drawer", target: "ai" }
  ],
  provider: [
    { key: "bookings", icon: "📥", kind: "page", target: "provider" },
    { key: "listings", icon: "📋", kind: "page", target: "provider" },
    { key: "publish", icon: "➕", kind: "page", target: "provider" },
    { key: "ai", icon: "✦", kind: "drawer", target: "ai" }
  ],
  governance: [
    { key: "verify", icon: "🛡", kind: "action", target: "verify" },
    { key: "logbook", icon: "📒", kind: "page", target: "logbook" },
    { key: "approvals", icon: "✅", kind: "page", target: "provider" },
    { key: "ai", icon: "✦", kind: "drawer", target: "ai" }
  ]
};

/** Resolve a server role (or "GUEST" when signed out) to a workspace id. */
export function workspaceForRole(role) {
  const value = String(role || "GUEST").toUpperCase();
  const match = WORKSPACE_IDS.find((id) => WORKSPACE_DEFS[id].roles.includes(value));
  return match || "resident";
}

/** Get the full workspace definition (falls back to the resident workspace). */
export function getWorkspace(id) {
  return WORKSPACE_DEFS[id] || WORKSPACE_DEFS.resident;
}

/** The page a role lands on immediately after login (or as a guest). */
export function landingPageForRole(role) {
  return getWorkspace(workspaceForRole(role)).landing;
}

/** The ordered page keys for a workspace, restricted to pages the user may view. */
export function workspacePages(id, canViewPage) {
  const pages = getWorkspace(id).pages;
  return typeof canViewPage === "function" ? pages.filter((key) => canViewPage(key)) : pages;
}

/**
 * Build the sidebar navigation for the active workspace. Only the pages that
 * belong to this workspace are rendered — a Food Partner never sees the
 * dispatch/audit desks, a Resident never sees staff links — while the shared
 * `activeNavPill` layoutId transition still animates between the pills.
 */
export function buildWorkspaceNav(workspaceId, t, canViewPage) {
  const ws = getWorkspace(workspaceId);
  const wsText = t.workspaces?.[ws.id] || {};
  const pages = workspacePages(ws.id, canViewPage).map((key) => {
    if (key === "hub") return [key, wsText.hubLabel || wsText.title || t.nav.pages.home];
    return [key, t.nav.pages[key] || key];
  });
  return [{ label: wsText.title || t.nav.groups.citizen, pages }];
}
