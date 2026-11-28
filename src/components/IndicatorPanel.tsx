"use client";

import { useState } from "react";
import {
  IND_CATALOG,
  clampParams,
  indicatorKey,
  indicatorLabel,
  newIndicator,
  type IndicatorInstance,
  type IndType,
} from "@/lib/types";

/**
 * The one place indicators are added, configured, hidden and removed.
 * Used by the desktop Indicators menu and the fullscreen sheet, so both stay identical.
 */
export default function IndicatorPanel({
  items,
  onChange,
  onToast,
}: {
  items: IndicatorInstance[];
  onChange: (next: IndicatorInstance[]) => void;
  onToast?: (title: string, body?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const catalog = IND_CATALOG.filter((c) => !q || c.name.toLowerCase().includes(q) || c.type.includes(q));

  const add = (type: IndType) => {
    const inst = newIndicator(type);
    const key = indicatorKey(inst);
    const dup = items.find((i) => indicatorKey(i) === key);
    if (dup) {
      // Already on the chart with these settings: make sure it is visible instead of stacking a copy.
      onChange(items.map((i) => (i.id === dup.id ? { ...i, visible: true } : i)));
      onToast?.("Already on chart", `${indicatorLabel(dup)} is already added. Change its settings to add another.`);
      return;
    }
    onChange([...items, inst]);
  };

  const setParam = (id: string, key: string, value: number) => {
    const cur = items.find((i) => i.id === id);
    if (!cur) return;
    const params = clampParams(cur.type, { ...cur.params, [key]: value });
    const candidate = { ...cur, params };
    const clash = items.find((i) => i.id !== id && indicatorKey(i) === indicatorKey(candidate));
    if (clash) {
      onToast?.("Duplicate settings", `${indicatorLabel(candidate)} is already on the chart.`);
      return;
    }
    onChange(items.map((i) => (i.id === id ? candidate : i)));
  };

  return (
    <div className="ind-panel" data-testid="ind-panel">
      <div className="ind-section-title">On chart</div>
      {items.length === 0 && <div className="ind-empty muted">No indicators yet. Add one below.</div>}
      <div className="ind-active" data-testid="ind-active">
        {items.map((it) => {
          const cat = IND_CATALOG.find((c) => c.type === it.type);
          return (
            <div key={it.id} className={`toggle-row ind-row ${it.visible ? "" : "is-off"}`} data-testid={`ind-row-${it.type}`}>
              <i style={{ background: it.color }} />
              <span title={cat?.name}>{cat?.name.replace(/ \(.*\)$/, "") ?? it.type}</span>
              {cat?.params.map((pr) => (
                <ParamInput
                  key={pr.key}
                  label={`${cat.name} ${pr.label}`}
                  value={it.params[pr.key] ?? cat.defaults[pr.key] ?? pr.min}
                  min={pr.min}
                  max={pr.max}
                  step={pr.step ?? 1}
                  onCommit={(v) => setParam(it.id, pr.key, v)}
                />
              ))}
              <button
                type="button"
                className={`switch ${it.visible ? "on" : ""}`}
                onClick={() => onChange(items.map((x) => (x.id === it.id ? { ...x, visible: !x.visible } : x)))}
                role="switch"
                aria-checked={it.visible}
                aria-label={`${it.visible ? "Hide" : "Show"} ${indicatorLabel(it)}`}
                title={it.visible ? "Hide" : "Show"}
              >
                <span />
              </button>
              <button
                type="button"
                className="icon-btn ind-remove"
                aria-label={`Remove ${indicatorLabel(it)}`}
                title="Remove"
                data-testid={`ind-remove-${it.type}`}
                onClick={() => onChange(items.filter((x) => x.id !== it.id))}
              >
                ×
              </button>
            </div>
          );
        })}
      </div>
      <div className="ind-section-title">Add indicator</div>
      <input
        className="ind-search-input"
        placeholder="Search indicators…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        data-testid="ind-search"
        aria-label="Search indicators"
      />
      <div className="ind-catalog" data-testid="ind-catalog">
        {catalog.map((cat) => {
          const single = cat.single && items.some((i) => i.type === cat.type);
          return (
            <button
              key={cat.type}
              type="button"
              className="mini-btn"
              data-testid={`ind-add-${cat.type}`}
              disabled={single}
              title={single ? "Already on chart" : `Add ${cat.name}`}
              onClick={() => add(cat.type)}
            >
              + {cat.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Numeric input that only commits a valid value (on blur / Enter), so typing never thrashes the chart. */
function ParamInput({
  label,
  value,
  min,
  max,
  step,
  onCommit,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onCommit: (v: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft === null) return;
    const v = parseFloat(draft);
    setDraft(null);
    if (!Number.isFinite(v)) return;
    const clamped = Math.min(max, Math.max(min, step >= 1 ? Math.round(v) : Math.round(v / step) * step));
    if (clamped !== value) onCommit(Number(clamped.toFixed(4)));
  };
  return (
    <input
      className="period"
      type="number"
      inputMode="decimal"
      min={min}
      max={max}
      step={step}
      value={draft ?? String(value)}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        if (e.key === "Escape") setDraft(null);
      }}
      aria-label={label}
      title={`${label} (${min}–${max})`}
    />
  );
}
