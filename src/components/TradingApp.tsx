"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ChartView, { COLORS, type FeedStatus } from "./ChartView";
import SymbolSearch from "./SymbolSearch";
import {
  IconBell,
  IconChevron,
  IconCompare,
  IconCursor,
  IconFullscreen,
  IconFullscreenExit,
  IconFx,
  IconHLine,
  IconList,
  IconMaximize,
  IconMoon,
  IconPlus,
  IconRestore,
  IconSearch,
  IconRay,
  IconSun,
  IconTrash,
  IconTrend,
  IconX,
  Logo,
  IconFib,
} from "./Icons";
import {
  canRequestFullscreen,
  exitAppFullscreen,
  getFullscreenElement,
  requestAppFullscreen,
  setAppHeightVar,
  subscribeFullscreen,
  subscribeViewport,
  tryLockLandscape,
  tryUnlockOrientation,
} from "@/lib/fullscreen";
import { fetchTickers, splitPair, subscribe, type Candle, type Interval, type Ticker } from "@/lib/binance";
import { fmtPct, fmtPrice } from "@/lib/format";
import { load, save } from "@/lib/storage";
import {
  DEFAULT_INDICATORS,
  DEFAULT_WATCHLIST,
  EMPTY_DRAWINGS,
  INTERVALS,
  drawingsCount,
  normalizeDrawingsMap,
  removeDrawing,
  type Drawings,
  type DrawingRef,
  type IndicatorState,
  type PriceAlert,
  type Theme,
  type Tool,
} from "@/lib/types";

type SearchMode = "symbol" | "watchlist" | "compare";
interface Toast {
  id: number;
  title: string;
  body?: string;
}

const VALID_TF = new Set(INTERVALS.map((i) => i.value));

function beep() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.15, ctx.currentTime + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.5);
  } catch {
    /* audio unavailable */
  }
}

export default function TradingApp() {
  const [ready, setReady] = useState(false);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setIntervalTf] = useState<Interval>("1h");
  const [theme, setTheme] = useState<Theme>("light");
  const [indicators, setIndicators] = useState<IndicatorState>(DEFAULT_INDICATORS);
  const [watchlist, setWatchlist] = useState<string[]>(DEFAULT_WATCHLIST);
  const [alerts, setAlerts] = useState<PriceAlert[]>([]);
  const [drawingsMap, setDrawingsMap] = useState<Record<string, Drawings>>({});
  const [compare, setCompare] = useState<string | null>(null);
  const [tool, setTool] = useState<Tool>("cursor");
  const [selected, setSelected] = useState<DrawingRef | null>(null);
  const [search, setSearch] = useState<{ mode: SearchMode; query: string } | null>(null);
  const [tickers, setTickers] = useState<Record<string, Ticker>>({});
  const [status, setStatus] = useState<FeedStatus>("loading");
  const [hint, setHint] = useState<string | null>(null);
  const [toasts, setToasts] = useState<Toast[]>([]);
  const [indMenu, setIndMenu] = useState(false);
  const [sideOpen, setSideOpen] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [portalReady, setPortalReady] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(true);
  const [fsSheet, setFsSheet] = useState(false);
  const [sheetDy, setSheetDy] = useState(0);
  const [alertDraft, setAlertDraft] = useState("");
  const sheetStartY = useRef<number | null>(null);

  const appRef = useRef<HTMLDivElement>(null);
  const immersiveRef = useRef(false);
  const skipImmersivePop = useRef(false);
  const lastPriceRef = useRef<Record<string, number>>({});
  const alertsRef = useRef(alerts);
  useEffect(() => {
    alertsRef.current = alerts;
  }, [alerts]);

  /* ---------- hydrate from localStorage + URL ---------- */
  useEffect(() => {
    const url = new URLSearchParams(window.location.search);
    const urlSym = url.get("symbol")?.toUpperCase();
    const urlTf = url.get("tf") as Interval | null;
    /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration from browser-only storage */
    setSymbol(urlSym || load("tv.symbol", "BTCUSDT"));
    setIntervalTf(urlTf && VALID_TF.has(urlTf) ? urlTf : load<Interval>("tv.interval", "1h"));
    setTheme(load<Theme>("tv.theme", "light"));
    setIndicators({ ...DEFAULT_INDICATORS, ...load("tv.indicators", {}) });
    setWatchlist(load("tv.watchlist", DEFAULT_WATCHLIST));
    setAlerts(load("tv.alerts", []));
    setDrawingsMap(normalizeDrawingsMap(load("tv.drawings", {})));
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  useEffect(() => {
    if (!ready) return;
    save("tv.symbol", symbol);
    save("tv.interval", interval);
    save("tv.theme", theme);
    save("tv.indicators", indicators);
    save("tv.watchlist", watchlist);
    save("tv.alerts", alerts);
    save("tv.drawings", drawingsMap);
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("tf", interval);
    window.history.replaceState(null, "", url);
  }, [ready, symbol, interval, theme, indicators, watchlist, alerts, drawingsMap]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  /* ---------- toasts ---------- */
  const pushToast = useCallback((title: string, body?: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, title, body }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 6000);
  }, []);

  /* ---------- alerts ---------- */
  const checkPrice = useCallback(
    (sym: string, price: number) => {
      lastPriceRef.current[sym] = price;
      const hit = alertsRef.current.filter(
        (a) => a.symbol === sym && (a.direction === "above" ? price >= a.price : price <= a.price),
      );
      if (!hit.length) return;
      const ids = new Set(hit.map((a) => a.id));
      setAlerts((prev) => prev.filter((a) => !ids.has(a.id)));
      hit.forEach((a) => {
        const msg = `${a.symbol} crossed ${a.direction} ${fmtPrice(a.price)} (now ${fmtPrice(price)})`;
        pushToast("Price alert", msg);
        if ("Notification" in window && Notification.permission === "granted") {
          try {
            new Notification("Price alert", { body: msg });
          } catch {
            /* some mobile browsers disallow constructor */
          }
        }
      });
      beep();
    },
    [pushToast],
  );

  const createAlert = useCallback(
    (price: number, sym = symbol) => {
      const current = lastPriceRef.current[sym];
      if (current === undefined) {
        pushToast("Price not loaded yet", "Try again in a second.");
        return;
      }
      const a: PriceAlert = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        symbol: sym,
        price,
        direction: price >= current ? "above" : "below",
        createdAt: Date.now(),
      };
      setAlerts((prev) => [...prev, a]);
      pushToast("Alert created", `${sym} ${a.direction} ${fmtPrice(price)}`);
      if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
    },
    [symbol, pushToast],
  );

  /* ---------- live tickers for watchlist / alerts ---------- */
  const streamSymbols = useMemo(
    () => Array.from(new Set([...watchlist, ...alerts.map((a) => a.symbol), symbol])).sort(),
    [watchlist, alerts, symbol],
  );
  const streamKey = streamSymbols.join(",");

  useEffect(() => {
    if (!ready) return;
    const list = streamKey.split(",").filter(Boolean);
    let alive = true;
    const pending: Record<string, Ticker> = {};
    fetchTickers(list)
      .then((rows) => {
        if (!alive) return;
        setTickers((t) => {
          const next = { ...t };
          rows.forEach((r) => (next[r.symbol] = r));
          return next;
        });
        rows.forEach((r) => {
          if (lastPriceRef.current[r.symbol] === undefined) lastPriceRef.current[r.symbol] = r.last;
        });
      })
      .catch(() => {});
    const unsub = subscribe(`/stream?streams=${list.map((x) => `${x.toLowerCase()}@miniTicker`).join("/")}`, (m) => {
      const d = (m as { data?: { s: string; c: string; o: string; h: string; l: string; q: string } }).data;
      if (!d) return;
      const last = +d.c;
      const open = +d.o;
      pending[d.s] = {
        symbol: d.s,
        last,
        open,
        high: +d.h,
        low: +d.l,
        quoteVolume: +d.q,
        changePct: open ? ((last - open) / open) * 100 : 0,
      };
      checkPrice(d.s, last);
    });
    const flush = setInterval(() => {
      const keys = Object.keys(pending);
      if (!keys.length) return;
      const batch = { ...pending };
      keys.forEach((k) => delete pending[k]);
      setTickers((t) => ({ ...t, ...batch }));
    }, 700);
    return () => {
      alive = false;
      unsub();
      clearInterval(flush);
    };
  }, [ready, streamKey, checkPrice]);

  /* ---------- chart callbacks ---------- */
  const onLastCandle = useCallback(
    (sym: string, c: Candle) => {
      checkPrice(sym, c.close);
      const t = tickers[sym];
      const chg = t?.open ? ((c.close - t.open) / t.open) * 100 : undefined;
      document.title = `${sym} ${fmtPrice(c.close)}${chg !== undefined ? ` ${chg >= 0 ? "▲" : "▼"} ${fmtPct(chg)}` : ""} · Halo Charts`;
    },
    [checkPrice, tickers],
  );

  const drawings = drawingsMap[symbol] ?? EMPTY_DRAWINGS;
  const onDrawingsChange = useCallback((d: Drawings) => setDrawingsMap((m) => ({ ...m, [symbol]: d })), [symbol]);
  const clearDrawings = () => {
    setSelected(null);
    setDrawingsMap((m) => ({ ...m, [symbol]: { ...EMPTY_DRAWINGS } }));
  };
  const onToolDone = useCallback(() => setTool("cursor"), []);
  const onSelect = useCallback((s: DrawingRef | null) => setSelected(s), []);
  const deleteSelected = () => {
    if (!selected) return;
    onDrawingsChange(removeDrawing(drawings, selected));
    setSelected(null);
  };
  const onTrash = () => {
    if (selected) deleteSelected();
    else clearDrawings();
  };
  const hasDrawings = drawingsCount(drawings) > 0;

  /* ---------- selection ---------- */
  const openSymbol = useCallback((sym: string) => {
    setSymbol(sym);
    setTool("cursor");
    setSelected(null);
    setSideOpen(false);
  }, []);

  const onSearchSelect = (sym: string) => {
    if (!search) return;
    if (search.mode === "symbol") openSymbol(sym);
    if (search.mode === "watchlist") setWatchlist((w) => (w.includes(sym) ? w : [...w, sym]));
    if (search.mode === "compare") setCompare(sym === symbol ? null : sym);
    setSearch(null);
  };

  /* ---------- maximize + fullscreen ---------- */
  const expanded = maximized || isFullscreen || immersive;
  const phoneFs = immersive || isFullscreen;

  useEffect(() => {
    immersiveRef.current = immersive;
  }, [immersive]);

  useEffect(() => {
    setPortalReady(true);
  }, []);

  useEffect(() => {
    setAppHeightVar();
    return subscribeViewport(setAppHeightVar);
  }, []);

  useEffect(() => {
    return subscribeFullscreen(() => {
      setIsFullscreen(Boolean(getFullscreenElement()));
    });
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    const body = document.body;
    if (!immersive) {
      root.classList.remove("phone-fs");
      return;
    }
    root.classList.add("phone-fs");
    const prevOverflow = body.style.overflow;
    body.style.overflow = "hidden";
    setAppHeightVar();
    return () => {
      root.classList.remove("phone-fs");
      body.style.overflow = prevOverflow;
    };
  }, [immersive]);

  useEffect(() => {
    let t: number | undefined;
    const kick = () => {
      setAppHeightVar();
      window.dispatchEvent(new Event("resize"));
    };
    const id = requestAnimationFrame(() => {
      kick();
      t = window.setTimeout(kick, 80);
    });
    return () => {
      cancelAnimationFrame(id);
      if (t !== undefined) window.clearTimeout(t);
    };
  }, [expanded, immersive]);

  const exitImmersive = useCallback(async () => {
    skipImmersivePop.current = true;
    setImmersive(false);
    setFsSheet(false);
    setSheetDy(0);
    tryUnlockOrientation();
    await exitAppFullscreen();
    const st = history.state as { haloImmersive?: boolean } | null;
    if (st?.haloImmersive) history.back();
    queueMicrotask(() => {
      skipImmersivePop.current = false;
    });
  }, []);

  useEffect(() => {
    if (!immersive) return;
    const st = history.state as { haloImmersive?: boolean } | null;
    if (!st?.haloImmersive) history.pushState({ ...(st ?? {}), haloImmersive: true }, "");
    const onPop = () => {
      if (skipImmersivePop.current) return;
      if (!immersiveRef.current) return;
      setImmersive(false);
      tryUnlockOrientation();
      void exitAppFullscreen();
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [immersive]);

  const toggleMaximize = useCallback(() => {
    if (immersiveRef.current) return;
    setMaximized((v) => !v);
    setSideOpen(false);
  }, []);

  const toggleFullscreen = useCallback(async () => {
    if (immersiveRef.current || getFullscreenElement()) {
      await exitImmersive();
      return;
    }
    setSideOpen(false);
    setToolsOpen(true);
    setImmersive(true);
    const el = appRef.current;
    if (el && canRequestFullscreen(el)) await requestAppFullscreen(el);
    await tryLockLandscape();
  }, [exitImmersive]);

  /* ---------- keyboard shortcuts ---------- */
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      if (search || tgt.closest("input, textarea, select, [contenteditable]")) return;
      if (e.ctrlKey || e.metaKey) return;
      if (e.altKey) {
        if (e.code === "KeyF") {
          e.preventDefault();
          void toggleFullscreen();
          return;
        }
        if (e.code === "KeyM") {
          e.preventDefault();
          if (!getFullscreenElement()) toggleMaximize();
          return;
        }
        const map: Record<string, Tool> = { KeyH: "hline", KeyT: "trend", KeyA: "alert", KeyR: "ray" };
        if (map[e.code]) {
          e.preventDefault();
          setTool((t) => (t === map[e.code] ? "cursor" : map[e.code]));
        }
        return;
      }
      if ((e.key === "Delete" || e.key === "Backspace") && selected) {
        e.preventDefault();
        setDrawingsMap((m) => {
          const cur = m[symbol] ?? EMPTY_DRAWINGS;
          return { ...m, [symbol]: removeDrawing(cur, selected) };
        });
        setSelected(null);
        return;
      }
      if (e.key === "Escape") {
        if (fsSheet) {
          setFsSheet(false);
          return;
        }
        if (tool !== "cursor" || indMenu) {
          setTool("cursor");
          setIndMenu(false);
          return;
        }
        if (immersive || getFullscreenElement()) {
          void exitImmersive();
          return;
        }
        if (maximized) setMaximized(false);
        return;
      }
      const tf = INTERVALS.find((i) => i.key === e.key);
      if (tf) {
        setIntervalTf(tf.value);
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        setSearch({ mode: "symbol", query: "" });
        return;
      }
      if (/^[a-zA-Z]$/.test(e.key)) {
        e.preventDefault();
        setSearch({ mode: "symbol", query: e.key.toUpperCase() });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [search, tool, selected, symbol, indMenu, fsSheet, maximized, immersive, toggleFullscreen, toggleMaximize, exitImmersive]);

  const ticker = tickers[symbol];
  const { base, quote } = splitPair(symbol);
  const toggleInd = (k: keyof IndicatorState) => setIndicators((i) => ({ ...i, [k]: !i[k] }));
  const activeIndCount = (["volume", "ma", "ema", "rsi", "macd"] as const).filter((k) => indicators[k]).length;

  const tools: { id: Tool; label: string; icon: React.ReactNode; kbd?: string }[] = [
    { id: "cursor", label: "Crosshair", icon: <IconCursor /> },
    { id: "trend", label: "Trend line", icon: <IconTrend />, kbd: "Alt+T" },
    { id: "ray", label: "Ray", icon: <IconRay />, kbd: "Alt+R" },
    { id: "hline", label: "Horizontal line", icon: <IconHLine />, kbd: "Alt+H" },
    { id: "fib", label: "Fibonacci retracement", icon: <IconFib /> },
    { id: "alert", label: "Price alert", icon: <IconBell />, kbd: "Alt+A" },
  ];

  const symbolAlerts = alerts.filter((a) => a.symbol === symbol);
  const otherAlerts = alerts.filter((a) => a.symbol !== symbol);

  return (
    <div ref={appRef} className={`app${expanded ? " chart-expanded" : ""}${isFullscreen ? " is-fullscreen" : ""}${immersive ? " phone-fs" : ""}`}>
      {/* ---------- floating pill nav ---------- */}
      <header className="nav glass">
        <div className="brand">
          <Logo />
          <span>Halo</span>
        </div>
        <span className="nav-sep" />
        <button className="symbol-btn" onClick={() => setSearch({ mode: "symbol", query: "" })} title="Search symbol ( / )">
          <span className="coin sm">{base.slice(0, 1)}</span>
          <b>{base}</b>
          <small>{quote}</small>
          <IconSearch width={15} height={15} />
        </button>
        <div className="seg" role="tablist" aria-label="Timeframe">
          {INTERVALS.map((i) => (
            <button
              key={i.value}
              role="tab"
              aria-selected={interval === i.value}
              className={interval === i.value ? "on" : ""}
              onClick={() => setIntervalTf(i.value)}
              title={`${i.label}  (key ${i.key})`}
            >
              {i.label}
            </button>
          ))}
        </div>
        <div className="menu-anchor">
          <button className={`pill-btn ${indMenu ? "on" : ""}`} onClick={() => setIndMenu((v) => !v)}>
            <IconFx /> <span className="lbl">Indicators</span> <span className="count">{activeIndCount}</span> <IconChevron width={14} height={14} />
          </button>
          {indMenu && (
            <>
              <div className="menu-scrim" onClick={() => setIndMenu(false)} />
              <div className="menu glass">
                <Toggle label="Volume" on={indicators.volume} onClick={() => toggleInd("volume")} color="#9CA3AF" />
                <Toggle label="Moving Average" on={indicators.ma} onClick={() => toggleInd("ma")} color={COLORS.ma}>
                  <PeriodInput value={indicators.maPeriod} onChange={(v) => setIndicators((i) => ({ ...i, maPeriod: v }))} />
                </Toggle>
                <Toggle label="Exponential MA" on={indicators.ema} onClick={() => toggleInd("ema")} color={COLORS.ema}>
                  <PeriodInput value={indicators.emaPeriod} onChange={(v) => setIndicators((i) => ({ ...i, emaPeriod: v }))} />
                </Toggle>
                <Toggle label="RSI 14" on={indicators.rsi} onClick={() => toggleInd("rsi")} color={COLORS.rsi} />
                <Toggle label="MACD 12 26 9" on={indicators.macd} onClick={() => toggleInd("macd")} color={COLORS.macd} />
              </div>
            </>
          )}
        </div>
        <div className="quick-ind">
          {(
            [
              ["ma", `MA ${indicators.maPeriod}`],
              ["ema", `EMA ${indicators.emaPeriod}`],
              ["rsi", "RSI"],
              ["macd", "MACD"],
            ] as const
          ).map(([k, label]) => (
            <button key={k} className={`chip ${indicators[k] ? "on" : ""}`} onClick={() => toggleInd(k)} aria-pressed={indicators[k]}>
              {label}
            </button>
          ))}
        </div>
        <span className="nav-sep" />
        <div className="tool-row">
          {tools.map((t) => (
            <button
              key={t.id}
              className={`icon-btn ${tool === t.id ? "on" : ""}`}
              onClick={() => setTool((cur) => (cur === t.id && t.id !== "cursor" ? "cursor" : t.id))}
              title={t.kbd ? `${t.label} (${t.kbd})` : t.label}
              aria-label={t.label}
              aria-pressed={tool === t.id}
              data-testid={`tool-${t.id}`}
            >
              {t.icon}
            </button>
          ))}
          <button
            className="icon-btn"
            onClick={onTrash}
            title={selected ? "Delete selected drawing" : "Clear drawings on this symbol"}
            aria-label={selected ? "Delete selected drawing" : "Clear drawings"}
            disabled={!hasDrawings && !selected}
            data-testid="tool-clear"
          >
            <IconTrash />
          </button>
        </div>
        {compare ? (
          <span className="chip on compare-chip">
            <i style={{ background: COLORS.compare }} /> vs {compare}
            <button onClick={() => setCompare(null)} aria-label="Remove compare">
              <IconX width={13} height={13} />
            </button>
          </span>
        ) : (
          <button className="pill-btn" onClick={() => setSearch({ mode: "compare", query: "" })} title="Compare with another symbol">
            <IconCompare /> <span className="lbl">Compare</span>
          </button>
        )}
        <div className="nav-right">
          <span className={`status ${status}`} title={`Feed: ${status}`}>
            <i /> {status === "live" ? "Live" : status === "loading" ? "Loading" : status === "error" ? "Error" : "Reconnecting"}
          </span>
          <button
            className={`icon-btn ${maximized && !phoneFs ? "on" : ""}`}
            onClick={toggleMaximize}
            disabled={phoneFs}
            aria-label={maximized && !phoneFs ? "Restore layout" : "Maximize chart"}
            title={phoneFs ? "Exit fullscreen to change layout" : maximized ? "Restore layout (Alt+M)" : "Maximize chart (Alt+M)"}
            aria-pressed={maximized && !phoneFs}
          >
            {maximized && !phoneFs ? <IconRestore /> : <IconMaximize />}
          </button>
          <button
            className={`icon-btn ${phoneFs ? "on" : ""}`}
            onClick={() => void toggleFullscreen()}
            aria-label={phoneFs ? "Exit fullscreen" : "Enter fullscreen"}
            title={phoneFs ? "Exit fullscreen (Esc)" : "Fullscreen (Alt+F)"}
            aria-pressed={phoneFs}
          >
            {phoneFs ? <IconFullscreenExit /> : <IconFullscreen />}
          </button>
          <button
            className="icon-btn"
            onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))}
            aria-label="Toggle theme"
            title="Toggle theme"
          >
            {theme === "light" ? <IconMoon /> : <IconSun />}
          </button>
          <button className="icon-btn side-toggle" onClick={() => setSideOpen((v) => !v)} aria-label="Watchlist">
            <IconList />
          </button>
        </div>
      </header>

      <main className="body">
        {/* ---------- chart ---------- */}
        <section className="chart-card glass">
          <div className="chart-head">
            <div className="price-block">
              <span className="price">{fmtPrice(ticker?.last)}</span>
              <span className={`delta ${(ticker?.changePct ?? 0) >= 0 ? "up" : "down"}`}>
                {ticker ? `${fmtPrice(ticker.last - ticker.open)}  ${fmtPct(ticker.changePct)}` : "—"}
              </span>
              <span className="muted">24h</span>
            </div>
            <div className="stats">
              <span>
                <small>24h High</small>
                {fmtPrice(ticker?.high)}
              </span>
              <span>
                <small>24h Low</small>
                {fmtPrice(ticker?.low)}
              </span>
              <span>
                <small>24h Vol ({quote})</small>
                {ticker ? ticker.quoteVolume.toLocaleString("en-US", { maximumFractionDigits: 0 }) : "—"}
              </span>
            </div>
          </div>
          <div className="chart-body">
            {phoneFs && (
              <div className="fs-dock">
                <button
                  className="symbol-btn"
                  onClick={() => setSearch({ mode: "symbol", query: "" })}
                  title="Search symbol"
                  data-testid="fs-symbol"
                >
                  <span className="coin sm">{base.slice(0, 1)}</span>
                  <b>{base}</b>
                  <small>{quote}</small>
                </button>
                <div className="seg" role="tablist" aria-label="Timeframe">
                  {INTERVALS.map((i) => (
                    <button
                      key={i.value}
                      role="tab"
                      aria-selected={interval === i.value}
                      className={interval === i.value ? "on" : ""}
                      onClick={() => setIntervalTf(i.value)}
                    >
                      {i.label}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  className={`fs-dock-ind${fsSheet ? " on" : ""}`}
                  onClick={() => setFsSheet((v) => !v)}
                  aria-label="Indicators and alerts"
                  title="Indicators and alerts"
                  data-testid="fs-indicators"
                >
                  <IconFx width={16} height={16} />
                  <span className="count">{activeIndCount}</span>
                </button>
              </div>
            )}
            {ready && (
              <ChartView
                symbol={symbol}
                interval={interval}
                theme={theme}
                indicators={indicators}
                compare={compare}
                tool={tool}
                drawings={drawings}
                alerts={alerts}
                onToolDone={onToolDone}
                selected={selected}
                onSelect={onSelect}
                onDrawingsChange={onDrawingsChange}
                onCreateAlert={createAlert}
                onLastCandle={onLastCandle}
                onStatus={setStatus}
                onHint={setHint}
              />
            )}
            {status === "loading" && <div className="chart-loading">Loading {symbol}…</div>}
            {status === "error" && (
              <div className="chart-loading">Couldn’t load {symbol}. Check your connection or pick another market.</div>
            )}
            {hint && (
              <div className="hint glass">
                {hint}
                <button onClick={() => setTool("cursor")}>Cancel</button>
              </div>
            )}
          </div>
        </section>

        {/* ---------- sidebar ---------- */}
        {sideOpen && <div className="side-scrim" onClick={() => setSideOpen(false)} />}
        <aside className={`side glass ${sideOpen ? "open" : ""}`}>
          <div className="side-head">
            <h3>Watchlist</h3>
            <button className="icon-btn" onClick={() => setSearch({ mode: "watchlist", query: "" })} aria-label="Add symbol" title="Add symbol">
              <IconPlus />
            </button>
          </div>
          <div className="wl-cols">
            <span>Symbol</span>
            <span>Last</span>
            <span>Chg%</span>
          </div>
          <div className="wl">
            {watchlist.map((sym) => {
              const t = tickers[sym];
              const p = splitPair(sym);
              return (
                <div
                  key={sym}
                  className={`wl-row ${sym === symbol ? "active" : ""}`}
                  onClick={() => openSymbol(sym)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && openSymbol(sym)}
                >
                  <span className="wl-sym">
                    <span className="coin sm">{p.base.slice(0, 1)}</span>
                    <b>{p.base}</b>
                    <small>{p.quote}</small>
                  </span>
                  <span className="wl-last">{fmtPrice(t?.last)}</span>
                  <span className={`wl-chg ${(t?.changePct ?? 0) >= 0 ? "up" : "down"}`}>{fmtPct(t?.changePct)}</span>
                  <button
                    className="wl-del"
                    onClick={(e) => {
                      e.stopPropagation();
                      setWatchlist((w) => w.filter((x) => x !== sym));
                    }}
                    aria-label={`Remove ${sym}`}
                  >
                    <IconX width={13} height={13} />
                  </button>
                </div>
              );
            })}
            {!watchlist.length && <div className="empty">Your watchlist is empty. Add a symbol with +.</div>}
          </div>

          <div className="side-head alerts-head">
            <h3>Alerts</h3>
            <span className="muted">{alerts.length} active</span>
          </div>
          <form
            className="alert-form"
            onSubmit={(e) => {
              e.preventDefault();
              const v = parseFloat(alertDraft.replace(/,/g, ""));
              if (isFinite(v) && v > 0) {
                createAlert(v);
                setAlertDraft("");
              }
            }}
          >
            <input
              inputMode="decimal"
              placeholder={`${base} price, e.g. ${fmtPrice(ticker?.last)}`}
              value={alertDraft}
              onChange={(e) => setAlertDraft(e.target.value)}
            />
            <button type="submit" className="cta">
              Add
            </button>
          </form>
          <div className="alerts">
            {[...symbolAlerts, ...otherAlerts].map((a) => (
              <div key={a.id} className="alert-row">
                <IconBell width={15} height={15} />
                <span>
                  <b>{a.symbol}</b> {a.direction === "above" ? "≥" : "≤"} {fmtPrice(a.price)}
                </span>
                <button onClick={() => setAlerts((x) => x.filter((y) => y.id !== a.id))} aria-label="Delete alert">
                  <IconX width={13} height={13} />
                </button>
              </div>
            ))}
            {!alerts.length && <div className="empty small">No alerts. Use the bell tool or the field above.</div>}
          </div>
          <div className="side-foot">
            <span><kbd>1</kbd>–<kbd>6</kbd> timeframe</span>
            <span><kbd>/</kbd> search</span>
            <span><kbd>Alt</kbd>+<kbd>T</kbd>/<kbd>R</kbd>/<kbd>H</kbd>/<kbd>A</kbd> tools</span>
            <span><kbd>Alt</kbd>+<kbd>M</kbd> maximize · <kbd>Alt</kbd>+<kbd>F</kbd> fullscreen</span>
          </div>
        </aside>
      </main>

      {portalReady &&
        createPortal(
          <button
            type="button"
            className={`fs-fab${phoneFs ? " on" : ""}`}
            onClick={() => void toggleFullscreen()}
            aria-label={phoneFs ? "Exit fullscreen" : "Fullscreen chart"}
            title={phoneFs ? "Exit fullscreen" : "Fullscreen chart"}
            data-testid="fs-fab"
          >
            {phoneFs ? <IconFullscreenExit /> : <IconFullscreen />}
            <span className="fs-fab-label">{phoneFs ? "Exit" : "Fullscreen"}</span>
          </button>,
          document.body,
        )}

      {portalReady &&
        phoneFs &&
        createPortal(
          <div
            className={`fs-tools${toolsOpen ? " open" : " collapsed"}`}
            data-testid="fs-tools"
            data-has-drawings={hasDrawings ? "true" : "false"}
          >
            <button
              type="button"
              className="fs-tools-toggle"
              onClick={() => setToolsOpen((v) => !v)}
              aria-label={toolsOpen ? "Collapse drawing tools" : "Drawing tools"}
              title={toolsOpen ? "Collapse tools" : "Drawing tools"}
              data-testid="fs-tools-toggle"
            >
              {toolsOpen ? <IconChevron /> : tools.find((x) => x.id === tool)?.icon ?? <IconCursor />}
            </button>
            {toolsOpen && (
              <div className="fs-tools-list">
                {tools.map((x) => (
                  <button
                    key={x.id}
                    type="button"
                    className={tool === x.id ? "on" : ""}
                    onClick={() => setTool((cur) => (cur === x.id && x.id !== "cursor" ? "cursor" : x.id))}
                    aria-label={x.label}
                    title={x.label}
                    aria-pressed={tool === x.id}
                    data-testid={`fs-tool-${x.id}`}
                  >
                    {x.icon}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={onTrash}
                  aria-label={selected ? "Delete selected drawing" : "Clear drawings"}
                  title={selected ? "Delete selected drawing" : "Clear drawings"}
                  disabled={!hasDrawings && !selected}
                  data-testid="fs-clear"
                >
                  <IconTrash />
                </button>
              </div>
            )}
          </div>,
          document.body,
        )}

      {portalReady &&
        fsSheet &&
        createPortal(
          <div
            className="sheet-backdrop"
            onClick={() => {
              setFsSheet(false);
              setSheetDy(0);
            }}
            data-testid="fs-sheet-scrim"
          >
            <div
              className="fs-sheet"
              role="dialog"
              aria-label="Indicators and alerts"
              data-testid="fs-indicators-sheet"
              style={sheetDy ? { transform: `translateY(${sheetDy}px)` } : undefined}
              onClick={(e) => e.stopPropagation()}
            >
              <div
                className="fs-sheet-grab"
                onTouchStart={(e) => {
                  sheetStartY.current = e.touches[0].clientY;
                  setSheetDy(0);
                }}
                onTouchMove={(e) => {
                  if (sheetStartY.current == null) return;
                  setSheetDy(Math.max(0, e.touches[0].clientY - sheetStartY.current));
                }}
                onTouchEnd={() => {
                  if (sheetDy > 80) setFsSheet(false);
                  setSheetDy(0);
                  sheetStartY.current = null;
                }}
              >
                <div className="fs-sheet-handle" />
                <div className="fs-sheet-head">
                  <h3>Indicators & alerts</h3>
                  <button type="button" className="icon-btn" onClick={() => setFsSheet(false)} aria-label="Close" data-testid="fs-sheet-close">
                    <IconX />
                  </button>
                </div>
              </div>
              <div className="fs-sheet-body">
                <Toggle label="Volume" on={indicators.volume} onClick={() => toggleInd("volume")} color="#9CA3AF" />
                <Toggle label="Moving Average" on={indicators.ma} onClick={() => toggleInd("ma")} color={COLORS.ma}>
                  <PeriodInput value={indicators.maPeriod} onChange={(v) => setIndicators((i) => ({ ...i, maPeriod: v }))} />
                </Toggle>
                <Toggle label="Exponential MA" on={indicators.ema} onClick={() => toggleInd("ema")} color={COLORS.ema}>
                  <PeriodInput value={indicators.emaPeriod} onChange={(v) => setIndicators((i) => ({ ...i, emaPeriod: v }))} />
                </Toggle>
                <Toggle label="RSI 14" on={indicators.rsi} onClick={() => toggleInd("rsi")} color={COLORS.rsi} />
                <Toggle label="MACD 12 26 9" on={indicators.macd} onClick={() => toggleInd("macd")} color={COLORS.macd} />

                <div className="fs-sheet-alerts-head">
                  <h4>Price alerts</h4>
                  <span className="muted">{alerts.length} active</span>
                </div>
                <form
                  className="alert-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const v = parseFloat(alertDraft.replace(/,/g, ""));
                    if (isFinite(v) && v > 0) {
                      createAlert(v);
                      setAlertDraft("");
                    }
                  }}
                >
                  <input
                    inputMode="decimal"
                    placeholder={`${base} price, e.g. ${fmtPrice(ticker?.last)}`}
                    value={alertDraft}
                    onChange={(e) => setAlertDraft(e.target.value)}
                    aria-label="Alert price"
                  />
                  <button type="submit" className="cta">
                    Add
                  </button>
                </form>
                <div className="alerts">
                  {[...symbolAlerts, ...otherAlerts].map((a) => (
                    <div key={a.id} className="alert-row">
                      <IconBell width={15} height={15} />
                      <span>
                        <b>{a.symbol}</b> {a.direction === "above" ? "≥" : "≤"} {fmtPrice(a.price)}
                      </span>
                      <button onClick={() => setAlerts((x) => x.filter((y) => y.id !== a.id))} aria-label="Delete alert">
                        <IconX width={13} height={13} />
                      </button>
                    </div>
                  ))}
                  {!alerts.length && <div className="empty small">No alerts. Use the bell tool or the field above.</div>}
                </div>
              </div>
            </div>
          </div>,
          document.body,
        )}

      {search && (
        <SymbolSearch
          title={search.mode === "symbol" ? "Symbol search" : search.mode === "watchlist" ? "Add to watchlist" : "Compare symbol"}
          initialQuery={search.query}
          onSelect={onSearchSelect}
          onClose={() => setSearch(null)}
        />
      )}

      <div className="toasts">
        {toasts.map((t) => (
          <div key={t.id} className="toast glass">
            <b>{t.title}</b>
            {t.body && <span>{t.body}</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function Toggle({
  label,
  on,
  onClick,
  color,
  children,
}: {
  label: string;
  on: boolean;
  onClick: () => void;
  color: string;
  children?: React.ReactNode;
}) {
  return (
    <div className="toggle-row">
      <i style={{ background: color }} />
      <span>{label}</span>
      {children}
      <button className={`switch ${on ? "on" : ""}`} onClick={onClick} role="switch" aria-checked={on} aria-label={label}>
        <span />
      </button>
    </div>
  );
}

function PeriodInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  return (
    <input
      className="period"
      type="number"
      min={2}
      max={400}
      value={value}
      onChange={(e) => {
        const v = Math.round(+e.target.value);
        if (v >= 2 && v <= 400) onChange(v);
      }}
      aria-label="Period"
    />
  );
}
