import { motion } from "framer-motion";
import { Badge } from "../components.jsx";
import { WORKSPACE_ACTIONS, getWorkspace } from "./registry.js";

/**
 * Personalized workspace header shown at the top of every signed-in page:
 * "Assalam-o-Alaikum, <Name>!" with a role badge, the workspace name and a
 * row of role-specific quick-action pills tinted with the workspace accent.
 */
export default function WorkspaceHeader({ workspaceId, auth, lang, t, reduceMotion, onAction }) {
  if (!auth?.token || !auth?.username) return null;
  const ws = getWorkspace(workspaceId);
  const wsText = t.workspaces?.[ws.id] || {};
  const actions = WORKSPACE_ACTIONS[ws.id] || [];
  const name = auth.displayName || auth.username;
  const greeting = (t.workspaces?.headerGreeting || "Assalam-o-Alaikum, {name}!").replace("{name}", name);
  const dir = lang === "ur" ? "rtl" : "ltr";

  return (
    <motion.section
      className={`workspace-header accent-${ws.accent}`}
      aria-label={wsText.title}
      initial={reduceMotion ? false : { opacity: 0, y: -8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: reduceMotion ? 0 : 0.25, ease: [0.22, 1, 0.36, 1] }}
    >
      <div className="workspace-header-main">
        <span className="workspace-emblem" aria-hidden="true">✦</span>
        <div>
          <p className="workspace-eyebrow">{t.workspaces?.hubEyebrow}</p>
          <h2 className="workspace-greeting" dir={dir}>{greeting}</h2>
          <div className="workspace-meta">
            <Badge tone="navy">{wsText.roleBadge || auth.role}</Badge>
            <strong className="workspace-title">{wsText.title}</strong>
          </div>
          <p className="workspace-subtitle" dir={dir}>{wsText.subtitle}</p>
        </div>
      </div>
      <div className="workspace-actions">
        {actions.map((action) => (
          <button
            key={action.key}
            type="button"
            className="workspace-action-pill"
            onClick={() => onAction(action)}
            title={wsText.actions?.[action.key] || action.key}
          >
            <span aria-hidden="true">{action.icon}</span>
            {wsText.actions?.[action.key] || action.key}
          </button>
        ))}
      </div>
    </motion.section>
  );
}
