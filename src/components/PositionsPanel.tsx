"use client";

import { useMemo, useState } from "react";
import { fmtPrice } from "@/lib/format";
import {
  closePaper,
  openPaper,
  qtyFromRisk,
  signedPnl,
  type PaperPosition,
  type PaperState,
} from "@/lib/paper";
import type { PositionShape } from "@/lib/types";

interface Props {
  paper: PaperState;
  onChange: (s: PaperState) => void;
  symbol: string;
  last?: number;
  onToast: (title: string, body?: string) => void;
  compact?: boolean;
}

export default function PositionsPanel({ paper, onChange, symbol, last, onToast, compact }: Props) {
  const [side, setSide] = useState<"long" | "short">("long");
  const [entry, setEntry] = useState("");
  const [qty, setQty] = useState("");
  const [sl, setSl] = useState("");
  const [tp, setTp] = useState("");
  const [useRisk, setUseRisk] = useState(true);

  const lastPx = last ?? 0;
  const entryN = parseFloat(entry) || lastPx;
  const slN = parseFloat(sl);
  const tpN = parseFloat(tp);
  const qtyN = useRisk && slN > 0 ? qtyFromRisk(paper.account, entryN, slN) : parseFloat(qty) || 0;

  const uPnL = useMemo(
    () => paper.open.reduce((s, p) => s + signedPnl(p.side, p.entry, p.symbol === symbol && last ? last : p.entry, p.qty), 0),
    [paper.open, last, symbol],
  );

  const submit = () => {
    if (!(entryN > 0) || !(qtyN > 0)) {
      onToast("Need entry and size");
      return;
    }
    if (slN > 0) {
      if (side === "long" && slN >= entryN) {
        onToast("Long stop must be below entry");
        return;
      }
      if (side === "short" && slN <= entryN) {
        onToast("Short stop must be above entry");
        return;
      }
    }
    onChange(
      openPaper(paper, {
        symbol,
        side,
        entry: entryN,
        qty: qtyN,
        sl: slN > 0 ? slN : undefined,
        tp: tpN > 0 ? tpN : undefined,
      }),
    );
    onToast(`Paper ${side} opened`, `${symbol} @ ${fmtPrice(entryN)}`);
    setQty("");
  };

  const close = (p: PaperPosition) => {
    const px = p.symbol === symbol && last ? last : p.entry;
    onChange(closePaper(paper, p.id, px, "manual"));
    onToast("Position closed", `${p.symbol} @ ${fmtPrice(px)}`);
  };

  const realized = paper.history.reduce((s, t) => s + t.pnl, 0);

  return (
    <div className={`pos-panel${compact ? " compact" : ""}`} data-testid="positions-panel">
      <p className="pos-banner">Paper trading only — no real orders, no real money.</p>
      <div className="pos-account">
        <label>
          Account (USDT)
          <input
            inputMode="decimal"
            value={paper.account.balance}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (Number.isFinite(v) && v >= 0) onChange({ ...paper, account: { ...paper.account, balance: v } });
            }}
            data-testid="paper-balance"
          />
        </label>
        <label>
          Risk %
          <input
            inputMode="decimal"
            value={paper.account.riskPct}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              if (Number.isFinite(v) && v > 0 && v <= 100) onChange({ ...paper, account: { ...paper.account, riskPct: v } });
            }}
            data-testid="paper-risk"
          />
        </label>
        <div className="pos-equity">
          <span>Equity</span>
          <b className={uPnL >= 0 ? "up" : "down"}>{fmtPrice(paper.account.balance + uPnL)}</b>
        </div>
      </div>
      <div className="pos-stats">
        <span>
          Open uPnL <b className={uPnL >= 0 ? "up" : "down"}>{uPnL >= 0 ? "+" : ""}{fmtPrice(uPnL)}</b>
        </span>
        <span>
          Realized <b className={realized >= 0 ? "up" : "down"}>{realized >= 0 ? "+" : ""}{fmtPrice(realized)}</b>
        </span>
      </div>

      <div className="side-head alerts-head">
        <h3>Open positions</h3>
        <span className="muted">{paper.open.length}</span>
      </div>
      <div className="pos-list" data-testid="paper-open-list">
        {paper.open.map((p) => {
          const px = p.symbol === symbol && last ? last : p.entry;
          const pnl = signedPnl(p.side, p.entry, px, p.qty);
          return (
            <div key={p.id} className="pos-row" data-testid="paper-open-row">
              <div>
                <b className={p.side}>{p.side.toUpperCase()}</b> {p.symbol}
                <div className="muted">
                  {p.qty.toPrecision(4)} @ {fmtPrice(p.entry)}
                  {p.sl ? `  SL ${fmtPrice(p.sl)}` : ""}
                  {p.tp ? `  TP ${fmtPrice(p.tp)}` : ""}
                </div>
              </div>
              <div className="pos-row-right">
                <b className={pnl >= 0 ? "up" : "down"}>
                  {pnl >= 0 ? "+" : ""}
                  {fmtPrice(pnl)}
                </b>
                <button type="button" onClick={() => close(p)} data-testid="paper-close">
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
          <input inputMode="decimal" placeholder={last ? fmtPrice(last) : "Price"} value={entry} onChange={(e) => setEntry(e.target.value)} data-testid="paper-entry" />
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
            placeholder={useRisk ? (qtyN ? qtyN.toPrecision(4) : "Set SL to size") : "Quantity"}
            value={useRisk ? "" : qty}
            onChange={(e) => setQty(e.target.value)}
            disabled={useRisk}
            data-testid="paper-qty"
          />
        </label>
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
          <div key={`${t.id}-${t.closedAt}`} className="pos-row hist">
            <div>
              <b className={t.side}>{t.side.toUpperCase()}</b> {t.symbol}
              <div className="muted">
                {fmtPrice(t.entry)} → {fmtPrice(t.exit)} · {t.reason}
              </div>
            </div>
            <b className={t.pnl >= 0 ? "up" : "down"}>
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

export function openFromShape(paper: PaperState, symbol: string, shape: PositionShape): PaperState {
  const qty = qtyFromRisk(paper.account, shape.entry, shape.stop);
  if (!(qty > 0)) return paper;
  return openPaper(paper, { symbol, side: shape.side, entry: shape.entry, qty, sl: shape.stop, tp: shape.target, note: "from drawing" });
}
