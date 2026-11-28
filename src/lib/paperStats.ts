import type { PaperState, PaperTrade } from "./paper";

export interface EquityPoint {
  t: number;
  equity: number;
}

/** Account balance before any closed trade was applied. */
export function startingBalance(paper: PaperState): number {
  const realized = paper.history.reduce((s, t) => s + t.pnl, 0);
  return paper.account.balance - realized;
}

/** Equity path from starting cash through each close, oldest first. */
export function closedEquityCurve(paper: PaperState): EquityPoint[] {
  const start = startingBalance(paper);
  const trades = paper.history.slice().sort((a, b) => a.closedAt - b.closedAt || a.openedAt - b.openedAt);
  const firstT = trades[0]?.openedAt || trades[0]?.closedAt || Date.now();
  const pts: EquityPoint[] = [{ t: firstT, equity: start }];
  let eq = start;
  for (const t of trades) {
    eq += t.pnl;
    pts.push({ t: t.closedAt, equity: eq });
  }
  return pts;
}

/** Closed-trade path plus the current mark-to-market equity. */
export function equityCurveNow(paper: PaperState, upnl: number, now = Date.now()): EquityPoint[] {
  const pts = closedEquityCurve(paper);
  if (!paper.history.length) {
    const start = paper.account.balance;
    return [
      { t: now - 86_400_000, equity: start },
      { t: now, equity: start + upnl },
    ];
  }
  const last = pts[pts.length - 1];
  pts.push({ t: Math.max(now, last.t + 1), equity: last.equity + upnl });
  return pts;
}

export function maxDrawdown(points: EquityPoint[]): { abs: number; pct: number } {
  let peak = -Infinity;
  let maxAbs = 0;
  let maxPct = 0;
  for (const p of points) {
    if (p.equity > peak) peak = p.equity;
    const dd = peak - p.equity;
    if (dd > maxAbs) {
      maxAbs = dd;
      maxPct = peak > 0 ? dd / peak : 0;
    }
  }
  return { abs: maxAbs, pct: maxPct };
}

export interface TradeStats {
  n: number;
  wins: number;
  losses: number;
  evens: number;
  winRate: number | undefined;
  grossProfit: number;
  grossLoss: number;
  profitFactor: number | undefined;
  realized: number;
  expectancy: number | undefined;
  avgR: number | undefined;
  rCount: number;
  fees: number;
}

export function tradeStats(history: PaperTrade[]): TradeStats {
  let wins = 0;
  let losses = 0;
  let evens = 0;
  let grossProfit = 0;
  let grossLoss = 0;
  let realized = 0;
  let fees = 0;
  let rSum = 0;
  let rCount = 0;
  for (const t of history) {
    realized += t.pnl;
    fees += t.fees ?? 0;
    if (t.pnl > 1e-9) {
      wins++;
      grossProfit += t.pnl;
    } else if (t.pnl < -1e-9) {
      losses++;
      grossLoss += -t.pnl;
    } else evens++;
    if (t.riskUsd && t.riskUsd > 0) {
      rSum += t.pnl / t.riskUsd;
      rCount++;
    }
  }
  const n = history.length;
  return {
    n,
    wins,
    losses,
    evens,
    winRate: n ? wins / n : undefined,
    grossProfit,
    grossLoss,
    profitFactor: grossLoss > 0 ? grossProfit / grossLoss : grossProfit > 0 ? Infinity : undefined,
    realized,
    expectancy: n ? realized / n : undefined,
    avgR: rCount ? rSum / rCount : undefined,
    rCount,
    fees,
  };
}

export interface Slice {
  label: string;
  value: number;
  color: string;
}

const SLICE_COLORS = ["#1c1917", "#089981", "#78716c", "#f23645", "#44403c", "#a8a29e", "#0f766e", "#b45309"];

/** Open-position allocation by notional (qty × mark). */
export function allocationSlices(items: { symbol: string; notional: number }[]): Slice[] {
  const by = new Map<string, number>();
  for (const it of items) {
    if (it.notional <= 0) continue;
    by.set(it.symbol, (by.get(it.symbol) ?? 0) + it.notional);
  }
  const rows = [...by.entries()].sort((a, b) => b[1] - a[1]);
  return rows.map(([label, value], i) => ({ label, value, color: SLICE_COLORS[i % SLICE_COLORS.length] }));
}
