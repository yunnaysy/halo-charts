import type { Interval } from "./binance";

export type Theme = "light" | "dark";
export type Tool = "cursor" | "hline" | "trend" | "ray" | "fib" | "alert";
export type DrawingKind = "hline" | "trend" | "ray" | "fib";

export interface IndicatorState {
  volume: boolean;
  ma: boolean;
  ema: boolean;
  rsi: boolean;
  macd: boolean;
  maPeriod: number;
  emaPeriod: number;
}

export interface PriceAlert {
  id: string;
  symbol: string;
  price: number;
  direction: "above" | "below";
  createdAt: number;
}

export interface HLine {
  id: string;
  price: number;
}

export interface TrendLine {
  id: string;
  t1: number;
  p1: number;
  t2: number;
  p2: number;
}

export type FibRetracement = TrendLine;

export interface Drawings {
  hlines: HLine[];
  trends: TrendLine[];
  rays: TrendLine[];
  fibs: FibRetracement[];
}

export interface DrawingRef {
  kind: DrawingKind;
  id: string;
}

export const INTERVALS: { value: Interval; label: string; key: string }[] = [
  { value: "1m", label: "1m", key: "1" },
  { value: "5m", label: "5m", key: "2" },
  { value: "15m", label: "15m", key: "3" },
  { value: "1h", label: "1H", key: "4" },
  { value: "4h", label: "4H", key: "5" },
  { value: "1d", label: "1D", key: "6" },
];

export const DEFAULT_WATCHLIST = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "ADAUSDT", "AVAXUSDT"];

export const DEFAULT_INDICATORS: IndicatorState = {
  volume: true,
  ma: true,
  ema: false,
  rsi: false,
  macd: false,
  maPeriod: 20,
  emaPeriod: 50,
};

export const EMPTY_DRAWINGS: Drawings = { hlines: [], trends: [], rays: [], fibs: [] };

/** TradingView-style retracement levels (0 at the end point, 1 at the start). */
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

export function newDrawingId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function drawingsCount(d: Drawings): number {
  return d.hlines.length + d.trends.length + d.rays.length + d.fibs.length;
}

function asLine(raw: unknown): TrendLine | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Partial<TrendLine>;
  if (![t.t1, t.p1, t.t2, t.p2].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  return { id: typeof t.id === "string" && t.id ? t.id : newDrawingId(), t1: t.t1!, p1: t.p1!, t2: t.t2!, p2: t.p2! };
}

export function normalizeDrawings(raw: unknown): Drawings {
  if (!raw || typeof raw !== "object") return { ...EMPTY_DRAWINGS };
  const r = raw as Record<string, unknown>;
  const hlines: HLine[] = [];
  if (Array.isArray(r.hlines)) {
    for (const h of r.hlines) {
      if (typeof h === "number" && Number.isFinite(h)) hlines.push({ id: newDrawingId(), price: h });
      else if (h && typeof h === "object" && typeof (h as HLine).price === "number" && Number.isFinite((h as HLine).price)) {
        const id = typeof (h as HLine).id === "string" && (h as HLine).id ? (h as HLine).id : newDrawingId();
        hlines.push({ id, price: (h as HLine).price });
      }
    }
  }
  return {
    hlines,
    trends: Array.isArray(r.trends) ? (r.trends.map(asLine).filter(Boolean) as TrendLine[]) : [],
    rays: Array.isArray(r.rays) ? (r.rays.map(asLine).filter(Boolean) as TrendLine[]) : [],
    fibs: Array.isArray(r.fibs) ? (r.fibs.map(asLine).filter(Boolean) as FibRetracement[]) : [],
  };
}

export function normalizeDrawingsMap(raw: unknown): Record<string, Drawings> {
  if (!raw || typeof raw !== "object") return {};
  const out: Record<string, Drawings> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) out[k] = normalizeDrawings(v);
  return out;
}

export function fibPrice(p1: number, p2: number, level: number): number {
  return p2 + (p1 - p2) * level;
}

export function removeDrawing(d: Drawings, ref: DrawingRef): Drawings {
  const key = ref.kind === "hline" ? "hlines" : ref.kind === "trend" ? "trends" : ref.kind === "ray" ? "rays" : "fibs";
  return { ...d, [key]: d[key].filter((x) => x.id !== ref.id) };
}
