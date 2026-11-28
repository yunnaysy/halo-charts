import type { Interval } from "./binance";

export type Theme = "light" | "dark";
export type ChartType = "candles" | "hollow" | "bars" | "line" | "area" | "heikin";
export type ScaleMode = "normal" | "log" | "percent";
export type LayoutMode = 1 | 2 | 4;

export type Tool =
  | "cursor"
  | "hline"
  | "trend"
  | "ray"
  | "fib"
  | "fibext"
  | "channel"
  | "rect"
  | "arrow"
  | "text"
  | "measure"
  | "long"
  | "short"
  | "brush"
  | "alert";

export type DrawingKind =
  | "hline"
  | "trend"
  | "ray"
  | "fib"
  | "fibext"
  | "channel"
  | "rect"
  | "arrow"
  | "text"
  | "measure"
  | "position"
  | "brush";

export interface DrawStyle {
  color: string;
  width: number;
}

export const DEFAULT_STYLE: DrawStyle = { color: "#1C1917", width: 2 };

export interface IndicatorState {
  volume: boolean;
  ma: boolean;
  ema: boolean;
  rsi: boolean;
  macd: boolean;
  maPeriod: number;
  emaPeriod: number;
}

export type IndType =
  | "volume"
  | "sma"
  | "ema"
  | "wma"
  | "bb"
  | "vwap"
  | "rsi"
  | "macd"
  | "stoch"
  | "atr"
  | "ichimoku"
  | "supertrend"
  | "vp"
  | "obv";

export interface IndicatorInstance {
  id: string;
  type: IndType;
  visible: boolean;
  params: Record<string, number>;
  color: string;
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
  style?: DrawStyle;
}

export interface TrendLine {
  id: string;
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  style?: DrawStyle;
  /** Custom Fibonacci levels (fib / fibext only). Falls back to the defaults. */
  levels?: number[];
}

export type FibRetracement = TrendLine;
export type FibExtension = TrendLine;
export type ArrowLine = TrendLine;

export interface Channel {
  id: string;
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  t3: number;
  p3: number;
  style?: DrawStyle;
}

export interface RectShape {
  id: string;
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  style?: DrawStyle;
}

export interface TextNote {
  id: string;
  t: number;
  p: number;
  text: string;
  style?: DrawStyle;
}

export interface MeasureRange {
  id: string;
  t1: number;
  p1: number;
  t2: number;
  p2: number;
  style?: DrawStyle;
}

export interface PositionShape {
  id: string;
  side: "long" | "short";
  t1: number;
  t2: number;
  entry: number;
  stop: number;
  target: number;
  style?: DrawStyle;
}

export interface BrushStroke {
  id: string;
  points: { t: number; p: number }[];
  style?: DrawStyle;
}

export interface Drawings {
  hlines: HLine[];
  trends: TrendLine[];
  rays: TrendLine[];
  fibs: FibRetracement[];
  fibexts: FibExtension[];
  channels: Channel[];
  rects: RectShape[];
  arrows: ArrowLine[];
  texts: TextNote[];
  measures: MeasureRange[];
  positions: PositionShape[];
  brushes: BrushStroke[];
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

export const EXTRA_INTERVALS: { value: Interval; label: string }[] = [
  { value: "3m", label: "3m" },
  { value: "30m", label: "30m" },
  { value: "2h", label: "2H" },
  { value: "6h", label: "6H" },
  { value: "8h", label: "8H" },
  { value: "12h", label: "12H" },
  { value: "3d", label: "3D" },
  { value: "1w", label: "1W" },
  { value: "1M", label: "1M" },
];

export const ALL_INTERVALS = [...INTERVALS, ...EXTRA_INTERVALS];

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

export const EMPTY_DRAWINGS: Drawings = {
  hlines: [],
  trends: [],
  rays: [],
  fibs: [],
  fibexts: [],
  channels: [],
  rects: [],
  arrows: [],
  texts: [],
  measures: [],
  positions: [],
  brushes: [],
};

export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;
export const FIB_EXT_LEVELS = [0, 0.618, 1, 1.272, 1.618, 2, 2.618] as const;

export const DRAW_COLORS = ["#1C1917", "#2563EB", "#089981", "#F23645", "#7C3AED", "#D97706", "#0EA5E9", "#E11D48"];

export function newDrawingId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const DRAWING_KEYS = [
  "hlines",
  "trends",
  "rays",
  "fibs",
  "fibexts",
  "channels",
  "rects",
  "arrows",
  "texts",
  "measures",
  "positions",
  "brushes",
] as const;

export function drawingsCount(d: Drawings): number {
  return DRAWING_KEYS.reduce((n, k) => n + d[k].length, 0);
}

function asStyle(raw: unknown): DrawStyle | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const o = raw as Partial<DrawStyle>;
  if (typeof o.color !== "string" || typeof o.width !== "number" || !Number.isFinite(o.width)) return undefined;
  return { color: o.color, width: Math.min(6, Math.max(1, o.width)) };
}

function asLine(raw: unknown): TrendLine | null {
  if (!raw || typeof raw !== "object") return null;
  const t = raw as Partial<TrendLine>;
  if (![t.t1, t.p1, t.t2, t.p2].every((n) => typeof n === "number" && Number.isFinite(n))) return null;
  const out: TrendLine = {
    id: typeof t.id === "string" && t.id ? t.id : newDrawingId(),
    t1: t.t1!,
    p1: t.p1!,
    t2: t.t2!,
    p2: t.p2!,
    style: asStyle(t.style),
  };
  const lv = sanitizeFibLevels(t.levels);
  if (lv) out.levels = lv;
  return out;
}

/** Keep finite, unique, sorted levels in a sane range; null when nothing usable. */
export function sanitizeFibLevels(raw: unknown): number[] | null {
  if (!Array.isArray(raw)) return null;
  const vals = Array.from(
    new Set(
      raw
        .map((x) => (typeof x === "string" ? parseFloat(x) : x))
        .filter((x): x is number => typeof x === "number" && Number.isFinite(x) && x >= -5 && x <= 10)
        .map((x) => Math.round(x * 10000) / 10000),
    ),
  ).sort((a, b) => a - b);
  return vals.length ? vals.slice(0, 24) : null;
}

/** "0, 0.382, 0.618, 1.272" -> [0, 0.382, 0.618, 1.272]. Returns null if nothing valid. */
export function parseFibLevels(text: string): number[] | null {
  return sanitizeFibLevels(text.split(/[\s,;]+/).filter(Boolean));
}

function asId<T extends { id: string }>(raw: unknown, parse: (x: Record<string, unknown>, id: string) => T | null): T | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, unknown>;
  const id = typeof o.id === "string" && o.id ? o.id : newDrawingId();
  return parse(o, id);
}

export function normalizeDrawings(raw: unknown): Drawings {
  if (!raw || typeof raw !== "object") return { ...EMPTY_DRAWINGS, hlines: [], trends: [], rays: [], fibs: [] };
  const r = raw as Record<string, unknown>;
  const hlines: HLine[] = [];
  if (Array.isArray(r.hlines)) {
    for (const h of r.hlines) {
      if (typeof h === "number" && Number.isFinite(h)) hlines.push({ id: newDrawingId(), price: h });
      else if (h && typeof h === "object" && typeof (h as HLine).price === "number" && Number.isFinite((h as HLine).price)) {
        const id = typeof (h as HLine).id === "string" && (h as HLine).id ? (h as HLine).id : newDrawingId();
        hlines.push({ id, price: (h as HLine).price, style: asStyle((h as HLine).style) });
      }
    }
  }
  const lines = (key: string) => (Array.isArray(r[key]) ? (r[key] as unknown[]).map(asLine).filter(Boolean) as TrendLine[] : []);
  const channels: Channel[] = Array.isArray(r.channels)
    ? (r.channels as unknown[])
        .map((x) =>
          asId(x, (o, id) => {
            const n = [o.t1, o.p1, o.t2, o.p2, o.t3, o.p3];
            if (!n.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
            return { id, t1: n[0] as number, p1: n[1] as number, t2: n[2] as number, p2: n[3] as number, t3: n[4] as number, p3: n[5] as number, style: asStyle(o.style) };
          }),
        )
        .filter(Boolean) as Channel[]
    : [];
  const rects: RectShape[] = Array.isArray(r.rects)
    ? (r.rects as unknown[])
        .map((x) =>
          asId(x, (o, id) => {
            const n = [o.t1, o.p1, o.t2, o.p2];
            if (!n.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
            return { id, t1: n[0] as number, p1: n[1] as number, t2: n[2] as number, p2: n[3] as number, style: asStyle(o.style) };
          }),
        )
        .filter(Boolean) as RectShape[]
    : [];
  const texts: TextNote[] = Array.isArray(r.texts)
    ? (r.texts as unknown[])
        .map((x) =>
          asId(x, (o, id) => {
            if (typeof o.t !== "number" || typeof o.p !== "number" || typeof o.text !== "string") return null;
            return { id, t: o.t, p: o.p, text: o.text, style: asStyle(o.style) };
          }),
        )
        .filter(Boolean) as TextNote[]
    : [];
  const measures: MeasureRange[] = Array.isArray(r.measures)
    ? (r.measures as unknown[])
        .map((x) =>
          asId(x, (o, id) => {
            const n = [o.t1, o.p1, o.t2, o.p2];
            if (!n.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
            return { id, t1: n[0] as number, p1: n[1] as number, t2: n[2] as number, p2: n[3] as number, style: asStyle(o.style) };
          }),
        )
        .filter(Boolean) as MeasureRange[]
    : [];
  const positions: PositionShape[] = Array.isArray(r.positions)
    ? (r.positions as unknown[])
        .map((x) =>
          asId(x, (o, id) => {
            const side = o.side === "short" ? "short" : o.side === "long" ? "long" : null;
            const n = [o.t1, o.t2, o.entry, o.stop, o.target];
            if (!side || !n.every((v) => typeof v === "number" && Number.isFinite(v))) return null;
            return { id, side, t1: n[0] as number, t2: n[1] as number, entry: n[2] as number, stop: n[3] as number, target: n[4] as number, style: asStyle(o.style) };
          }),
        )
        .filter(Boolean) as PositionShape[]
    : [];
  const brushes: BrushStroke[] = Array.isArray(r.brushes)
    ? (r.brushes as unknown[])
        .map((x) =>
          asId(x, (o, id) => {
            if (!Array.isArray(o.points) || o.points.length < 2) return null;
            const points = (o.points as unknown[])
              .map((p) => {
                if (!p || typeof p !== "object") return null;
                const q = p as { t?: number; p?: number };
                if (typeof q.t !== "number" || typeof q.p !== "number") return null;
                return { t: q.t, p: q.p };
              })
              .filter(Boolean) as { t: number; p: number }[];
            if (points.length < 2) return null;
            return { id, points, style: asStyle(o.style) };
          }),
        )
        .filter(Boolean) as BrushStroke[]
    : [];
  return {
    hlines,
    trends: lines("trends"),
    rays: lines("rays"),
    fibs: lines("fibs"),
    fibexts: lines("fibexts"),
    channels,
    rects,
    arrows: lines("arrows"),
    texts,
    measures,
    positions,
    brushes,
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

const KIND_TO_KEY: Record<DrawingKind, keyof Drawings> = {
  hline: "hlines",
  trend: "trends",
  ray: "rays",
  fib: "fibs",
  fibext: "fibexts",
  channel: "channels",
  rect: "rects",
  arrow: "arrows",
  text: "texts",
  measure: "measures",
  position: "positions",
  brush: "brushes",
};

export function removeDrawing(d: Drawings, ref: DrawingRef): Drawings {
  const key = KIND_TO_KEY[ref.kind];
  return { ...d, [key]: (d[key] as { id: string }[]).filter((x) => x.id !== ref.id) };
}

export function patchDrawingStyle(d: Drawings, ref: DrawingRef, style: DrawStyle): Drawings {
  const key = KIND_TO_KEY[ref.kind];
  return {
    ...d,
    [key]: (d[key] as { id: string; style?: DrawStyle }[]).map((x) => (x.id === ref.id ? { ...x, style } : x)),
  };
}

export function kindKey(kind: DrawingKind): keyof Drawings {
  return KIND_TO_KEY[kind];
}

export const IND_CATALOG: {
  type: IndType;
  name: string;
  pane: "overlay" | "separate";
  /** Only one instance makes sense (no parameters that would differ). */
  single?: boolean;
  color: string;
  defaults: Record<string, number>;
  params: { key: string; label: string; min: number; max: number; step?: number }[];
}[] = [
  { type: "volume", name: "Volume", pane: "separate", single: true, color: "#9CA3AF", defaults: {}, params: [] },
  { type: "sma", name: "SMA", pane: "overlay", color: "#2563EB", defaults: { period: 20 }, params: [{ key: "period", label: "Period", min: 2, max: 400 }] },
  { type: "ema", name: "EMA", pane: "overlay", color: "#9333EA", defaults: { period: 50 }, params: [{ key: "period", label: "Period", min: 2, max: 400 }] },
  { type: "wma", name: "WMA", pane: "overlay", color: "#0EA5E9", defaults: { period: 20 }, params: [{ key: "period", label: "Period", min: 2, max: 400 }] },
  { type: "bb", name: "Bollinger Bands", pane: "overlay", color: "#2563EB", defaults: { period: 20, mult: 2 }, params: [{ key: "period", label: "Period", min: 2, max: 200 }, { key: "mult", label: "StdDev", min: 0.5, max: 6, step: 0.1 }] },
  { type: "vwap", name: "VWAP (daily, UTC)", pane: "overlay", single: true, color: "#D97706", defaults: {}, params: [] },
  { type: "rsi", name: "RSI", pane: "separate", color: "#7E57C2", defaults: { period: 14 }, params: [{ key: "period", label: "Period", min: 2, max: 100 }] },
  { type: "macd", name: "MACD", pane: "separate", color: "#2563EB", defaults: { fast: 12, slow: 26, signal: 9 }, params: [{ key: "fast", label: "Fast", min: 2, max: 50 }, { key: "slow", label: "Slow", min: 3, max: 100 }, { key: "signal", label: "Signal", min: 2, max: 50 }] },
  { type: "stoch", name: "Stochastic", pane: "separate", color: "#7C3AED", defaults: { k: 14, d: 3 }, params: [{ key: "k", label: "%K", min: 2, max: 50 }, { key: "d", label: "%D", min: 1, max: 20 }] },
  { type: "atr", name: "ATR", pane: "separate", color: "#D97706", defaults: { period: 14 }, params: [{ key: "period", label: "Period", min: 2, max: 100 }] },
  { type: "ichimoku", name: "Ichimoku", pane: "overlay", color: "#089981", defaults: { tenkan: 9, kijun: 26, senkou: 52 }, params: [{ key: "tenkan", label: "Tenkan", min: 2, max: 50 }, { key: "kijun", label: "Kijun", min: 2, max: 80 }, { key: "senkou", label: "Senkou B", min: 2, max: 120 }] },
  { type: "supertrend", name: "SuperTrend", pane: "overlay", color: "#089981", defaults: { period: 10, mult: 3 }, params: [{ key: "period", label: "ATR", min: 2, max: 50 }, { key: "mult", label: "Mult", min: 0.5, max: 10, step: 0.1 }] },
  { type: "vp", name: "Volume Profile (visible range)", pane: "overlay", single: true, color: "#2563EB", defaults: { bins: 24 }, params: [{ key: "bins", label: "Bins", min: 8, max: 60 }] },
  { type: "obv", name: "OBV", pane: "separate", single: true, color: "#0EA5E9", defaults: {}, params: [] },
];

/** Identity used to stop exact duplicates (same type and same parameters). */
export function indicatorKey(i: Pick<IndicatorInstance, "type" | "params">): string {
  const cat = IND_CATALOG.find((c) => c.type === i.type);
  if (cat?.single) return i.type;
  const keys = Object.keys(i.params).sort();
  return `${i.type}(${keys.map((k) => `${k}=${i.params[k]}`).join(",")})`;
}

/** Drop exact duplicates, keeping the first occurrence. */
export function dedupeIndicators(items: IndicatorInstance[]): IndicatorInstance[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const k = indicatorKey(i);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** Short label like "EMA 50" or "MACD 12 26 9". */
export function indicatorLabel(i: Pick<IndicatorInstance, "type" | "params">): string {
  const cat = IND_CATALOG.find((c) => c.type === i.type);
  const base = cat?.name.replace(/ \(.*\)$/, "") ?? i.type.toUpperCase();
  const vals = (cat?.params ?? []).map((p) => i.params[p.key]).filter((v) => v !== undefined);
  return vals.length ? `${base} ${vals.join(" ")}` : base;
}

/**
 * One registry: merge the old toggle state (tv.indicators) and the old catalog list (tv.extras)
 * into a single deduplicated list. Used once on first load after the upgrade.
 */
export function migrateIndicators(legacy: unknown, extras: unknown): IndicatorInstance[] {
  const fromLegacy =
    legacy && typeof legacy === "object" && "volume" in (legacy as object)
      ? indicatorsFromLegacy({ ...DEFAULT_INDICATORS, ...(legacy as IndicatorState) })
      : indicatorsFromLegacy(DEFAULT_INDICATORS);
  const fromExtras = Array.isArray(extras) ? normalizeIndicatorItems(extras) : [];
  return dedupeIndicators([...fromLegacy, ...fromExtras]);
}

export function newIndicator(type: IndType): IndicatorInstance {
  const cat = IND_CATALOG.find((c) => c.type === type)!;
  return { id: newDrawingId(), type, visible: true, params: { ...cat.defaults }, color: cat.color };
}

export function indicatorsFromLegacy(s: IndicatorState): IndicatorInstance[] {
  const items: IndicatorInstance[] = [];
  if (s.volume) items.push(newIndicator("volume"));
  if (s.ma) {
    const i = newIndicator("sma");
    i.params.period = s.maPeriod || 20;
    items.push(i);
  }
  if (s.ema) {
    const i = newIndicator("ema");
    i.params.period = s.emaPeriod || 50;
    items.push(i);
  }
  if (s.rsi) items.push(newIndicator("rsi"));
  if (s.macd) items.push(newIndicator("macd"));
  return items;
}

export function clampParams(type: IndType, params: Record<string, number>): Record<string, number> {
  const cat = IND_CATALOG.find((c) => c.type === type);
  const out: Record<string, number> = {};
  for (const p of cat?.params ?? []) {
    const v = Number(params[p.key]);
    const d = cat!.defaults[p.key] ?? p.min;
    out[p.key] = Number.isFinite(v) ? Math.min(p.max, Math.max(p.min, v)) : d;
  }
  return out;
}

export function normalizeIndicatorItems(raw: unknown): IndicatorInstance[] {
  if (Array.isArray(raw)) {
    return (raw as unknown[])
      .map((x) => {
        if (!x || typeof x !== "object") return null;
        const o = x as Partial<IndicatorInstance>;
        if (!o.type || !IND_CATALOG.some((c) => c.type === o.type)) return null;
        const cat = IND_CATALOG.find((c) => c.type === o.type)!;
        return {
          id: typeof o.id === "string" && o.id ? o.id : newDrawingId(),
          type: o.type,
          visible: o.visible !== false,
          params: clampParams(o.type, { ...cat.defaults, ...(o.params ?? {}) }),
          color: typeof o.color === "string" ? o.color : cat.color,
        } satisfies IndicatorInstance;
      })
      .filter(Boolean) as IndicatorInstance[];
  }
  if (raw && typeof raw === "object" && "volume" in (raw as object)) {
    return indicatorsFromLegacy({ ...DEFAULT_INDICATORS, ...(raw as IndicatorState) });
  }
  return indicatorsFromLegacy(DEFAULT_INDICATORS);
}

export const CHART_TYPES: { id: ChartType; label: string }[] = [
  { id: "candles", label: "Candles" },
  { id: "hollow", label: "Hollow" },
  { id: "bars", label: "Bars" },
  { id: "line", label: "Line" },
  { id: "area", label: "Area" },
  { id: "heikin", label: "Heikin Ashi" },
];
