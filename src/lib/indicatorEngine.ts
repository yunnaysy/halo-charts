/**
 * Single indicator engine. Every indicator on the chart is an IndicatorInstance from one registry
 * (IND_CATALOG in types.ts); this module turns an instance + candles into plot outputs.
 * ChartView owns the series lifecycle; nothing else computes indicator data.
 */
import type { Candle } from "./binance";
import {
  atr,
  bollinger,
  ema,
  ichimoku,
  macd,
  obv,
  rsi,
  sma,
  stochastic,
  supertrend,
  vwap,
  wma,
  type Point,
} from "./indicators";
import { IND_CATALOG, indicatorLabel, type IndicatorInstance } from "./types";

export type PlotStyle = "line" | "hist" | "volume";

export interface PlotPoint {
  time: number;
  value: number;
  color?: string;
}

export interface PlotOutput {
  key: string;
  title: string;
  style: PlotStyle;
  color: string;
  width?: number;
  data: PlotPoint[];
}

const UP = "#089981";
const DOWN = "#F23645";

const pts = (p: Point[]): PlotPoint[] => p.map((x) => ({ time: x.time, value: x.value }));

function fade(hex: string, alpha: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return hex;
  const n = parseInt(m[1], 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${alpha})`;
}

const histColor = (v: number, prev: number | undefined) => {
  const rising = prev === undefined || v >= prev;
  if (v >= 0) return rising ? "rgba(8,153,129,0.75)" : "rgba(8,153,129,0.35)";
  return rising ? "rgba(242,54,69,0.35)" : "rgba(242,54,69,0.75)";
};

export function isSeparatePane(type: IndicatorInstance["type"]): boolean {
  return IND_CATALOG.find((c) => c.type === type)?.pane === "separate";
}

/** Horizontal guide levels drawn in a separate pane (e.g. RSI 70/30). */
export function guideLevels(type: IndicatorInstance["type"]): number[] {
  if (type === "rsi") return [70, 30];
  if (type === "stoch") return [80, 20];
  return [];
}

/** Value precision for a pane, given the instrument's price precision. */
export function panePrecision(type: IndicatorInstance["type"], pricePrecision: number): number | "volume" {
  if (type === "volume" || type === "obv") return "volume";
  if (type === "rsi" || type === "stoch") return 2;
  if (type === "macd" || type === "atr") return Math.max(2, pricePrecision);
  return pricePrecision;
}

/**
 * Compute the plots for one indicator. The number and order of outputs depends only on the type,
 * so ChartView can create series once and just push data on every recompute.
 */
export function computeIndicator(inst: IndicatorInstance, c: Candle[]): PlotOutput[] {
  const p = inst.params;
  const col = inst.color;
  switch (inst.type) {
    case "volume":
      return [
        {
          key: "vol",
          title: "Vol",
          style: "volume",
          color: "#9CA3AF",
          data: c.map((x) => ({
            time: x.time,
            value: x.volume,
            color: x.close >= x.open ? "rgba(8,153,129,0.45)" : "rgba(242,54,69,0.45)",
          })),
        },
      ];
    case "sma":
      return [{ key: "sma", title: indicatorLabel(inst), style: "line", color: col, data: pts(sma(c, p.period || 20)) }];
    case "ema":
      return [{ key: "ema", title: indicatorLabel(inst), style: "line", color: col, data: pts(ema(c, p.period || 50)) }];
    case "wma":
      return [{ key: "wma", title: indicatorLabel(inst), style: "line", color: col, data: pts(wma(c, p.period || 20)) }];
    case "vwap":
      return [{ key: "vwap", title: "VWAP", style: "line", color: col, data: pts(vwap(c)) }];
    case "bb": {
      const b = bollinger(c, p.period || 20, p.mult || 2);
      return [
        { key: "basis", title: "Basis", style: "line", color: col, width: 1, data: pts(b.mid) },
        { key: "upper", title: "Upper", style: "line", color: fade(col, 0.7), width: 1, data: pts(b.upper) },
        { key: "lower", title: "Lower", style: "line", color: fade(col, 0.7), width: 1, data: pts(b.lower) },
      ];
    }
    case "rsi":
      return [{ key: "rsi", title: indicatorLabel(inst), style: "line", color: col, data: pts(rsi(c, p.period || 14)) }];
    case "macd": {
      const m = macd(c, p.fast || 12, p.slow || 26, p.signal || 9);
      return [
        {
          key: "hist",
          title: "Hist",
          style: "hist",
          color: UP,
          data: m.hist.map((x, i) => ({ time: x.time, value: x.value, color: histColor(x.value, m.hist[i - 1]?.value) })),
        },
        { key: "macd", title: "MACD", style: "line", color: col, data: pts(m.macd) },
        { key: "signal", title: "Signal", style: "line", color: "#E11D48", data: pts(m.signal) },
      ];
    }
    case "stoch": {
      const st = stochastic(c, p.k || 14, p.d || 3);
      return [
        { key: "k", title: "%K", style: "line", color: col, data: pts(st.k) },
        { key: "d", title: "%D", style: "line", color: "#E11D48", data: pts(st.d) },
      ];
    }
    case "atr":
      return [{ key: "atr", title: indicatorLabel(inst), style: "line", color: col, data: pts(atr(c, p.period || 14)) }];
    case "obv":
      return [{ key: "obv", title: "OBV", style: "line", color: col, data: pts(obv(c)) }];
    case "ichimoku": {
      const ic = ichimoku(c, p.tenkan || 9, p.kijun || 26, p.senkou || 52);
      return [
        { key: "tenkan", title: "Tenkan", style: "line", color: "#2563EB", width: 1, data: pts(ic.tenkan) },
        { key: "kijun", title: "Kijun", style: "line", color: "#E11D48", width: 1, data: pts(ic.kijun) },
        { key: "spanA", title: "Span A", style: "line", color: "rgba(8,153,129,0.8)", width: 1, data: pts(ic.spanA) },
        { key: "spanB", title: "Span B", style: "line", color: "rgba(242,54,69,0.8)", width: 1, data: pts(ic.spanB) },
        { key: "chikou", title: "Chikou", style: "line", color: "#6B6A68", width: 1, data: pts(ic.chikou) },
      ];
    }
    case "supertrend": {
      const st = supertrend(c, p.period || 10, p.mult || 3);
      const dirAt = new Map(st.dir.map((d) => [d.time, d.value]));
      return [
        {
          key: "st",
          title: indicatorLabel(inst),
          style: "line",
          color: UP,
          data: st.line.map((x) => ({ time: x.time, value: x.value, color: (dirAt.get(x.time) ?? 1) > 0 ? UP : DOWN })),
        },
      ];
    }
    case "vp":
      // Drawn by VolumeProfilePrimitive from the visible range; no series.
      return [];
    default:
      return [];
  }
}

/** Binary search for the value of a plot at a bar time. */
export function plotValueAt(data: PlotPoint[], time: number): number | undefined {
  let lo = 0;
  let hi = data.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = data[mid].time;
    if (t === time) return data[mid].value;
    if (t < time) lo = mid + 1;
    else hi = mid - 1;
  }
  return undefined;
}
