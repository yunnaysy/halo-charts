import type { Ticker } from "./binance";
import { DEFAULT_WATCHLIST } from "./types";

/** Keep only plausible Binance symbols, uppercase, unique, in order. */
export function normalizeWatchlist(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [...DEFAULT_WATCHLIST];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const x of raw) {
    if (typeof x !== "string") continue;
    const s = x.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (s.length < 5 || s.length > 20 || seen.has(s)) continue;
    seen.add(s);
    out.push(s);
  }
  return out;
}

/** Move one item up (-1) or down (+1); returns the same array when it can't move. */
export function moveItem<T>(list: T[], index: number, delta: -1 | 1): T[] {
  const j = index + delta;
  if (index < 0 || index >= list.length || j < 0 || j >= list.length) return list;
  const next = list.slice();
  [next[index], next[j]] = [next[j], next[index]];
  return next;
}

export const MOVER_MIN_QUOTE_VOLUME = 1_000_000;

/** Biggest 24h movers among liquid USDT pairs (thin books produce meaningless % moves). */
export function topMovers(all: Ticker[], dir: "gain" | "lose", n = 30): Ticker[] {
  const liquid = all.filter((t) => t.quoteVolume >= MOVER_MIN_QUOTE_VOLUME);
  liquid.sort((a, b) => (dir === "gain" ? b.changePct - a.changePct : a.changePct - b.changePct));
  return liquid.slice(0, n);
}

export type SortKey = "name" | "last" | "changePct" | "quoteVolume";

export function sortTickers(list: Ticker[], key: SortKey, dir: "asc" | "desc"): Ticker[] {
  const m = dir === "asc" ? 1 : -1;
  return list.slice().sort((a, b) => (key === "name" ? m * a.symbol.localeCompare(b.symbol) : m * (a[key] - b[key])));
}

export function breadth(all: Ticker[]): { up: number; down: number; flat: number } {
  let up = 0;
  let down = 0;
  let flat = 0;
  for (const t of all) {
    if (t.quoteVolume < MOVER_MIN_QUOTE_VOLUME) continue;
    if (t.changePct > 0.0001) up++;
    else if (t.changePct < -0.0001) down++;
    else flat++;
  }
  return { up, down, flat };
}
