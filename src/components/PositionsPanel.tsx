"use client";

import { useMemo, useState } from "react";
import { fmtPrice } from "@/lib/format";
import type { SymbolFilters } from "@/lib/binance";
import {
  FILL_RULES,
  checkOrder,
  closePaper,
  feeOf,
  fromDrawing,
  netUnrealized,
  openPaper,
  qtyFromRisk,
  roundPrice,
  slip,
  type PaperPosition,
  type PaperState,
} from "@/lib/paper";
import type { PositionShape } from "@/lib/types";

interface Props {
  paper: PaperState;
  onChange: (s: PaperState) => void;
  symbol: string;
  last?: number;
  /** Last known price per symbol (from the live feeds), used to mark other symbols. */
  lastPrices?: Record<string, number>;
  /** Binance trading rules for the active symbol. */
  filters?: SymbolFilters | null;
  onToast: (title: string, body?: string) => void;
  compact?: boolean;
}

export default function PositionsPanel({ paper, onChange, symbol, last, lastPrices, filters, onToast, compact }: Props) {
  const [side, setSide] = useState<"long" | "short">("long");
  const [entry, setEntry] = useState("");
  const [qty, setQty] = useState("");
  const [sl, setSl] = useState("");
  const [tp, setTp] = useState("");
  const [useRisk, setUseRisk] = useState(true);
  const [showRules, setShowRules] = useState(false);

  const acc = paper.account;
  const lastPx = last ?? 0;
  const isMarket = !(parseFloat(entry) > 0);
  // Market orders fill at the last price plus slippage; a typed entry fills at that price.
  const rawEntry = isMarket ? slip(side, lastPx, acc.slippagePct, true) : parseFloat(entry);
  const entryN = roundPrice(rawEntry, filters);
  const slN = parseFloat(sl) > 0 ? roundPrice(parseFloat(sl), filters) : NaN;
  const tpN = parseFloat(tp) > 0 ? roundPrice(parseFloat(tp), filters) : NaN;
  const qtyN = useRisk
    ? slN > 0
      ? qtyFromRisk(acc, entryN, slN, filters)
      : 0
    : (() => {
        const q = parseFloat(qty) || 0;
        return filters ? Math.floor(q / filters.stepSize + 1e-9) * filters.stepSize : q;
      })();
  const qtyDec = filters?.qtyPrecision ?? 6;
  const fmtQty = (q: number) => (filters ? q.toFixed(qtyDec) : q.toPrecision(4));

  const markOf = (p: PaperPosition) => (p.symbol === symbol && last ? last : lastPrices?.[p.symbol] ?? p.entry);

  const uPnL = useMemo(
    () => paper.open.reduce((s, p) => s + netUnrealized(p, p.symbol === symbol && last ? last : lastPrices?.[p.symbol] ?? p.entry).net, 0),
    [paper.open, last, symbol, lastPrices],
  );

  const submit = () => {
    if (!(entryN > 0)) {
      onToast("Need a price", "Waiting for the live price, or type an entry.");
      return;
    }
    if (slN > 0) {
      if (side === "long" && slN >= entryN) return onToast("Long stop must be below entry");
      if (side === "short" && slN <= entryN) return onToast("Short stop must be above entry");
    }
    if (tpN > 0) {
      if (side === "long" && tpN <= entryN) return onToast("Long target must be above entry");
      if (side === "short" && tpN >= entryN) return onToast("Short target must be below entry");
    }
    const err = checkOrder(entryN, qtyN, filters);
    if (err) return onToast("Order rejected", err);
    onChange(
      openPaper(paper, {
        symbol,
        side,
        entry: entryN,
        qty: qtyN,
        sl: slN > 0 ? slN : undefined,
        tp: tpN > 0 ? tpN : undefined,
        feePct: acc.feePct,
      }),
    );
    onToast(`Paper ${side} opened`, `${symbol} ${fmtQty(qtyN)} @ ${fmtPrice(entryN)} · fee ${fmtPrice(feeOf(entryN, qtyN, acc.feePct))}`);
    setQty("");
  };

  const close = (p: PaperPosition) => {
    const px = roundPrice(slip(p.side, markOf(p), acc.slippagePct, false), p.symbol === symbol ? filters : null);
    onChange(closePaper(paper, p.id, px, "manual"));
    onToast("Position closed", `${p.symbol} @ ${fmtPrice(px)}`);
  };

  const realized = paper.history.reduce((s, t) => s + t.pnl, 0);
  const feesPaid = paper.history.reduce((s, t) => s + (t.fees ?? 0), 0);
  const estFee = entryN > 0 && qtyN > 0 ? feeOf(entryN, qtyN, acc.feePct) : 0;

  const numInput = (label: string, value: number, testid: string, ok: (v: number) => boolean, set: (v: number) => void, title?: string) => (
    <label title={title}>
      {label}
      <input
        inputMode="decimal"
        defaultValue={value}
        key={`${testid}-${value}`}
        onBlur={(e) => {
          const v = parseFloat(e.target.value);
          if (Number.isFinite(v) && ok(v)) set(v);
          else e.target.value = String(value);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter") (e.target as HTMLInputElement).blur();
        }}
        data-testid={testid}
      />
    </label>
  );

  return (
    <div className={`pos-panel${compact ? " compact" : ""}`} data-testid="positions-panel">
      <p className="pos-banner">
        Paper trading only — no real orders, no real money. Results are a simulation and include fees, not order-book
        depth.{" "}
        <button type="button" className="linkish" onClick={() => setShowRules((v) => !v)} data-testid="paper-rules-toggle" aria-expanded={showRules}>
          {showRules ? "Hide fill rules" : "How fills work"}
        </button>
      </p>
      {showRules && (
        <ul className="pos-rules" data-testid="paper-rules">
          {FILL_RULES.map((r) => (
            <li key={r}>{r}</li>
          ))}
          {filters && (
            <li>
              {symbol}: tick {filters.tickSize}, lot step {filters.stepSize}, min qty {filters.minQty}, min order {filters.minNotional} (Binance
              exchangeInfo).
            </li>
          )}
        </ul>
      )}
      <div className="pos-account">
        {numInput("Account (USDT)", acc.balance, "paper-balance", (v) => v >= 0, (v) => onChange({ ...paper, account: { ...acc, balance: v } }))}
        {numInput("Risk %", acc.riskPct, "paper-risk", (v) => v > 0 && v <= 100, (v) => onChange({ ...paper, account: { ...acc, riskPct: v } }))}
        {numInput("Fee % / side", acc.feePct, "paper-fee", (v) => v >= 0 && v <= 5, (v) => onChange({ ...paper, account: { ...acc, feePct: v } }), "Taker fee per side. Binance spot default 0.1%.")}
        {numInput("Slippage %", acc.slippagePct, "paper-slippage", (v) => v >= 0 && v <= 5, (v) => onChange({ ...paper, account: { ...acc, slippagePct: v } }), "Adverse slippage on market fills and stop exits.")}
        <div className="pos-equity">
          <span>Equity</span>
          <b className={uPnL >= 0 ? "up" : "down"}>{fmtPrice(acc.balance + uPnL)}</b>
        </div>
      </div>
      <div className="pos-stats">
        <span title="Unrealized P/L after entry fee and estimated exit fee">
          Open uPnL (net) <b className={uPnL >= 0 ? "up" : "down"} data-testid="paper-upnl">{uPnL >= 0 ? "+" : ""}{fmtPrice(uPnL)}</b>
        </span>
        <span title="Closed trades after fees">
          Realized <b className={realized >= 0 ? "up" : "down"}>{realized >= 0 ? "+" : ""}{fmtPrice(realized)}</b>
        </span>
        <span>
          Fees paid <b data-testid="paper-fees-paid">{fmtPrice(feesPaid)}</b>
        </span>
      </div>

      <div className="side-head alerts-head">
        <h3>Open positions</h3>
        <span className="muted">{paper.open.length}</span>
      </div>
      <div className="pos-list" data-testid="paper-open-list">
        {paper.open.map((p) => {
          const px = markOf(p);
          const u = netUnrealized(p, px);
          return (
            <div key={p.id} className="pos-row" data-testid="paper-open-row">
              <div>
                <b className={p.side}>{p.side.toUpperCase()}</b> {p.symbol}
                <div className="muted">
                  {p.qty.toPrecision(6).replace(/\.?0+$/, "")} @ {fmtPrice(p.entry)}
                  {p.sl ? `  SL ${fmtPrice(p.sl)}` : ""}
                  {p.tp ? `  TP ${fmtPrice(p.tp)}` : ""}
                </div>
                <div className="muted small">mark {fmtPrice(px)} · fees ~{fmtPrice(u.fees)}</div>
              </div>
              <div className="pos-row-right">
                <b className={u.net >= 0 ? "up" : "down"} title={`Gross ${fmtPrice(u.gross)} − fees ${fmtPrice(u.fees)}`}>
                  {u.net >= 0 ? "+" : ""}
                  {fmtPrice(u.net)}
                </b>
                <button type="button" onClick={() => close(p)} data-testid="paper-close" aria-label={`Close ${p.side} ${p.symbol} at market`}>
                  Close
                </button>
              </div>
            </div>
          );
        })}
        {!paper.open.length && <div className="empty small">No open paper positions.</div>}
      </div>

      <div className="pos-form" data-testid="paper-open-form">
        <div className="pos-sides">
          <button type="button" className={side === "long" ? "on long" : "long"} onClick={() => setSide("long")} data-testid="paper-side-long">
            Long
          </button>
          <button type="button" className={side === "short" ? "on short" : "short"} onClick={() => setSide("short")} data-testid="paper-side-short">
            Short
          </button>
        </div>
        <label>
          Entry
          <input inputMode="decimal" placeholder={last ? `Market ~${fmtPrice(last)}` : "Price"} value={entry} onChange={(e) => setEntry(e.target.value)} data-testid="paper-entry" />
        </label>
        <label>
          Stop loss
          <input inputMode="decimal" placeholder="Optional" value={sl} onChange={(e) => setSl(e.target.value)} data-testid="paper-sl" />
        </label>
        <label>
          Take profit
          <input inputMode="decimal" placeholder="Optional" value={tp} onChange={(e) => setTp(e.target.value)} data-testid="paper-tp" />
        </label>
        <label>
          <span className="pos-qty-lab">
            Size (qty){" "}
            <button type="button" className="linkish" onClick={() => setUseRisk((v) => !v)}>
              {useRisk ? "from risk %" : "manual"}
            </button>
          </span>
          <input
            inputMode="decimal"
            placeholder={useRisk ? (qtyN ? fmtQty(qtyN) : "Set SL to size") : "Quantity"}
            value={useRisk ? "" : qty}
            onChange={(e) => setQty(e.target.value)}
            disabled={useRisk}
            data-testid="paper-qty"
          />
        </label>
        <div className="pos-preview muted small" data-testid="paper-preview">
          {entryN > 0 ? `${isMarket ? "Market" : "At"} ${fmtPrice(entryN)}` : "—"}
          {qtyN > 0 ? ` · qty ${fmtQty(qtyN)} · entry fee ${fmtPrice(estFee)}` : ""}
          {filters ? ` · tick ${filters.tickSize}` : ""}
        </div>
        <button type="button" className={`cta ${side}`} onClick={submit} data-testid="paper-open">
          Open paper {side}
        </button>
      </div>

      <div className="side-head alerts-head">
        <h3>History</h3>
        <span className="muted">{paper.history.length}</span>
      </div>
      <div className="pos-list" data-testid="paper-history">
        {paper.history.slice(0, compact ? 6 : 20).map((t) => (
          <div key={`${t.id}-${t.closedAt}`} className="pos-row hist" data-testid="paper-history-row">
            <div>
              <b className={t.side}>{t.side.toUpperCase()}</b> {t.symbol}
              <div className="muted">
                {fmtPrice(t.entry)} → {fmtPrice(t.exit)} · {t.reason.toUpperCase()}
              </div>
              {t.fees !== undefined && (
                <div className="muted small">
                  gross {t.gross! >= 0 ? "+" : ""}
                  {fmtPrice(t.gross)} · fees {fmtPrice(t.fees)}
                </div>
              )}
            </div>
            <b className={t.pnl >= 0 ? "up" : "down"} title="Net of fees">
              {t.pnl >= 0 ? "+" : ""}
              {fmtPrice(t.pnl)}
            </b>
          </div>
        ))}
        {!paper.history.length && <div className="empty small">Closed paper trades will show up here.</div>}
      </div>
    </div>
  );
}

/** Open a paper position from a long/short drawing. Returns the same state (and a reason) if the order is invalid. */
export function openFromShape(
  paper: PaperState,
  symbol: string,
  shape: PositionShape,
  filters?: SymbolFilters | null,
): PaperState & { error?: string } {
  const pos = fromDrawing(symbol, shape, paper.account, filters);
  const err = checkOrder(pos.entry, pos.qty, filters);
  if (err) return { ...paper, error: err };
  return openPaper(paper, pos);
}
