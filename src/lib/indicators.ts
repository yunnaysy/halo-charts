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


export function wma(c: Candle[], period: number): Point[] {
  const out: Point[] = [];
  const denom = (period * (period + 1)) / 2;
  for (let i = period - 1; i < c.length; i++) {
    let sum = 0;
    for (let j = 0; j < period; j++) sum += c[i - period + 1 + j].close * (j + 1);
    out.push({ time: c[i].time, value: sum / denom });
  }
  return out;
}

export interface BbResult {
  mid: Point[];
  upper: Point[];
  lower: Point[];
}

export function bollinger(c: Candle[], period = 20, mult = 2): BbResult {
  const mid = sma(c, period);
  const upper: Point[] = [];
  const lower: Point[] = [];
  for (const m of mid) {
    const i = c.findIndex((x) => x.time === m.time);
    if (i < period - 1) continue;
    let varSum = 0;
    for (let j = i - period + 1; j <= i; j++) {
      const d = c[j].close - m.value;
      varSum += d * d;
    }
    const sd = Math.sqrt(varSum / period);
    upper.push({ time: m.time, value: m.value + sd * mult });
    lower.push({ time: m.time, value: m.value - sd * mult });
  }
  return { mid, upper, lower };
}

export function vwap(c: Candle[]): Point[] {
  const out: Point[] = [];
  let pv = 0;
  let vol = 0;
  let day = -1;
  for (const x of c) {
    const d = Math.floor((x.time + 0) / 86400);
    if (d !== day) {
      day = d;
      pv = 0;
      vol = 0;
    }
    const typ = (x.high + x.low + x.close) / 3;
    pv += typ * x.volume;
    vol += x.volume;
    if (vol > 0) out.push({ time: x.time, value: pv / vol });
  }
  return out;
}

export interface StochResult {
  k: Point[];
  d: Point[];
}

export function stochastic(c: Candle[], kPeriod = 14, dPeriod = 3): StochResult {
  const kRaw: Point[] = [];
  for (let i = kPeriod - 1; i < c.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      hi = Math.max(hi, c[j].high);
      lo = Math.min(lo, c[j].low);
    }
    const k = hi === lo ? 50 : ((c[i].close - lo) / (hi - lo)) * 100;
    kRaw.push({ time: c[i].time, value: k });
  }
  const d: Point[] = [];
  for (let i = dPeriod - 1; i < kRaw.length; i++) {
    let s = 0;
    for (let j = 0; j < dPeriod; j++) s += kRaw[i - dPeriod + 1 + j].value;
    d.push({ time: kRaw[i].time, value: s / dPeriod });
  }
  return { k: kRaw, d };
}

function trueRange(c: Candle[], i: number): number {
  if (i === 0) return c[0].high - c[0].low;
  return Math.max(c[i].high - c[i].low, Math.abs(c[i].high - c[i - 1].close), Math.abs(c[i].low - c[i - 1].close));
}

export function atr(c: Candle[], period = 14): Point[] {
  const out: Point[] = [];
  if (c.length <= period) return out;
  let v = 0;
  for (let i = 1; i <= period; i++) v += trueRange(c, i);
  v /= period;
  out.push({ time: c[period].time, value: v });
  for (let i = period + 1; i < c.length; i++) {
    v = (v * (period - 1) + trueRange(c, i)) / period;
    out.push({ time: c[i].time, value: v });
  }
  return out;
}

export interface IchimokuResult {
  tenkan: Point[];
  kijun: Point[];
  spanA: Point[];
  spanB: Point[];
  chikou: Point[];
}

function midHighLow(c: Candle[], i: number, period: number): number | null {
  if (i < period - 1) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let j = i - period + 1; j <= i; j++) {
    hi = Math.max(hi, c[j].high);
    lo = Math.min(lo, c[j].low);
  }
  return (hi + lo) / 2;
}

export function ichimoku(c: Candle[], tenkanP = 9, kijunP = 26, senkouP = 52): IchimokuResult {
  const tenkan: Point[] = [];
  const kijun: Point[] = [];
  const spanA: Point[] = [];
  const spanB: Point[] = [];
  const chikou: Point[] = [];
  const shift = kijunP;
  for (let i = 0; i < c.length; i++) {
    const t = midHighLow(c, i, tenkanP);
    const k = midHighLow(c, i, kijunP);
    if (t !== null) tenkan.push({ time: c[i].time, value: t });
    if (k !== null) kijun.push({ time: c[i].time, value: k });
    if (t !== null && k !== null && i + shift < c.length) {
      spanA.push({ time: c[i + shift].time, value: (t + k) / 2 });
    }
    const b = midHighLow(c, i, senkouP);
    if (b !== null && i + shift < c.length) spanB.push({ time: c[i + shift].time, value: b });
    if (i - shift >= 0) chikou.push({ time: c[i - shift].time, value: c[i].close });
  }
  return { tenkan, kijun, spanA, spanB, chikou };
}

export interface SuperTrendResult {
  line: Point[];
  dir: Point[];
}

export function supertrend(c: Candle[], period = 10, mult = 3): SuperTrendResult {
  const a = atr(c, period);
  const line: Point[] = [];
  const dir: Point[] = [];
  if (!a.length) return { line, dir };
  const atrAt = new Map(a.map((p) => [p.time, p.value]));
  let prev = 0;
  let prevDir = 1;
  for (let i = 0; i < c.length; i++) {
    const av = atrAt.get(c[i].time);
    if (av === undefined) continue;
    const mid = (c[i].high + c[i].low) / 2;
    const upper = mid + mult * av;
    const lower = mid - mult * av;
    let d = prevDir;
    if (prev) {
      if (c[i].close > prev && prevDir < 0) d = 1;
      else if (c[i].close < prev && prevDir > 0) d = -1;
      else d = prevDir;
    }
    const val = d > 0 ? lower : upper;
    prev = val;
    prevDir = d;
    line.push({ time: c[i].time, value: val });
    dir.push({ time: c[i].time, value: d });
  }
  return { line, dir };
}

export function obv(c: Candle[]): Point[] {
  const out: Point[] = [];
  let v = 0;
  for (let i = 0; i < c.length; i++) {
    if (i > 0) {
      if (c[i].close > c[i - 1].close) v += c[i].volume;
      else if (c[i].close < c[i - 1].close) v -= c[i].volume;
    }
    out.push({ time: c[i].time, value: v });
  }
  return out;
}

export interface VpBin {
  price: number;
  volume: number;
  buy: number;
}

export function volumeProfile(c: Candle[], bins = 24): VpBin[] {
  if (!c.length) return [];
  let lo = Infinity;
  let hi = -Infinity;
  for (const x of c) {
    lo = Math.min(lo, x.low);
    hi = Math.max(hi, x.high);
  }
  if (!Number.isFinite(lo) || hi <= lo) return [];
  const step = (hi - lo) / bins;
  const out: VpBin[] = Array.from({ length: bins }, (_, i) => ({ price: lo + (i + 0.5) * step, volume: 0, buy: 0 }));
  for (const x of c) {
    const typ = (x.high + x.low + x.close) / 3;
    let i = Math.floor((typ - lo) / step);
    if (i < 0) i = 0;
    if (i >= bins) i = bins - 1;
    out[i].volume += x.volume;
    if (x.close >= x.open) out[i].buy += x.volume;
  }
  return out;
}

export function heikinAshi(c: Candle[]): Candle[] {
  if (!c.length) return [];
  const out: Candle[] = [];
  let prev: Candle | null = null;
  for (const x of c) {
    const close = (x.open + x.high + x.low + x.close) / 4;
    const open = prev ? (prev.open + prev.close) / 2 : (x.open + x.close) / 2;
    const ha: Candle = {
      time: x.time,
      open,
      close,
      high: Math.max(x.high, open, close),
      low: Math.min(x.low, open, close),
      volume: x.volume,
    };
    out.push(ha);
    prev = ha;
  }
  return out;
}
