"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { fetchSymbols, type SymbolInfo } from "@/lib/binance";
import { fmtCompact } from "@/lib/format";
import { IconSearch, IconX } from "./Icons";

interface Props {
  title: string;
  initialQuery: string;
  onSelect: (symbol: string) => void;
  onClose: () => void;
  /** Quote filter chip selected on open (default: All). */
  defaultQuote?: string;
}

const QUOTE_FILTERS = ["All", "USDT", "USDC", "FDUSD", "BTC", "ETH", "BNB"];
const QUOTE_RANK = ["USDT", "USDC", "FDUSD", "BTC", "ETH", "BNB", "TUSD", "DAI", "EUR"];
const qrank = (q: string) => {
  const i = QUOTE_RANK.indexOf(q);
  return i < 0 ? 99 : i;
};

export default function SymbolSearch({ title, initialQuery, onSelect, onClose, defaultQuote = "All" }: Props) {
  const [query, setQuery] = useState(initialQuery);
  const [quote, setQuote] = useState(defaultQuote);
  const [symbols, setSymbols] = useState<SymbolInfo[] | null>(null);
  const [error, setError] = useState(false);
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    fetchSymbols()
      .then(setSymbols)
      .catch(() => setError(true));
  }, []);

  const results = useMemo(() => {
    if (!symbols) return [];
    const q = query.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    let list = quote === "All" ? symbols : symbols.filter((x) => x.quote === quote);
    if (q) {
      list = list
        .filter((x) => x.symbol.includes(q))
        .map((x) => ({ x, score: x.base === q ? 0 : x.symbol === q ? 0 : x.symbol.startsWith(q) ? 1 : 2 }))
        .sort((a, b) => a.score - b.score || qrank(a.x.quote) - qrank(b.x.quote) || b.x.quoteVolume - a.x.quoteVolume)
        .map((r) => r.x);
    }
    return list.slice(0, 60);
  }, [symbols, query, quote]);


  useEffect(() => {
    const el = listRef.current?.children[active] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") onClose();
    else if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter" && results[active]) onSelect(results[active].symbol);
  };

  const ui = (
    <div className="modal-backdrop" onMouseDown={onClose} data-testid="symbol-search">
      <div className="modal glass" onMouseDown={(e) => e.stopPropagation()} onKeyDown={onKey} role="dialog" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <IconX />
          </button>
        </div>
        <label className="search-field">
          <IconSearch />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
            }}
            placeholder="Search symbol, e.g. BTC, SOLUSDT"
            spellCheck={false}
            autoComplete="off"
          />
        </label>
        <div className="chip-row">
          {QUOTE_FILTERS.map((q) => (
            <button key={q} className={`chip ${quote === q ? "on" : ""}`} onClick={() => {
                setQuote(q);
                setActive(0);
              }}>
              {q}
            </button>
          ))}
        </div>
        <div className="result-list" ref={listRef}>
          {!symbols && !error && <div className="empty">Loading markets…</div>}
          {error && <div className="empty">Couldn’t load markets. Check your connection.</div>}
          {symbols && !results.length && <div className="empty">No matches</div>}
          {results.map((r, i) => (
            <button
              key={r.symbol}
              className={`result ${i === active ? "active" : ""}`}
              onMouseEnter={() => setActive(i)}
              onClick={() => onSelect(r.symbol)}
            >
              <span className="coin">{r.base.slice(0, 1)}</span>
              <span className="result-name">
                <b>{r.base}</b>
                <small>/{r.quote}</small>
              </span>
              <span className="result-meta">Spot · Binance</span>
              <span className="result-vol">{fmtCompact(r.quoteVolume)} vol</span>
            </button>
          ))}
        </div>
        <div className="modal-foot">
          <span><kbd>↑</kbd><kbd>↓</kbd> navigate</span>
          <span><kbd>Enter</kbd> select</span>
          <span><kbd>Esc</kbd> close</span>
        </div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return null;
  return createPortal(ui, document.body);
}
