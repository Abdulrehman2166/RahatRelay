// Pure helpers for the ToastRail notification queue.
// Kept dependency-free so they can be unit-tested with node:test and reused by the JSX component.

export const MAX_TOASTS = 3;
export const TOAST_DEFAULT_DURATION = 4200;

/**
 * Add a toast to the queue while keeping the newest MAX_TOASTS entries.
 * Identical messages that are still on screen are replaced instead of duplicated,
 * so a burst of SSE updates cannot flood the rail.
 */
export function enqueueToast(current, toast, max = MAX_TOASTS) {
  const list = Array.isArray(current) ? current : [];
  const withoutDupe = list.filter(
    (item) => !(item.message === toast.message && item.tone === toast.tone)
  );
  const next = [...withoutDupe, toast];
  return next.length > max ? next.slice(next.length - max) : next;
}

/** Remove a single toast by id. */
export function dismissToast(current, id) {
  return (Array.isArray(current) ? current : []).filter((item) => item.id !== id);
}
