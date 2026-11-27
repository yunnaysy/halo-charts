import type { Candle } from "./binance";
import { newDrawingId, type PositionShape } from "./types";

export interface PaperAccount {
  balance: number;
  riskPct: number;
}

export interface PaperPosition {
  id: string;
  symbol: string;
  side: "long" | "short";
  entry: number;
  qty: number;
  sl?: number;
  tp?: number;
  openedAt: number;
  note?: string;
}

export interface PaperTrade {
  id: string;
  symbol: string;
  side: "long" | "short";
  entry: number;
  exit: number;
  qty: number;
  pnl: number;
  pnlPct: number;
  reason: "sl" | "tp" | "manual";
  openedAt: number;
  closedAt: number;
}

export interface PaperState {
  account: PaperAccount;
  open: PaperPosition[];
  history: PaperTrade[];
}

export const DEFAULT_PAPER: PaperState = {
  account: { balance: 10000, riskPct: 1 },
  open: [],
  history: [],
};

export function normalizePaper(raw: unknown): PaperState {
  if (!raw || typeof raw !== "object") return { account: { ...DEFAULT_PAPER.account }, open: [], history: [] };
  const o = raw as Partial<PaperState>;
  const acc = o.account ?? DEFAULT_PAPER.account;
  return {
    account: {
      balance: Number.isFinite(acc.balance) && acc.balance > 0 ? acc.balance : 10000,
      riskPct: Number.isFinite(acc.riskPct) && acc.riskPct > 0 ? acc.riskPct : 1,
    },
    open: Array.isArray(o.open) ? (o.open as PaperPosition[]).filter((p) => p && p.symbol && p.qty > 0 && p.entry > 0) : [],
    history: Array.isArray(o.history) ? (o.history as PaperTrade[]).slice(-200) : [],
  };
}

export function signedPnl(side: "long" | "short", entry: number, price: number, qty: number): number {
  const dir = side === "long" ? 1 : -1;
  return (price - entry) * dir * qty;
}

export function qtyFromRisk(account: PaperAccount, entry: number, stop: number): number {
  const risk = account.balance * (account.riskPct / 100);
  const dist = Math.abs(entry - stop);
  if (dist <= 0 || risk <= 0) return 0;
  return risk / dist;
}

export interface PositionMetrics {
  risk: number;
  reward: number;
  rr: number;
  riskPct: number;
  rewardPct: number;
  ticks: number;
  rewardTicks: number;
  qty: number;
  riskUsd: number;
  rewardUsd: number;
}

export function positionMetrics(
  shape: Pick<PositionShape, "side" | "entry" | "stop" | "target">,
  account: PaperAccount,
  tickSize = 0.01,
  qtyOverride?: number,
): PositionMetrics {
  const risk = Math.abs(shape.entry - shape.stop);
  const reward = Math.abs(shape.target - shape.entry);
  const rr = risk > 0 ? reward / risk : 0;
  const qty = qtyOverride && qtyOverride > 0 ? qtyOverride : qtyFromRisk(account, shape.entry, shape.stop);
  const tick = tickSize > 0 ? tickSize : 0.01;
  return {
    risk,
    reward,
    rr,
    riskPct: shape.entry ? (risk / shape.entry) * 100 : 0,
    rewardPct: shape.entry ? (reward / shape.entry) * 100 : 0,
    ticks: risk / tick,
    rewardTicks: reward / tick,
    qty,
    riskUsd: qty * risk,
    rewardUsd: qty * reward,
  };
}

export function autoTarget(side: "long" | "short", entry: number, stop: number, rr = 2): number {
  const risk = Math.abs(entry - stop);
  return side === "long" ? entry + risk * rr : entry - risk * rr;
}

export function openPaper(state: PaperState, pos: Omit<PaperPosition, "id" | "openedAt"> & { id?: string; openedAt?: number }): PaperState {
  const p: PaperPosition = {
    ...pos,
    id: pos.id ?? newDrawingId(),
    openedAt: pos.openedAt ?? Date.now(),
  };
  return { ...state, open: [...state.open, p] };
}

export function closePaper(
  state: PaperState,
  id: string,
  exit: number,
  reason: PaperTrade["reason"],
): PaperState {
  const pos = state.open.find((p) => p.id === id);
  if (!pos) return state;
  const pnl = signedPnl(pos.side, pos.entry, exit, pos.qty);
  const trade: PaperTrade = {
    id: pos.id,
    symbol: pos.symbol,
    side: pos.side,
    entry: pos.entry,
    exit,
    qty: pos.qty,
    pnl,
    pnlPct: pos.entry ? ((exit - pos.entry) / pos.entry) * (pos.side === "long" ? 100 : -100) : 0,
    reason,
    openedAt: pos.openedAt,
    closedAt: Date.now(),
  };
  return {
    account: { ...state.account, balance: state.account.balance + pnl },
    open: state.open.filter((p) => p.id !== id),
    history: [trade, ...state.history].slice(0, 200),
  };
}

/** Close positions whose SL/TP were crossed by the last price or the last candle range. */
export function settlePaper(state: PaperState, symbol: string, last: number, candle?: Candle): { next: PaperState; closed: PaperTrade[] } {
  let next = state;
  const closed: PaperTrade[] = [];
  for (const p of state.open) {
    if (p.symbol !== symbol) continue;
    // Only use a candle's high/low if that bar opened at or after the fill,
    // otherwise a forming bar would immediately trigger SL/TP from earlier wicks.
    const candleMs = candle ? (candle.time < 1e12 ? candle.time * 1000 : candle.time) : 0;
    const useRange = !!(candle && candleMs >= p.openedAt);
    const lo = useRange ? Math.min(candle!.low, last) : last;
    const hi = useRange ? Math.max(candle!.high, last) : last;
    let reason: PaperTrade["reason"] | null = null;
    let exit = last;
    if (p.side === "long") {
      if (p.sl !== undefined && lo <= p.sl) {
        reason = "sl";
        exit = p.sl;
      } else if (p.tp !== undefined && hi >= p.tp) {
        reason = "tp";
        exit = p.tp;
      }
    } else {
      if (p.sl !== undefined && hi >= p.sl) {
        reason = "sl";
        exit = p.sl;
      } else if (p.tp !== undefined && lo <= p.tp) {
        reason = "tp";
        exit = p.tp;
      }
    }
    if (reason) {
      const before = next.history.length;
      next = closePaper(next, p.id, exit, reason);
      if (next.history.length > before) closed.push(next.history[0]);
    }
  }
  return { next, closed };
}

export function fromDrawing(symbol: string, shape: PositionShape, account: PaperAccount): Omit<PaperPosition, "id" | "openedAt"> {
  return {
    symbol,
    side: shape.side,
    entry: shape.entry,
    qty: qtyFromRisk(account, shape.entry, shape.stop),
    sl: shape.stop,
    tp: shape.target,
    note: "from drawing",
  };
}
