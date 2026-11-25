import type { Candle } from "./binance";

export interface Point {
  time: number;
  value: number;
}

export function sma(c: Candle[], period: number): Point[] {
  const out: Point[] = [];
  let sum = 0;
  for (let i = 0; i < c.length; i++) {
    sum += c[i].close;
    if (i >= period) sum -= c[i - period].close;
    if (i >= period - 1) out.push({ time: c[i].time, value: sum / period });
  }
  return out;
}

function emaValues(values: number[], period: number): (number | null)[] {
  const k = 2 / (period + 1);
  const out: (number | null)[] = new Array(values.length).fill(null);
  if (values.length < period) return out;
  let prev = 0;
  for (let i = 0; i < period; i++) prev += values[i];
  prev /= period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = values[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function ema(c: Candle[], period: number): Point[] {
  const v = emaValues(c.map((x) => x.close), period);
  const out: Point[] = [];
  v.forEach((val, i) => val !== null && out.push({ time: c[i].time, value: val }));
  return out;
}

/** RSI with Wilder smoothing. */
export function rsi(c: Candle[], period = 14): Point[] {
  const out: Point[] = [];
  if (c.length <= period) return out;
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = c[i].close - c[i - 1].close;
    if (d >= 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  const val = () => (loss === 0 ? 100 : 100 - 100 / (1 + gain / loss));
  out.push({ time: c[period].time, value: val() });
  for (let i = period + 1; i < c.length; i++) {
    const d = c[i].close - c[i - 1].close;
    gain = (gain * (period - 1) + Math.max(d, 0)) / period;
    loss = (loss * (period - 1) + Math.max(-d, 0)) / period;
    out.push({ time: c[i].time, value: val() });
  }
  return out;
}

export interface MacdResult {
  macd: Point[];
  signal: Point[];
  hist: Point[];
}

export function macd(c: Candle[], fast = 12, slow = 26, signalP = 9): MacdResult {
  const closes = c.map((x) => x.close);
  const f = emaValues(closes, fast);
  const s = emaValues(closes, slow);
  const line: Point[] = [];
  for (let i = 0; i < c.length; i++) {
    const a = f[i];
    const b = s[i];
    if (a !== null && b !== null) line.push({ time: c[i].time, value: a - b });
  }
  const sig = emaValues(line.map((p) => p.value), signalP);
  const signal: Point[] = [];
  const hist: Point[] = [];
  line.forEach((p, i) => {
    const sv = sig[i];
    if (sv !== null) {
      signal.push({ time: p.time, value: sv });
      hist.push({ time: p.time, value: p.value - sv });
    }
  });
  return { macd: line, signal, hist };
}
