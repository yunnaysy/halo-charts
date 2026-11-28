import { floorToStep, roundToTick, type Candle, type SymbolFilters } from "./binance";
import { newDrawingId, type PositionShape } from "./types";

export interface PaperAccount {
  balance: number;
  riskPct: number;
  /** Taker fee per side, in percent of notional. Binance spot default is 0.1%. */
  feePct: number;
  /** Extra adverse slippage applied to market fills (entry and stop exits), percent. */
  slippagePct: number;
}

export const DEFAULT_FEE_PCT = 0.1;

/** Plain-language fill rules shown in the Paper panel. Keep in sync with settlePaper. */
export const FILL_RULES: string[] = [
  "Entry fills immediately at the entered price (market: last price), plus slippage if set.",
  "Stop-loss fills at the stop price when the last price or a later candle's low/high touches it; if price gaps past the stop, it fills at the worse last price, plus slippage.",
  "Take-profit fills exactly at the target price when touched (limit order, no slippage).",
  "If one candle touches both stop and target, the stop is assumed to fill first (conservative).",
  "Fees are charged on entry and exit notional at the fee rate. Prices are rounded to the Binance tick size and quantity floored to the lot step.",
  "Spot-style simulation: no leverage, funding, liquidation, partial fills or order-book depth. Checks run only while the app is open.",
];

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
  /** Fee rate (%) locked in when the position was opened. */
  feePct?: number;
}

export interface PaperTrade {
  id: string;
  symbol: string;
  side: "long" | "short";
  entry: number;
  exit: number;
  qty: number;
  /** Net P/L after fees. */
  pnl: number;
  pnlPct: number;
  /** P/L before fees. */
  gross?: number;
  /** Entry + exit fees. */
  fees?: number;
  reason: "sl" | "tp" | "manual";
  openedAt: number;
  closedAt: number;
  /** Stop in force when the trade was closed, if any. */
  sl?: number;
  /** Fee-aware initial risk in account currency, if a stop was set. */
  riskUsd?: number;
}

export interface PaperState {
  account: PaperAccount;
  open: PaperPosition[];
  history: PaperTrade[];
}

export const DEFAULT_PAPER: PaperState = {
  account: { balance: 10000, riskPct: 1, feePct: DEFAULT_FEE_PCT, slippagePct: 0 },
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
      feePct: Number.isFinite(acc.feePct) && acc.feePct >= 0 && acc.feePct <= 5 ? acc.feePct : DEFAULT_FEE_PCT,
      slippagePct:
        Number.isFinite(acc.slippagePct) && acc.slippagePct >= 0 && acc.slippagePct <= 5 ? acc.slippagePct : 0,
    },
    open: Array.isArray(o.open) ? (o.open as PaperPosition[]).filter((p) => p && p.symbol && p.qty > 0 && p.entry > 0) : [],
    history: Array.isArray(o.history) ? (o.history as PaperTrade[]).slice(-200) : [],
  };
}

export function signedPnl(side: "long" | "short", entry: number, price: number, qty: number): number {
  const dir = side === "long" ? 1 : -1;
  return (price - entry) * dir * qty;
}

export function feeOf(price: number, qty: number, feePct: number): number {
  return Math.abs(price * qty) * (Math.max(0, feePct) / 100);
}

/**
 * Size so that a stop-out loses ~riskPct of the balance INCLUDING entry and exit fees.
 * Floored to the lot step when exchange filters are known.
 */
export function qtyFromRisk(account: PaperAccount, entry: number, stop: number, filters?: SymbolFilters | null): number {
  const risk = account.balance * (account.riskPct / 100);
  const dist = Math.abs(entry - stop);
  if (dist <= 0 || risk <= 0) return 0;
  const f = Math.max(0, account.feePct ?? 0) / 100;
  const perUnit = dist + f * (entry + stop);
  const q = risk / perUnit;
  return filters ? floorToStep(q, filters.stepSize) : q;
}

/** Validate an order against Binance LOT_SIZE / NOTIONAL filters. Returns an error message or null. */
export function checkOrder(price: number, qty: number, filters?: SymbolFilters | null): string | null {
  if (!(qty > 0)) return "Quantity rounds to 0 at this lot size; widen the stop or raise risk.";
  if (!filters) return null;
  if (qty < filters.minQty) return `Below minimum quantity (${filters.minQty}).`;
  if (filters.minNotional > 0 && price * qty < filters.minNotional)
    return `Below minimum order value (${filters.minNotional} quote).`;
  return null;
}

export function roundPrice(price: number, filters?: SymbolFilters | null): number {
  return filters ? roundToTick(price, filters.tickSize) : price;
}

/** Apply adverse slippage to a market fill. */
export function slip(side: "long" | "short", price: number, slippagePct: number, opening: boolean): number {
  const k = Math.max(0, slippagePct) / 100;
  if (!k) return price;
  // Buying (long entry, short exit) pays more; selling receives less.
  const buying = (side === "long") === opening;
  return buying ? price * (1 + k) : price * (1 - k);
}

/** Net unrealized P/L marked at `mark`, including entry fee and the estimated exit fee. */
export function netUnrealized(p: PaperPosition, mark: number): { gross: number; fees: number; net: number } {
  const gross = signedPnl(p.side, p.entry, mark, p.qty);
  const fr = p.feePct ?? 0;
  const fees = feeOf(p.entry, p.qty, fr) + feeOf(mark, p.qty, fr);
  return { gross, fees, net: gross - fees };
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
  filters?: SymbolFilters | null,
): PositionMetrics {
  const risk = Math.abs(shape.entry - shape.stop);
  const reward = Math.abs(shape.target - shape.entry);
  const rr = risk > 0 ? reward / risk : 0;
  const qty = qtyOverride && qtyOverride > 0 ? qtyOverride : qtyFromRisk(account, shape.entry, shape.stop, filters);
  const fr = account.feePct ?? 0;
  const entryFee = feeOf(shape.entry, qty, fr);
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
    // Net of entry + exit fees, so the tag shows what the account would actually lose / gain.
    riskUsd: qty * risk + entryFee + feeOf(shape.stop, qty, fr),
    rewardUsd: qty * reward - entryFee - feeOf(shape.target, qty, fr),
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
  const gross = signedPnl(pos.side, pos.entry, exit, pos.qty);
  const fr = pos.feePct ?? 0;
  const fees = feeOf(pos.entry, pos.qty, fr) + feeOf(exit, pos.qty, fr);
  const pnl = gross - fees;
  const notional = pos.entry * pos.qty;
  const riskUsd =
    pos.sl && pos.sl > 0
      ? Math.abs(pos.entry - pos.sl) * pos.qty + feeOf(pos.entry, pos.qty, fr) + feeOf(pos.sl, pos.qty, fr)
      : undefined;
  const trade: PaperTrade = {
    id: pos.id,
    symbol: pos.symbol,
    side: pos.side,
    entry: pos.entry,
    exit,
    qty: pos.qty,
    pnl,
    gross,
    fees,
    pnlPct: notional ? (pnl / notional) * 100 : 0,
    reason,
    openedAt: pos.openedAt,
    closedAt: Date.now(),
    sl: pos.sl,
    riskUsd,
  };
  return {
    account: { ...state.account, balance: state.account.balance + pnl },
    open: state.open.filter((p) => p.id !== id),
    history: [trade, ...state.history].slice(0, 200),
  };
}

/** Close positions whose SL/TP were crossed by the last price or the last candle range. See FILL_RULES. */
export function settlePaper(state: PaperState, symbol: string, last: number, candle?: Candle): { next: PaperState; closed: PaperTrade[] } {
  const slipPct = state.account.slippagePct ?? 0;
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
        // Gap through the stop: a stop-market order fills at the worse market price.
        exit = slip(p.side, Math.min(p.sl, last), slipPct, false);
      } else if (p.tp !== undefined && hi >= p.tp) {
        reason = "tp";
        exit = p.tp;
      }
    } else {
      if (p.sl !== undefined && hi >= p.sl) {
        reason = "sl";
        exit = slip(p.side, Math.max(p.sl, last), slipPct, false);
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

export function fromDrawing(
  symbol: string,
  shape: PositionShape,
  account: PaperAccount,
  filters?: SymbolFilters | null,
): Omit<PaperPosition, "id" | "openedAt"> {
  const entry = roundPrice(slip(shape.side, shape.entry, account.slippagePct ?? 0, true), filters);
  return {
    symbol,
    side: shape.side,
    entry,
    qty: qtyFromRisk(account, entry, shape.stop, filters),
    sl: roundPrice(shape.stop, filters),
    tp: roundPrice(shape.target, filters),
    note: "from drawing",
    feePct: account.feePct,
  };
}


/** Fee-aware initial risk of an open position, or undefined when no stop is set. */
export function riskUsdOf(p: PaperPosition): number | undefined {
  if (!(p.sl && p.sl > 0 && p.qty > 0)) return undefined;
  const fr = p.feePct ?? 0;
  return Math.abs(p.entry - p.sl) * p.qty + feeOf(p.entry, p.qty, fr) + feeOf(p.sl, p.qty, fr);
}

export function rMultiple(net: number, riskUsd?: number): number | undefined {
  if (!(riskUsd && riskUsd > 0 && Number.isFinite(net))) return undefined;
  return net / riskUsd;
}
