import type { Interval } from "./binance";

export type Theme = "light" | "dark";
export type Tool = "cursor" | "hline" | "trend" | "alert";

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

export interface TrendLine {
  t1: number;
  p1: number;
  t2: number;
  p2: number;
}

export interface Drawings {
  hlines: number[];
  trends: TrendLine[];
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
