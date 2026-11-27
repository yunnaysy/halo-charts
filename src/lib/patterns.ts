import type { Candle } from "./binance";

export interface SwingLevel {
  price: number;
  time: number;
  kind: "support" | "resistance";
}

export interface CandlePattern {
  time: number;
  price: number;
  name: string;
  direction: "bull" | "bear" | "neutral";
}

/** Swing high/low S/R from a lookback of `left` bars on each side. */
export function supportResistance(c: Candle[], left = 5, maxLevels = 8): SwingLevel[] {
  const swings: SwingLevel[] = [];
  for (let i = left; i < c.length - left; i++) {
    let isHigh = true;
    let isLow = true;
    for (let j = 1; j <= left; j++) {
      if (c[i].high <= c[i - j].high || c[i].high <= c[i + j].high) isHigh = false;
      if (c[i].low >= c[i - j].low || c[i].low >= c[i + j].low) isLow = false;
    }
    if (isHigh) swings.push({ price: c[i].high, time: c[i].time, kind: "resistance" });
    if (isLow) swings.push({ price: c[i].low, time: c[i].time, kind: "support" });
  }
  // Keep the most recent unique-ish levels (cluster within 0.15%)
  const recent = swings.slice(-40);
  const kept: SwingLevel[] = [];
  for (let i = recent.length - 1; i >= 0; i--) {
    const s = recent[i];
    if (kept.some((k) => Math.abs(k.price - s.price) / s.price < 0.0015)) continue;
    kept.push(s);
    if (kept.length >= maxLevels) break;
  }
  return kept.reverse();
}

function body(c: Candle) {
  return Math.abs(c.close - c.open);
}
function range(c: Candle) {
  return Math.max(c.high - c.low, 1e-12);
}
function upperWick(c: Candle) {
  return c.high - Math.max(c.open, c.close);
}
function lowerWick(c: Candle) {
  return Math.min(c.open, c.close) - c.low;
}
function bull(c: Candle) {
  return c.close >= c.open;
}

export function detectPatterns(c: Candle[]): CandlePattern[] {
  const out: CandlePattern[] = [];
  const push = (i: number, name: string, direction: CandlePattern["direction"], price?: number) => {
    out.push({ time: c[i].time, price: price ?? (direction === "bear" ? c[i].high : c[i].low), name, direction });
  };
  for (let i = 1; i < c.length; i++) {
    const a = c[i - 1];
    const b = c[i];
    const br = range(b);
    const bb = body(b);
    const ab = body(a);

    if (bb / br < 0.12) push(i, "Doji", "neutral", b.close);

    if (lowerWick(b) > bb * 2 && upperWick(b) < bb * 0.5 && b.close > b.open) push(i, "Hammer", "bull");
    if (upperWick(b) > bb * 2 && lowerWick(b) < bb * 0.5 && b.close < b.open) push(i, "Shooting Star", "bear");

    if (i >= 1 && !bull(a) && bull(b) && b.open <= a.close && b.close >= a.open && bb > ab * 0.9) push(i, "Bull Engulf", "bull");
    if (i >= 1 && bull(a) && !bull(b) && b.open >= a.close && b.close <= a.open && bb > ab * 0.9) push(i, "Bear Engulf", "bear");

    if (i >= 2) {
      const z = c[i - 2];
      if (!bull(z) && body(a) / range(a) < 0.35 && bull(b) && b.close > (z.open + z.close) / 2) push(i, "Morning Star", "bull");
      if (bull(z) && body(a) / range(a) < 0.35 && !bull(b) && b.close < (z.open + z.close) / 2) push(i, "Evening Star", "bear");
    }

    if (ab > 0 && bb < ab * 0.5 && b.high < a.high && b.low > a.low) {
      push(i, "Harami", bull(a) ? "bear" : "bull");
    }
  }
  return out.slice(-80);
}
