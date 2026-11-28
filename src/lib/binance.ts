// Binance public market-data helpers (no API key required).
// data-api.binance.vision / data-stream.binance.vision are Binance's market-data-only
// mirrors and work from regions where api.binance.com is geo-restricted.

export type Interval =
  | "1m"
  | "3m"
  | "5m"
  | "15m"
  | "30m"
  | "1h"
  | "2h"
  | "4h"
  | "6h"
  | "8h"
  | "12h"
  | "1d"
  | "3d"
  | "1w"
  | "1M";

export const BAR_SECONDS: Record<Interval, number> = {
  "1m": 60,
  "3m": 180,
  "5m": 300,
  "15m": 900,
  "30m": 1800,
  "1h": 3600,
  "2h": 7200,
  "4h": 14400,
  "6h": 21600,
  "8h": 28800,
  "12h": 43200,
  "1d": 86400,
  "3d": 259200,
  "1w": 604800,
  "1M": 2592000,
};

export interface Candle {
  time: number; // unix seconds (bar open time)
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface Ticker {
  symbol: string;
  last: number;
  open: number;
  high: number;
  low: number;
  quoteVolume: number;
  changePct: number;
}

export interface SymbolInfo {
  symbol: string;
  base: string;
  quote: string;
  quoteVolume: number;
}

const REST_HOSTS = ["https://data-api.binance.vision", "https://api.binance.com"];
const WS_HOSTS = ["wss://data-stream.binance.vision", "wss://stream.binance.com:9443"];

let restIdx = 0;
let wsIdx = 0;

async function getJSON<T>(path: string, signal?: AbortSignal): Promise<T> {
  let lastErr: unknown;
  for (let i = 0; i < REST_HOSTS.length; i++) {
    const idx = (restIdx + i) % REST_HOSTS.length;
    try {
      const res = await fetch(REST_HOSTS[idx] + path, { signal });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      restIdx = idx;
      return (await res.json()) as T;
    } catch (e) {
      if ((e as Error).name === "AbortError") throw e;
      lastErr = e;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error("Network error");
}

type RawKline = [number, string, string, string, string, string, ...unknown[]];

const toCandle = (k: RawKline): Candle => ({
  time: Math.floor(k[0] / 1000),
  open: +k[1],
  high: +k[2],
  low: +k[3],
  close: +k[4],
  volume: +k[5],
});

export async function fetchKlines(
  symbol: string,
  interval: Interval,
  opts: { limit?: number; endTime?: number; signal?: AbortSignal } = {},
): Promise<Candle[]> {
  const q = new URLSearchParams({ symbol, interval, limit: String(opts.limit ?? 1000) });
  if (opts.endTime) q.set("endTime", String(opts.endTime));
  const raw = await getJSON<RawKline[]>(`/api/v3/klines?${q}`, opts.signal);
  return raw.map(toCandle);
}

const QUOTES = ["USDT", "USDC", "FDUSD", "TUSD", "BTC", "ETH", "BNB", "EUR", "TRY", "BRL", "JPY", "IDR", "DAI"];

function splitSymbol(s: string): { base: string; quote: string } {
  for (const q of QUOTES) if (s.endsWith(q) && s.length > q.length) return { base: s.slice(0, -q.length), quote: q };
  return { base: s, quote: "" };
}

let symbolCache: Promise<SymbolInfo[]> | null = null;

export function fetchSymbols(): Promise<SymbolInfo[]> {
  if (!symbolCache) {
    symbolCache = getJSON<Array<{ symbol: string; quoteVolume: string; count: number }>>("/api/v3/ticker/24hr?type=MINI")
      .then((rows) =>
        rows
          .filter((r) => r.count > 0 && +r.quoteVolume > 0)
          .map((r) => ({ symbol: r.symbol, ...splitSymbol(r.symbol), quoteVolume: +r.quoteVolume }))
          .sort((a, b) => {
            const au = a.quote === "USDT" ? 1 : 0;
            const bu = b.quote === "USDT" ? 1 : 0;
            return bu - au || b.quoteVolume - a.quoteVolume;
          }),
      )
      .catch((e) => {
        symbolCache = null;
        throw e;
      });
  }
  return symbolCache;
}

export async function fetchTickers(symbols: string[]): Promise<Ticker[]> {
  if (!symbols.length) return [];
  const q = encodeURIComponent(JSON.stringify(symbols));
  const rows = await getJSON<
    Array<{ symbol: string; lastPrice: string; openPrice: string; highPrice: string; lowPrice: string; quoteVolume: string }>
  >(`/api/v3/ticker/24hr?type=MINI&symbols=${q}`);
  return rows.map((r) => {
    const last = +r.lastPrice;
    const open = +r.openPrice;
    return {
      symbol: r.symbol,
      last,
      open,
      high: +r.highPrice,
      low: +r.lowPrice,
      quoteVolume: +r.quoteVolume,
      changePct: open ? ((last - open) / open) * 100 : 0,
    };
  });
}

/**
 * Resilient WebSocket subscription with host fallback and exponential backoff.
 * Returns an unsubscribe function.
 */
export function subscribe(
  path: string,
  onMessage: (data: unknown) => void,
  onStatus?: (s: "connecting" | "live" | "offline") => void,
): () => void {
  let ws: WebSocket | null = null;
  let closed = false;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const connect = () => {
    if (closed) return;
    onStatus?.("connecting");
    const host = WS_HOSTS[wsIdx % WS_HOSTS.length];
    ws = new WebSocket(host + path);
    ws.onopen = () => {
      attempt = 0;
      onStatus?.("live");
    };
    ws.onmessage = (ev) => {
      try {
        onMessage(JSON.parse(ev.data as string));
      } catch {
        /* ignore malformed frames */
      }
    };
    ws.onclose = () => {
      if (closed) return;
      onStatus?.("offline");
      attempt++;
      if (attempt % 2 === 0) wsIdx++;
      timer = setTimeout(connect, Math.min(15000, 500 * 2 ** attempt));
    };
    ws.onerror = () => ws?.close();
  };
  connect();
  return () => {
    closed = true;
    clearTimeout(timer);
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      ws.close();
    }
  };
}

export function klineStreamPath(symbol: string, interval: Interval) {
  return `/ws/${symbol.toLowerCase()}@kline_${interval}`;
}

export interface KlineMsg {
  e: "kline";
  k: { t: number; o: string; h: string; l: string; c: string; v: string; x: boolean };
}

export function parseKlineMsg(m: unknown): Candle | null {
  const msg = m as KlineMsg;
  if (!msg || msg.e !== "kline") return null;
  const k = msg.k;
  return { time: Math.floor(k.t / 1000), open: +k.o, high: +k.h, low: +k.l, close: +k.c, volume: +k.v };
}

export function splitPair(symbol: string) {
  return splitSymbol(symbol);
}

/** Exchange trading rules for one symbol (from /api/v3/exchangeInfo filters). */
export interface SymbolFilters {
  symbol: string;
  tickSize: number;
  stepSize: number;
  minQty: number;
  minNotional: number;
  /** Decimal places implied by tickSize. */
  pricePrecision: number;
  /** Decimal places implied by stepSize. */
  qtyPrecision: number;
}

/** Number of decimals in a filter step like "0.00010000" -> 4. */
export function stepDecimals(step: string | number): number {
  const s = typeof step === "number" ? step.toFixed(12) : step;
  const [, frac = ""] = s.split(".");
  const trimmed = frac.replace(/0+$/, "");
  return trimmed.length;
}

const filterCache = new Map<string, SymbolFilters>();
const filterInflight = new Map<string, Promise<SymbolFilters | null>>();

export function cachedSymbolFilters(symbol: string): SymbolFilters | null {
  return filterCache.get(symbol.toUpperCase()) ?? null;
}

export async function fetchSymbolFilters(symbol: string): Promise<SymbolFilters | null> {
  const sym = symbol.toUpperCase();
  const hit = filterCache.get(sym);
  if (hit) return hit;
  const pending = filterInflight.get(sym);
  if (pending) return pending;
  const job = (async () => {
    try {
      const raw = await getJSON<{
        symbols?: { symbol: string; filters: { filterType: string; [k: string]: unknown }[] }[];
      }>(`/api/v3/exchangeInfo?symbol=${encodeURIComponent(sym)}`);
      const s = raw.symbols?.find((x) => x.symbol === sym);
      if (!s) return null;
      const f = (t: string) => s.filters.find((x) => x.filterType === t);
      const price = f("PRICE_FILTER");
      const lot = f("LOT_SIZE");
      const notional = f("NOTIONAL") ?? f("MIN_NOTIONAL");
      const tickStr = String(price?.tickSize ?? "0.01");
      const stepStr = String(lot?.stepSize ?? "0.00001");
      const out: SymbolFilters = {
        symbol: sym,
        tickSize: parseFloat(tickStr) || 0.01,
        stepSize: parseFloat(stepStr) || 0.00001,
        minQty: parseFloat(String(lot?.minQty ?? "0")) || 0,
        minNotional: parseFloat(String(notional?.minNotional ?? "0")) || 0,
        pricePrecision: stepDecimals(tickStr),
        qtyPrecision: stepDecimals(stepStr),
      };
      filterCache.set(sym, out);
      return out;
    } catch {
      return null;
    } finally {
      filterInflight.delete(sym);
    }
  })();
  filterInflight.set(sym, job);
  return job;
}

/** Round a price to the exchange tick (nearest). */
export function roundToTick(price: number, tick: number): number {
  if (!(tick > 0) || !Number.isFinite(price)) return price;
  const d = stepDecimals(tick);
  return Number((Math.round(price / tick) * tick).toFixed(d));
}

/** Floor a quantity to the exchange lot step (never rounds up the risk). */
export function floorToStep(qty: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(qty)) return qty;
  const d = stepDecimals(step);
  return Number((Math.floor(qty / step + 1e-9) * step).toFixed(d));
}

/* ---------------- Markets screen helpers ---------------- */

const rowToTicker = (r: { symbol: string; lastPrice: string; openPrice: string; highPrice: string; lowPrice: string; quoteVolume: string }): Ticker => {
  const last = +r.lastPrice;
  const open = +r.openPrice;
  return {
    symbol: r.symbol,
    last,
    open,
    high: +r.highPrice,
    low: +r.lowPrice,
    quoteVolume: +r.quoteVolume,
    changePct: open ? ((last - open) / open) * 100 : 0,
  };
};

/** 24h stats for every actively traded USDT pair (one REST call, public, no key). */
export async function fetchAllUsdtTickers(signal?: AbortSignal): Promise<Ticker[]> {
  const rows = await getJSON<
    Array<{ symbol: string; lastPrice: string; openPrice: string; highPrice: string; lowPrice: string; quoteVolume: string; count: number }>
  >("/api/v3/ticker/24hr?type=MINI", signal);
  return rows
    .filter((r) => r.symbol.endsWith("USDT") && r.symbol.length > 4 && r.count > 0 && +r.quoteVolume > 0 && +r.lastPrice > 0)
    .map(rowToTicker);
}

/** Parse one `<symbol>@miniTicker` combined-stream frame. */
export function parseMiniTickerMsg(m: unknown): Ticker | null {
  const d = (m as { data?: { s: string; c: string; o: string; h: string; l: string; q: string } })?.data;
  if (!d || !d.s) return null;
  const last = +d.c;
  const open = +d.o;
  return { symbol: d.s, last, open, high: +d.h, low: +d.l, quoteVolume: +d.q, changePct: open ? ((last - open) / open) * 100 : 0 };
}

const sparkCache = new Map<string, { at: number; closes: number[] }>();
const sparkInflight = new Map<string, Promise<number[]>>();
const sparkQueue: Array<() => void> = [];
let sparkActive = 0;
const SPARK_TTL = 5 * 60 * 1000;

function pumpSpark() {
  while (sparkActive < 5 && sparkQueue.length) {
    sparkActive++;
    sparkQueue.shift()!();
  }
}

export function cachedSparkline(symbol: string): number[] | null {
  const hit = sparkCache.get(symbol);
  return hit && Date.now() - hit.at < SPARK_TTL ? hit.closes : null;
}

/** Last 24h of 15m closes for a mini chart. Cached, de-duplicated, max 5 requests in flight. */
export function fetchSparkline(symbol: string): Promise<number[]> {
  const hit = cachedSparkline(symbol);
  if (hit) return Promise.resolve(hit);
  const pending = sparkInflight.get(symbol);
  if (pending) return pending;
  const job = new Promise<number[]>((resolve, reject) => {
    sparkQueue.push(() => {
      getJSON<RawKline[]>(`/api/v3/klines?symbol=${encodeURIComponent(symbol)}&interval=15m&limit=96`)
        .then((raw) => {
          const closes = raw.map((k) => +k[4]);
          sparkCache.set(symbol, { at: Date.now(), closes });
          resolve(closes);
        })
        .catch(reject)
        .finally(() => {
          sparkActive--;
          sparkInflight.delete(symbol);
          pumpSpark();
        });
    });
    pumpSpark();
  });
  sparkInflight.set(symbol, job);
  return job;
}
