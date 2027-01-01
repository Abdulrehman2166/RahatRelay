// Pure helpers for the Ctrl+K Command Palette.
// All RBAC gating and fuzzy matching happens here so it can be unit-tested
// without a DOM, and the React component stays a thin renderer.

function shortTicket(id) {
  if (!id) return "—";
  return id.length > 12 ? `${id.slice(0, 8)}…` : id;
}

// Quick actions exposed in the palette. `permission` (when set) mirrors the
// server-side RolePermissions policy so hidden RBAC actions are never offered.
export const PALETTE_QUICK_ACTIONS = [
  { id: "rahat-ai", label: "Open Rahat AI", keywords: "assistant voice intake companion help", action: "rahat-ai" },
  { id: "copilot", label: "Open Copilot", keywords: "coordinator desk grounded answers", action: "copilot", permission: "requests.assign" },
  { id: "verify-ledger", label: "Verify Ledger", keywords: "audit sha-256 integrity chain tamper", action: "verify-ledger", permission: "audit.verify" },
  { id: "crisis-surge", label: "Run Crisis Surge", keywords: "training load test drill simulator", action: "crisis-surge", permission: "demo.surge" }
];

/**
 * Build the full palette item list.
 * - Pages: only those the current user may view (RBAC gate via canViewPage).
 * - Tickets: loaded request ids / sectors / landmarks for instant jump.
 * - Actions: quick actions filtered by the user's permissions.
 */
export function buildPaletteItems({
  pageGroups = [],
  canViewPage = () => true,
  requests = [],
  permissions = [],
  quickActions = PALETTE_QUICK_ACTIONS,
  labels = {}
} = {}) {
  const items = [];
  const navigateGroup = labels.navigate || "Navigate";
  const ticketsGroup = labels.tickets || "Tickets";
  const actionsGroup = labels.actionsGroup || "Actions";

  pageGroups.forEach((group) => {
    (group.pages || []).forEach(([key, label, number]) => {
      if (!canViewPage(key)) return;
      items.push({
        id: `page:${key}`,
        group: navigateGroup,
        label,
        hint: group.label,
        badge: number,
        keywords: `${key} ${label} ${group.label}`.toLowerCase(),
        target: { type: "page", page: key }
      });
    });
  });

  requests.forEach((request) => {
    const id = request.id || "";
    if (!id) return;
    items.push({
      id: `ticket:${id}`,
      group: ticketsGroup,
      label: shortTicket(id),
      hint: `${request.area || "—"} · ${request.location || ""}`.trim(),
      keywords: `${id} ${request.area || ""} ${request.location || ""} ticket request`.toLowerCase(),
      target: { type: "ticket", id, page: "tracker" }
    });
  });

  quickActions.forEach((quickAction) => {
    if (quickAction.permission && !permissions.includes(quickAction.permission)) return;
    const label = labels[quickAction.action] || quickAction.label;
    items.push({
      id: `action:${quickAction.id}`,
      group: actionsGroup,
      label,
      hint: labels.hint || "Quick action",
      keywords: `${quickAction.keywords || ""} ${quickAction.label} ${label}`.toLowerCase(),
      target: { type: "action", action: quickAction.action }
    });
  });

  return items;
}

/** Score a fuzzy query against a haystack. 0 means "no match". */
export function fuzzyScore(query, text) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return 1;
  const hay = String(text || "").toLowerCase();
  if (!hay) return 0;
  const idx = hay.indexOf(q);
  if (idx !== -1) return 200 - Math.min(120, idx);
  // Fallback: ordered subsequence match.
  let qi = 0;
  let streak = 0;
  let score = 0;
  for (let i = 0; i < hay.length && qi < q.length; i += 1) {
    if (hay[i] === q[qi]) {
      qi += 1;
      streak += 1;
      score += 1 + streak;
    } else {
      streak = 0;
    }
  }
  return qi === q.length ? score : 0;
}

/** Filter + rank palette items for a query. Empty query returns the list as-is. */
export function filterPaletteItems(items, query) {
  const q = String(query || "").trim();
  if (!q) return items;
  return items
    .map((item) => ({
      item,
      score: Math.max(
        fuzzyScore(q, item.label),
        item.keywords ? fuzzyScore(q, item.keywords) : 0,
        item.hint ? fuzzyScore(q, item.hint) : 0
      )
    }))
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}

/** Wrap-around index stepping for ArrowUp / ArrowDown navigation. */
export function nextIndex(current, delta, length) {
  if (!length) return 0;
  return ((current + delta) % length + length) % length;
}
