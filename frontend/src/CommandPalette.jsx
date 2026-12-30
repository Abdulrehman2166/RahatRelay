import { AnimatePresence, motion } from "framer-motion";
import { useEffect, useMemo, useRef, useState } from "react";
import { filterPaletteItems, nextIndex } from "./commandPalette.js";

/**
 * Ctrl+K / Cmd+K command palette. Fuzzy-searches permitted pages (RBAC-filtered
 * upstream), loaded tickets, and quick actions. Full keyboard support:
 * ArrowUp / ArrowDown to move, Enter to run, Escape to close.
 */
export default function CommandPalette({ open, items = [], onClose, onSelect, reduceMotion = false }) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef(null);

  const results = useMemo(() => filterPaletteItems(items, query).slice(0, 30), [items, query]);

  useEffect(() => {
    if (!open) return undefined;
    setQuery("");
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  const grouped = useMemo(() => {
    const map = new Map();
    results.forEach((item, index) => {
      if (!map.has(item.group)) map.set(item.group, []);
      map.get(item.group).push({ item, index });
    });
    return [...map.entries()];
  }, [results]);

  function handleKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActive((index) => nextIndex(index, 1, results.length));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => nextIndex(index, -1, results.length));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const item = results[active];
      if (item) onSelect?.(item);
    } else if (event.key === "Escape") {
      event.preventDefault();
      onClose?.();
    }
  }

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          className="palette-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: reduceMotion ? 0 : 0.16 }}
          onMouseDown={(event) => { if (event.target === event.currentTarget) onClose?.(); }}
        >
          <motion.div
            className="palette-panel"
            role="dialog"
            aria-modal="true"
            aria-label="Command palette"
            initial={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -10, scale: 0.98 }}
            animate={reduceMotion ? { opacity: 1 } : { opacity: 1, y: 0, scale: 1 }}
            exit={reduceMotion ? { opacity: 0 } : { opacity: 0, y: -8, scale: 0.98 }}
            transition={reduceMotion ? { duration: 0 } : { type: "spring", stiffness: 430, damping: 34 }}
          >
            <div className="palette-search">
              <span className="palette-search-icon" aria-hidden="true">⌘</span>
              <input
                ref={inputRef}
                type="text"
                value={query}
                placeholder="Search pages, tickets, actions…"
                onChange={(event) => setQuery(event.target.value)}
                onKeyDown={handleKeyDown}
                aria-label="Search commands"
                autoComplete="off"
                spellCheck={false}
              />
              <button type="button" className="palette-esc" onClick={() => onClose?.()}>Esc</button>
            </div>
            <div className="palette-results" role="listbox" aria-label="Commands">
              {results.length === 0 && (
                <p className="palette-empty">No matches. Try a page name, ticket ID, or “ledger”.</p>
              )}
              {grouped.map(([group, entries]) => (
                <div className="palette-group" key={group}>
                  <p className="palette-group-label">{group}</p>
                  {entries.map(({ item, index }) => (
                    <button
                      type="button"
                      key={item.id}
                      role="option"
                      aria-selected={index === active}
                      className={`palette-item ${index === active ? "active" : ""}`}
                      onMouseEnter={() => setActive(index)}
                      onClick={() => onSelect?.(item)}
                    >
                      {item.badge && <span className="palette-badge">{item.badge}</span>}
                      <span className="palette-item-label">{item.label}</span>
                      {item.hint && <span className="palette-item-hint">{item.hint}</span>}
                    </button>
                  ))}
                </div>
              ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
