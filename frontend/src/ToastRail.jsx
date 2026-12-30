import { AnimatePresence, motion } from "framer-motion";

const TOAST_ICONS = { success: "✓", warning: "!", error: "!", neutral: "•" };

/**
 * Bottom-right notification rail. Springs notifications in/out, shows a slim
 * auto-dismiss progress bar, and offers an optional one-click "View" action.
 * The visible queue is capped at 3 by enqueueToast() in App.jsx.
 */
export default function ToastRail({ toasts = [], onDismiss, onAction, reduceMotion = false }) {
  return (
    <div className="toast-rail" aria-live="polite" aria-atomic="false">
      <AnimatePresence initial={false}>
        {toasts.map((toast) => (
          <motion.div
            key={toast.id}
            layout={!reduceMotion}
            className={`toast toast-${toast.tone} ${toast.shake ? "toast-shake" : ""}`.trim()}
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 64, scale: 0.94 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, x: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, x: 64, scale: 0.94 }}
            transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 460, damping: 34 }}
            role={toast.tone === "error" ? "alert" : "status"}
          >
            <span className="toast-icon" aria-hidden="true">{TOAST_ICONS[toast.tone] || "•"}</span>
            <div className="toast-copy">
              {toast.title && <strong className="toast-title">{toast.title}</strong>}
              <p>{toast.message}</p>
            </div>
            {toast.action && (
              <button type="button" className="toast-action" onClick={() => onAction?.(toast)}>
                {toast.action.label}
              </button>
            )}
            <button type="button" className="toast-close" aria-label="Dismiss notification" onClick={() => onDismiss?.(toast.id)}>×</button>
            {!reduceMotion && (
              <span
                className="toast-progress"
                style={{ animationDuration: `${toast.duration || 4200}ms` }}
                aria-hidden="true"
              />
            )}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
