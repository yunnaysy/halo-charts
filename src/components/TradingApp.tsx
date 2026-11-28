"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import ChartView, { COLORS, type FeedStatus } from "./ChartView";
import SymbolSearch from "./SymbolSearch";
import PositionsPanel, { openFromShape } from "./PositionsPanel";
import IndicatorPanel from "./IndicatorPanel";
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
  IconMarkets,
  IconPortfolio,
  IconSidebar,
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
  IconLong,
  IconShort,
  IconChannel,
  IconRect,
  IconArrowTool,
  IconText,
  IconMeasure,
  IconBrush,
  IconFibExt,
  IconMagnet,
  IconUndo,
  IconRedo,
  IconCamera,
  IconPlay,
  IconPause,
  IconLayout,
  IconLock,
  IconEye,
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
import {
  fetchSymbolFilters,
  fetchTickers,
  splitPair,
  subscribe,
  type Candle,
  type Interval,
  type SymbolFilters,
  type Ticker,
} from "@/lib/binance";
import { DEFAULT_PAPER, normalizePaper, settlePaper, type PaperState } from "@/lib/paper";
import { fmtPct, fmtPrice } from "@/lib/format";
import { load, save } from "@/lib/storage";
import {
  ALL_INTERVALS,
  CHART_TYPES,
  DEFAULT_STYLE,
  FIB_EXT_LEVELS,
  FIB_LEVELS,
  DEFAULT_WATCHLIST,
  DRAW_COLORS,
  EMPTY_DRAWINGS,
  EXTRA_INTERVALS,
  INTERVALS,
  dedupeIndicators,
  drawingsCount,
  migrateIndicators,
  normalizeDrawings,
  normalizeDrawingsMap,
  normalizeIndicatorItems,
  parseFibLevels,
  patchDrawingStyle,
  removeDrawing,
  type ChartType,
  type Drawings,
  type DrawingRef,
  type DrawStyle,
  type IndicatorInstance,
  type LayoutMode,
  type PriceAlert,
  type ScaleMode,
  type Theme,
  type Tool,
} from "@/lib/types";

type SearchMode = "symbol" | "watchlist" | "compare";
interface Toast {
  id: number;
  title: string;
  body?: string;
}

const VALID_TF = new Set(ALL_INTERVALS.map((i) => i.value));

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

export default function TradingApp({ initialSymbol, onGoMarkets, onGoPortfolio }: { initialSymbol?: string; onGoMarkets?: () => void; onGoPortfolio?: () => void } = {}) {
  const [ready, setReady] = useState(false);
  const [symbol, setSymbol] = useState("BTCUSDT");
  const [interval, setIntervalTf] = useState<Interval>("1h");
  const [theme, setTheme] = useState<Theme>("light");
  // Single indicator registry (replaces the old toggle set + separate catalog list).
  const [indicators, setIndicators] = useState<IndicatorInstance[]>([]); // filled on hydrate (ids are random, so not during prerender)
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
  const [sideCollapsed, setSideCollapsed] = useState(false);
  const [maximized, setMaximized] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [portalReady, setPortalReady] = useState(false);
  const [toolsOpen, setToolsOpen] = useState(true);
  const [fsSheet, setFsSheet] = useState(false);
  const [sheetDy, setSheetDy] = useState(0);
  const [alertDraft, setAlertDraft] = useState("");
  const [chartType, setChartType] = useState<ChartType>("candles");
  const [scaleMode, setScaleMode] = useState<ScaleMode>("normal");
  const [layoutMode, setLayoutMode] = useState<LayoutMode>(1);
  const [paneSymbols, setPaneSymbols] = useState<string[]>(["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"]);
  const [activePane, setActivePane] = useState(0);
  const [magnet, setMagnet] = useState(true);
  const [drawingsHidden, setDrawingsHidden] = useState(false);
  const [drawingsLocked, setDrawingsLocked] = useState(false);
  const [drawStyle, setDrawStyle] = useState<DrawStyle>(DEFAULT_STYLE);
  const [paper, setPaper] = useState<PaperState>(() => ({ account: { ...DEFAULT_PAPER.account }, open: [], history: [] }));
  const [filtersState, setFiltersState] = useState<SymbolFilters | null>(null);
  const filters = filtersState && filtersState.symbol === symbol.toUpperCase() ? filtersState : null;
  const [histCounts, setHistCounts] = useState<Record<string, { u: number; r: number }>>({});
  const [seriesLen, setSeriesLen] = useState(0);
  const [fibDraft, setFibDraft] = useState<string | null>(null);
  const [showPatterns, setShowPatterns] = useState(false);
  const [showSR, setShowSR] = useState(false);
  // Replay belongs to one symbol + timeframe; switching either ends it.
  const [replayState, setReplayState] = useState<{ k: string; i: number } | null>(null);
  const replayKey = `${symbol}:${interval}`;
  const replayIndex = replayState && replayState.k === replayKey ? replayState.i : null;
  const setReplayIndex = useCallback(
    (v: number | null | ((i: number | null) => number | null)) =>
      setReplayState((prev) => {
        const cur = prev && prev.k === replayKey ? prev.i : null;
        const nv = typeof v === "function" ? v(cur) : v;
        return nv == null ? null : { k: replayKey, i: nv };
      }),
    [replayKey],
  );
  const [replayPlaying, setReplayPlaying] = useState(false);
  const [replaySpeed, setReplaySpeed] = useState(1);
  const [sideTab, setSideTab] = useState<"watch" | "positions">("watch");
  const [typeMenu, setTypeMenu] = useState(false);
  const [tfMore, setTfMore] = useState(false);
  const [toolsMore, setToolsMore] = useState(false);
  const [syncCross, setSyncCross] = useState<{ t?: number; p?: number }>({});
  const [savedLayouts, setSavedLayouts] = useState<
    { id: string; name: string; at: number; snapshot: Record<string, unknown> }[]
  >([]);
  const [layoutMenu, setLayoutMenu] = useState(false);
  const [chartMenu, setChartMenu] = useState(false);
  const exportRef = useRef<(() => void) | null>(null);
  // Undo/redo history is kept per symbol, so undo never applies one chart's drawings to another.
  const undoRef = useRef<Record<string, Drawings[]>>({});
  const redoRef = useRef<Record<string, Drawings[]>>({});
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
    const urlSym = initialSymbol?.toUpperCase() || url.get("symbol")?.toUpperCase();
    const urlTf = url.get("tf") as Interval | null;
    /* eslint-disable react-hooks/set-state-in-effect -- one-time hydration from browser-only storage */
    setSymbol(urlSym || load("tv.symbol", "BTCUSDT"));
    setIntervalTf(urlTf && VALID_TF.has(urlTf) ? urlTf : load<Interval>("tv.interval", "1h"));
    setTheme(load<Theme>("tv.theme", "light"));
    const savedInd = load<unknown>("tv.ind2", null);
    setIndicators(
      Array.isArray(savedInd)
        ? dedupeIndicators(normalizeIndicatorItems(savedInd))
        : migrateIndicators(load<unknown>("tv.indicators", null), load<unknown>("tv.extras", [])),
    );
    setWatchlist(load("tv.watchlist", DEFAULT_WATCHLIST));
    setSideCollapsed(load("tv.sideCollapsed", false));
    setAlerts(load("tv.alerts", []));
    setDrawingsMap(normalizeDrawingsMap(load("tv.drawings", {})));
    setChartType(load<ChartType>("tv.chartType", "candles"));
    setScaleMode(load<ScaleMode>("tv.scaleMode", "normal"));
    setPaper(normalizePaper(load("tv.paper", null)));
    setShowPatterns(load("tv.patterns", false));
    setShowSR(load("tv.sr", false));
    setMagnet(load("tv.magnet", true));
    setLayoutMode(load<LayoutMode>("tv.layoutMode", 1));
    setPaneSymbols(load("tv.paneSymbols", ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT"]));
    setSavedLayouts(load("tv.layouts", []));
    setReady(true);
    /* eslint-enable react-hooks/set-state-in-effect */
    // eslint-disable-next-line react-hooks/exhaustive-deps -- runs once; AppShell remounts this component when the route symbol changes
  }, []);

  useEffect(() => {
    if (!ready) return;
    save("tv.symbol", symbol);
    save("tv.interval", interval);
    save("tv.theme", theme);
    save("tv.ind2", indicators);
    save("tv.watchlist", watchlist);
    save("tv.alerts", alerts);
    save("tv.drawings", drawingsMap);
    save("tv.chartType", chartType);
    save("tv.scaleMode", scaleMode);
    save("tv.paper", paper);
    save("tv.patterns", showPatterns);
    save("tv.sr", showSR);
    save("tv.magnet", magnet);
    save("tv.layoutMode", layoutMode);
    save("tv.paneSymbols", paneSymbols);
    save("tv.layouts", savedLayouts);
    save("tv.sideCollapsed", sideCollapsed);
    const url = new URL(window.location.href);
    url.searchParams.set("symbol", symbol);
    url.searchParams.set("tf", interval);
    url.hash = `#/chart/${symbol}`;
    window.history.replaceState(null, "", url);
  }, [ready, sideCollapsed, symbol, interval, theme, indicators, watchlist, alerts, drawingsMap, chartType, scaleMode, paper, showPatterns, showSR, magnet, layoutMode, paneSymbols, savedLayouts]);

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
  const paperRef = useRef(paper);
  useEffect(() => {
    paperRef.current = paper;
  }, [paper]);

  const onLastCandle = useCallback(
    (sym: string, c: Candle) => {
      checkPrice(sym, c.close);
      const { next, closed } = settlePaper(paperRef.current, sym, c.close, c);
      if (closed.length) {
        setPaper(next);
        closed.forEach((t) => {
          const msg = `${t.side.toUpperCase()} ${t.symbol} hit ${t.reason.toUpperCase()} @ ${fmtPrice(t.exit)}  PnL ${t.pnl >= 0 ? "+" : ""}${fmtPrice(t.pnl)}`;
          pushToast("Paper trade closed", msg);
          if ("Notification" in window && Notification.permission === "granted") {
            try { new Notification("Paper trade closed", { body: msg }); } catch { /* */ }
          }
        });
        beep();
      }
      const t = tickers[sym];
      const chg = t?.open ? ((c.close - t.open) / t.open) * 100 : undefined;
      document.title = `${sym} ${fmtPrice(c.close)}${chg !== undefined ? ` ${chg >= 0 ? "▲" : "▼"} ${fmtPct(chg)}` : ""} · Halo Charts`;
    },
    [checkPrice, tickers, pushToast],
  );

  const drawings = drawingsMap[symbol] ?? EMPTY_DRAWINGS;
  const drawingsMapRef = useRef(drawingsMap);
  useEffect(() => {
    drawingsMapRef.current = drawingsMap;
  }, [drawingsMap]);
  const syncHist = useCallback((sym: string) => {
    setHistCounts((h) => ({ ...h, [sym]: { u: undoRef.current[sym]?.length ?? 0, r: redoRef.current[sym]?.length ?? 0 } }));
  }, []);
  /** Update one symbol's drawings. transient=true (handle drag in progress) skips the undo step. */
  const applyDrawings = useCallback((sym: string, d: Drawings, opts?: { transient?: boolean }) => {
    if (!opts?.transient) {
      const prev = normalizeDrawings(drawingsMapRef.current[sym] ?? EMPTY_DRAWINGS);
      undoRef.current[sym] = [...(undoRef.current[sym] ?? []), prev].slice(-100);
      redoRef.current[sym] = [];
      syncHist(sym);
    }
    setDrawingsMap((m) => {
      const next = { ...m, [sym]: normalizeDrawings(d) };
      drawingsMapRef.current = next;
      save("tv.drawings", next);
      return next;
    });
  }, [syncHist]);
  const onDrawingsChange = useCallback(
    (d: Drawings, opts?: { transient?: boolean }) => applyDrawings(symbol, d, opts),
    [symbol, applyDrawings],
  );
  const clearDrawings = () => {
    setSelected(null);
    applyDrawings(symbol, { ...EMPTY_DRAWINGS });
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
  const restoreDrawings = (d: Drawings) => {
    setDrawingsMap((m) => {
      const next = { ...m, [symbol]: d };
      drawingsMapRef.current = next;
      save("tv.drawings", next);
      return next;
    });
    setSelected(null);
  };
  const undoDraw = () => {
    const prev = undoRef.current[symbol]?.pop();
    if (!prev) return;
    (redoRef.current[symbol] ??= []).push(drawings);
    restoreDrawings(prev);
    syncHist(symbol);
  };
  const redoDraw = () => {
    const nxt = redoRef.current[symbol]?.pop();
    if (!nxt) return;
    (undoRef.current[symbol] ??= []).push(drawings);
    restoreDrawings(nxt);
    syncHist(symbol);
  };
  const canUndo = (histCounts[symbol]?.u ?? 0) > 0;
  const canRedo = (histCounts[symbol]?.r ?? 0) > 0;

  /* ---------- exchange filters (tick / lot size) for paper trading ---------- */
  useEffect(() => {
    let alive = true;
    fetchSymbolFilters(symbol).then((f) => {
      if (alive && f) setFiltersState(f);
    });
    return () => {
      alive = false;
    };
  }, [symbol]);

  /* ---------- editable Fibonacci levels for the selected fib ---------- */
  const selectedFib =
    selected && (selected.kind === "fib" || selected.kind === "fibext")
      ? (selected.kind === "fib" ? drawings.fibs : drawings.fibexts).find((f) => f.id === selected.id) ?? null
      : null;
  const fibDefaults = (selected?.kind === "fibext" ? FIB_EXT_LEVELS : FIB_LEVELS) as unknown as number[];
  const applyFibLevels = (text: string | null) => {
    if (!selectedFib || !selected) return;
    const key = selected.kind === "fib" ? "fibs" : "fibexts";
    const lv = text === null ? null : parseFibLevels(text);
    if (text !== null && !lv) {
      pushToast("Invalid levels", "Use numbers between -5 and 10, separated by commas.");
      return;
    }
    onDrawingsChange({
      ...drawings,
      [key]: drawings[key].map((f) => {
        if (f.id !== selectedFib.id) return f;
        const { levels: _old, ...rest } = f;
        void _old;
        return lv ? { ...rest, levels: lv } : rest;
      }),
    });
    setFibDraft(null);
  };

  useEffect(() => {
    if (!replayPlaying || replayIndex == null) return;
    const id = window.setInterval(() => {
      setReplayIndex((i) => {
        if (i == null) return i;
        if (i >= seriesLen - 1) {
          setReplayPlaying(false);
          return i;
        }
        return i + 1;
      });
    }, Math.max(40, 400 / replaySpeed));
    return () => clearInterval(id);
  }, [replayPlaying, replaySpeed, replayIndex, seriesLen, setReplayIndex]);


  /* ---------- selection ---------- */
  const openSymbol = useCallback((sym: string) => {
    setSymbol(sym);
    setPaneSymbols((ps) => {
      const n = [...ps];
      n[activePane] = sym;
      return n;
    });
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
      if (e.ctrlKey || e.metaKey) {
        if (e.code === "KeyZ") { e.preventDefault(); if (e.shiftKey) redoDraw(); else undoDraw(); }
        if (e.code === "KeyY") { e.preventDefault(); redoDraw(); }
        return;
      }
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
  const activeIndCount = indicators.filter((x) => x.visible).length;
  const lastPrices = useMemo(() => Object.fromEntries(Object.entries(tickers).map(([k, t]) => [k, t.last])), [tickers]);

  const primaryTools: { id: Tool; label: string; icon: React.ReactNode; kbd?: string }[] = [
    { id: "cursor", label: "Crosshair", icon: <IconCursor /> },
    { id: "trend", label: "Trend line", icon: <IconTrend />, kbd: "Alt+T" },
    { id: "long", label: "Long position", icon: <IconLong /> },
    { id: "short", label: "Short position", icon: <IconShort /> },
    { id: "fib", label: "Fibonacci retracement", icon: <IconFib /> },
    { id: "hline", label: "Horizontal line", icon: <IconHLine />, kbd: "Alt+H" },
  ];
  const moreTools: { id: Tool; label: string; icon: React.ReactNode; kbd?: string }[] = [
    { id: "ray", label: "Ray", icon: <IconRay />, kbd: "Alt+R" },
    { id: "fibext", label: "Fibonacci extension", icon: <IconFibExt /> },
    { id: "channel", label: "Parallel channel", icon: <IconChannel /> },
    { id: "rect", label: "Rectangle", icon: <IconRect /> },
    { id: "arrow", label: "Arrow", icon: <IconArrowTool /> },
    { id: "text", label: "Text note", icon: <IconText /> },
    { id: "measure", label: "Price range / measure", icon: <IconMeasure /> },
    { id: "brush", label: "Brush", icon: <IconBrush /> },
    { id: "alert", label: "Price alert", icon: <IconBell />, kbd: "Alt+A" },
  ];
  const tools = [...primaryTools, ...moreTools];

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
        {onGoMarkets && (
          <div className="seg nav-screens" role="tablist" aria-label="Screens">
            <button type="button" role="tab" aria-selected={false} onClick={onGoMarkets} data-testid="nav-markets" title="Markets & watchlist">
              Markets
            </button>
            <button type="button" role="tab" aria-selected={false} onClick={onGoPortfolio} data-testid="nav-portfolio" title="Paper portfolio">
              Portfolio
            </button>
            <button type="button" role="tab" aria-selected className="on" data-testid="nav-chart-on">
              Chart
            </button>
          </div>
        )}
        {onGoMarkets && (
          <button type="button" className="icon-btn nav-markets-icon" onClick={onGoMarkets} data-testid="nav-markets-icon" aria-label="Markets & watchlist" title="Markets & watchlist">
            <IconMarkets />
          </button>
        )}
        {onGoPortfolio && (
          <button type="button" className="icon-btn nav-portfolio-icon" onClick={onGoPortfolio} data-testid="nav-portfolio-icon" aria-label="Paper portfolio" title="Paper portfolio">
            <IconPortfolio />
          </button>
        )}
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
          <div className="tf-more">
            <button type="button" className={EXTRA_INTERVALS.some((i) => i.value === interval) ? "on" : ""} onClick={() => setTfMore((v) => !v)} data-testid="tf-more" title="More timeframes">
              {EXTRA_INTERVALS.find((i) => i.value === interval)?.label ?? "More"}
            </button>
            {tfMore && (
              <div className="more-menu" data-testid="tf-more-menu">
                {EXTRA_INTERVALS.map((i) => (
                  <button key={i.value} type="button" className={interval === i.value ? "on" : ""} onClick={() => { setIntervalTf(i.value); setTfMore(false); }}>
                    {i.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="menu-anchor">
          <button className={`pill-btn ind-pill ${indMenu ? "on" : ""}`} onClick={() => setIndMenu((v) => !v)} title="Indicators" aria-label={`Indicators (${activeIndCount} active)`} aria-expanded={indMenu}>
            <IconFx /> <span className="lbl">Indicators</span> <span className="count">{activeIndCount}</span> <IconChevron width={14} height={14} />
          </button>
          {indMenu && (
            <>
              <div className="menu-scrim" onClick={() => setIndMenu(false)} />
              <div className="menu glass ind-menu" data-testid="ind-menu">
                <IndicatorPanel items={indicators} onChange={setIndicators} onToast={pushToast} />
              </div>
            </>
          )}
        </div>
        <span className="nav-sep" />
        <div className="tool-row">
          {primaryTools.map((t) => (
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
          <div className="menu-anchor">
            <button type="button" className={`icon-btn ${toolsMore ? "on" : ""}`} onClick={() => setToolsMore((v) => !v)} aria-label="More drawing tools" data-testid="tool-more" title="More drawing tools">
              <IconPlus />
            </button>
            {toolsMore && (
              <div className="menu glass tools-more-list" data-testid="tools-more-menu">
                {moreTools.map((t) => (
                  <button key={t.id} type="button" className={`icon-btn ${tool === t.id ? "on" : ""}`} title={t.label} aria-label={t.label} data-testid={`tool-${t.id}`} onClick={() => { setTool((cur) => (cur === t.id && t.id !== "cursor" ? "cursor" : t.id)); setToolsMore(false); }}>
                    {t.icon}
                  </button>
                ))}
                <span className="tools-more-sep" aria-hidden="true" />
                <button type="button" className={`icon-btn ${magnet ? "on" : ""}`} onClick={() => setMagnet((v) => !v)} aria-label="Magnet to OHLC" title="Magnet to OHLC" data-testid="tool-magnet"><IconMagnet /></button>
                <button type="button" className={`icon-btn ${drawingsLocked ? "on" : ""}`} onClick={() => setDrawingsLocked((v) => !v)} aria-label="Lock drawings" title="Lock drawings" data-testid="tool-lock"><IconLock /></button>
                <button type="button" className={`icon-btn ${drawingsHidden ? "on" : ""}`} onClick={() => setDrawingsHidden((v) => !v)} aria-label="Hide drawings" title="Hide drawings" data-testid="tool-hide"><IconEye /></button>
                <button type="button" className="icon-btn" onClick={() => exportRef.current?.()} aria-label="Save chart PNG" title="Save chart PNG" data-testid="tool-camera"><IconCamera /></button>
              </div>
            )}
          </div>
          <button type="button" className="icon-btn" onClick={undoDraw} disabled={!canUndo} aria-label="Undo" title="Undo (Ctrl+Z)" data-testid="tool-undo"><IconUndo /></button>
          <button type="button" className="icon-btn" onClick={redoDraw} disabled={!canRedo} aria-label="Redo" title="Redo (Ctrl+Shift+Z)" data-testid="tool-redo"><IconRedo /></button>
        </div>
        <div className="menu-anchor">
          <button
            type="button"
            className={`pill-btn ${chartMenu ? "on" : ""}`}
            onClick={() => setChartMenu((v) => !v)}
            data-testid="chart-menu"
            title="Chart type, compare, layouts, S/R, patterns, replay"
            aria-haspopup="true"
            aria-expanded={chartMenu}
          >
            <span className="lbl">Chart</span>
            {(showSR || showPatterns || compare || replayIndex != null || layoutMode !== 1) && <span className="dot-on" aria-hidden="true" />}
            <IconChevron width={14} height={14} />
          </button>
          {chartMenu && (
            <>
              <div className="menu-scrim" onClick={() => { setChartMenu(false); setTypeMenu(false); setLayoutMenu(false); }} />
              <div className="menu glass chart-menu" data-testid="chart-menu-panel">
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
              <div className="menu-anchor">
                <button type="button" className={`pill-btn ${typeMenu ? "on" : ""}`} onClick={() => setTypeMenu((v) => !v)} data-testid="chart-type" title="Chart type and scale">
                  {CHART_TYPES.find((t) => t.id === chartType)?.label ?? "Type"} ▾
                </button>
                {typeMenu && (
                  <div className="type-menu glass" data-testid="chart-type-menu">
                    {CHART_TYPES.map((t) => (
                      <button key={t.id} type="button" className={chartType === t.id ? "on" : ""} onClick={() => { setChartType(t.id); setTypeMenu(false); }}>{t.label}</button>
                    ))}
                    <hr />
                    {(["normal", "log", "percent"] as ScaleMode[]).map((m) => (
                      <button key={m} type="button" className={scaleMode === m ? "on" : ""} onClick={() => { setScaleMode(m); setTypeMenu(false); }}>{m === "normal" ? "Linear" : m === "log" ? "Log" : "Percent"}</button>
                    ))}
                  </div>
                )}
              </div>
              <button type="button" className={`icon-btn ${layoutMode !== 1 ? "on" : ""}`} title="Layout 1/2/4" aria-label={`Chart layout: ${layoutMode} chart${layoutMode > 1 ? "s" : ""}`} data-testid="layout-toggle" onClick={() => setLayoutMode((n) => (n === 1 ? 2 : n === 2 ? 4 : 1))}>
                <IconLayout />
              </button>
              <div className="menu-anchor">
                <button type="button" className={`icon-btn ${layoutMenu ? "on" : ""}`} data-testid="layouts-menu" title="Saved layouts" aria-label="Saved layouts" onClick={() => setLayoutMenu((v) => !v)}>Ly</button>
                {layoutMenu && (
                  <>
                    <div className="menu-scrim" onClick={() => setLayoutMenu(false)} />
                    <div className="menu glass" data-testid="layouts-panel">
                      <button
                        type="button"
                        data-testid="save-layout"
                        onClick={() => {
                          const rec = {
                            id: crypto.randomUUID(),
                            name: `${symbol} ${interval}`,
                            at: Date.now(),
                            snapshot: {
                              symbol,
                              interval,
                              chartType,
                              scaleMode,
                              indicators,
                              compare,
                              drawingsMap,
                              layoutMode,
                              paneSymbols,
                              magnet,
                              showPatterns,
                              showSR,
                            },
                          };
                          setSavedLayouts((xs) => [...xs, rec]);
                          setLayoutMenu(false);
                          pushToast("Layout saved", rec.name);
                        }}
                      >
                        Save current layout
                      </button>
                      {savedLayouts.map((l) => (
                        <div key={l.id} className="toggle-row">
                          <button
                            type="button"
                            data-testid="load-layout"
                            onClick={() => {
                              const snap = l.snapshot as {
                                symbol?: string;
                                interval?: Interval;
                                chartType?: ChartType;
                                scaleMode?: ScaleMode;
                                indicators?: unknown;
                                extras?: unknown;
                                compare?: string | null;
                                drawingsMap?: typeof drawingsMap;
                                layoutMode?: LayoutMode;
                                paneSymbols?: string[];
                                magnet?: boolean;
                                showPatterns?: boolean;
                                showSR?: boolean;
                              };
                              if (snap.symbol) setSymbol(snap.symbol);
                              if (snap.interval) setIntervalTf(snap.interval);
                              if (snap.chartType) setChartType(snap.chartType);
                              if (snap.scaleMode) setScaleMode(snap.scaleMode);
                              if (Array.isArray(snap.indicators)) setIndicators(dedupeIndicators(normalizeIndicatorItems(snap.indicators)));
                              else if (snap.indicators || snap.extras) setIndicators(migrateIndicators(snap.indicators, snap.extras));
                              if (snap.compare !== undefined) setCompare(snap.compare);
                              if (snap.drawingsMap) setDrawingsMap(normalizeDrawingsMap(snap.drawingsMap));
                              if (snap.layoutMode) setLayoutMode(snap.layoutMode);
                              if (snap.paneSymbols) setPaneSymbols(snap.paneSymbols);
                              if (typeof snap.magnet === "boolean") setMagnet(snap.magnet);
                              if (typeof snap.showPatterns === "boolean") setShowPatterns(snap.showPatterns);
                              if (typeof snap.showSR === "boolean") setShowSR(snap.showSR);
                              setLayoutMenu(false);
                              pushToast("Layout loaded", l.name);
                            }}
                          >
                            {l.name}
                          </button>
                          <button type="button" aria-label="Delete layout" onClick={() => setSavedLayouts((xs) => xs.filter((x) => x.id !== l.id))}>
                            ×
                          </button>
                        </div>
                      ))}
                      {!savedLayouts.length && <div className="empty small">No saved layouts yet.</div>}
                    </div>
                  </>
                )}
              </div>
              <button type="button" className={`icon-btn ${showSR ? "on" : ""}`} onClick={() => setShowSR((v) => !v)} data-testid="toggle-sr" title="Auto support / resistance" aria-label="Auto support / resistance" aria-pressed={showSR}>S/R</button>
              <button type="button" className={`icon-btn ${showPatterns ? "on" : ""}`} onClick={() => setShowPatterns((v) => !v)} data-testid="toggle-patterns" title="Candlestick patterns" aria-label="Candlestick patterns" aria-pressed={showPatterns}>Pat</button>
              <button type="button" className={`icon-btn ${replayIndex != null ? "on" : ""}`} data-testid="toggle-replay" title="Bar replay" aria-label="Bar replay" aria-pressed={replayIndex != null} onClick={() => {
                if (replayIndex == null) {
                  if (seriesLen < 60) { pushToast("Replay unavailable", "Not enough bars loaded yet."); return; }
                  setReplayIndex(Math.max(50, seriesLen - 150));
                  setReplayPlaying(false);
                }
                else { setReplayIndex(null); setReplayPlaying(false); }
              }}><IconPlay /></button>
              </div>
            </>
          )}
        </div>
        <div className="nav-right">
          <span className={`status ${status}`} title={`Feed: ${status}`} role="status" aria-label={`Feed ${status}`}>
            <i /> <span className="status-txt">{status === "live" ? "Live" : status === "loading" ? "Loading" : status === "error" ? "Error" : "Reconnecting"}</span>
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
          <button className="icon-btn side-toggle" onClick={() => setSideOpen((v) => !v)} aria-label="Watchlist" data-testid="side-toggle">
            <IconList />
          </button>
        </div>
      </header>

      <main className={`body${sideCollapsed ? " side-collapsed" : ""}`}>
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
              <button className={`icon-btn side-collapse-btn ${sideCollapsed ? "" : "on"}`} onClick={() => setSideCollapsed((v) => !v)} aria-label={sideCollapsed ? "Show watchlist panel" : "Hide watchlist panel"} aria-pressed={!sideCollapsed} title={sideCollapsed ? "Show watchlist panel" : "Hide watchlist panel"} data-testid="side-collapse">
                <IconSidebar />
              </button>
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
            {ready && layoutMode === 1 && (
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
                chartType={chartType}
                scaleMode={scaleMode}
                magnet={magnet}
                drawingsHidden={drawingsHidden}
                drawingsLocked={drawingsLocked}
                drawStyle={drawStyle}
                account={paper.account}
                replayIndex={replayIndex}
                onSeriesLength={setSeriesLen}
                showPatterns={showPatterns}
                showSR={showSR}
                onExportChart={(fn) => { exportRef.current = fn; }}
                onOpenPaper={(shape) => {
                  const { error, ...next } = openFromShape(paperRef.current, symbol, shape, filters);
                  if (error) {
                    pushToast("Order rejected", error);
                    return;
                  }
                  save("tv.paper", next);
                  setPaper(next);
                  setSideTab("positions");
                  setSideOpen(true);
                  pushToast("Paper position opened", `${shape.side.toUpperCase()} ${symbol} · fees ${paper.account.feePct}%/side`);
                }}
              />
            )}
            {ready && layoutMode !== 1 && (
              <div className={`chart-grid g${layoutMode}`} data-testid="chart-grid">
                {paneSymbols.slice(0, layoutMode).map((sym, i) => (
                  <div key={`${sym}-${i}`} className={`chart-cell ${i === activePane ? "active" : ""}`} onPointerDown={() => { setActivePane(i); setSymbol(paneSymbols[i]); }}>
                    <ChartView
                      symbol={sym}
                      interval={interval}
                      theme={theme}
                      indicators={indicators}
                      compare={i === 0 ? compare : null}
                      tool={i === activePane ? tool : "cursor"}
                      drawings={drawingsMap[sym] ?? EMPTY_DRAWINGS}
                      alerts={alerts}
                      onToolDone={onToolDone}
                      selected={i === activePane ? selected : null}
                      onSelect={i === activePane ? onSelect : () => {}}
                      onDrawingsChange={(d, o) => applyDrawings(sym, d, o)}
                      onCreateAlert={createAlert}
                      onLastCandle={onLastCandle}
                      onStatus={i === 0 ? setStatus : () => {}}
                      onHint={i === activePane ? setHint : () => {}}
                      chartType={chartType}
                      scaleMode={scaleMode}
                      magnet={magnet}
                      drawingsHidden={drawingsHidden}
                      drawingsLocked={drawingsLocked}
                      drawStyle={drawStyle}
                      account={paper.account}
                      showPatterns={showPatterns}
                      showSR={showSR}
                      syncTime={syncCross.t}
                      syncPrice={syncCross.p}
                      onCrosshair={(t, pr) => setSyncCross({ t, p: pr })}
                    />
                  </div>
                ))}
              </div>
            )}
            {replayIndex != null && (
              <div className="replay-bar glass" data-testid="replay-bar">
                <span className="replay-badge" data-testid="replay-badge" title="Replay uses a frozen copy of the loaded bars. The live feed keeps running in the background for alerts and paper trades, but never changes the replayed chart.">
                  Replay · live feed paused on chart
                </span>
                <button type="button" onClick={() => setReplayIndex((i) => Math.max(1, (i ?? 1) - 1))} aria-label="Step back one bar" title="Step back">‹</button>
                <button type="button" onClick={() => setReplayPlaying((v) => !v)} data-testid="replay-play" aria-label={replayPlaying ? "Pause replay" : "Play replay"} title={replayPlaying ? "Pause" : "Play"}>{replayPlaying ? <IconPause /> : <IconPlay />}</button>
                <button type="button" onClick={() => setReplayIndex((i) => Math.min(Math.max(1, seriesLen - 1), (i ?? 0) + 1))} aria-label="Step forward one bar" title="Step forward" data-testid="replay-step">›</button>
                {[0.5, 1, 2, 4].map((sp) => (
                  <button key={sp} type="button" className={replaySpeed === sp ? "on" : ""} onClick={() => setReplaySpeed(sp)} aria-label={`Speed ${sp}x`}>{sp}x</button>
                ))}
                <span className="muted" data-testid="replay-pos">bar {replayIndex + 1} / {seriesLen}</span>
                <button type="button" onClick={() => { setReplayIndex(null); setReplayPlaying(false); }} data-testid="replay-exit">Exit</button>
              </div>
            )}
            {(tool !== "cursor" || selected) && (
              <div className="style-bar glass floating" data-testid="style-bar">
                {DRAW_COLORS.map((c) => (
                  <button key={c} type="button" className={`style-dot ${drawStyle.color === c ? "on" : ""}`} style={{ background: c }} aria-label={`Drawing colour ${c}`} title={`Colour ${c}`} onClick={() => {
                    setDrawStyle((s) => ({ ...s, color: c }));
                    if (selected) onDrawingsChange(patchDrawingStyle(drawings, selected, { ...drawStyle, color: c }));
                  }} />
                ))}
                {[1, 2, 3].map((w) => (
                  <button key={w} type="button" className={`width-btn ${drawStyle.width === w ? "on" : ""}`} aria-label={`Line width ${w}px`} title={`Line width ${w}px`} onClick={() => {
                    setDrawStyle((s) => ({ ...s, width: w }));
                    if (selected) onDrawingsChange(patchDrawingStyle(drawings, selected, { ...drawStyle, width: w }));
                  }}>{w}px</button>
                ))}
              </div>
            )}
            {selectedFib && tool === "cursor" && (
              <div className="fib-editor glass" data-testid="fib-editor">
                <label htmlFor="fib-levels">Fib levels</label>
                <input
                  id="fib-levels"
                  data-testid="fib-levels-input"
                  value={fibDraft ?? (selectedFib.levels ?? fibDefaults).join(", ")}
                  onChange={(e) => setFibDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") applyFibLevels(fibDraft ?? (selectedFib.levels ?? fibDefaults).join(", "));
                    if (e.key === "Escape") setFibDraft(null);
                  }}
                  aria-label="Fibonacci levels, comma separated"
                  title="Comma-separated ratios, e.g. 0, 0.382, 0.5, 0.618, 1"
                />
                <button type="button" className="mini-btn" data-testid="fib-levels-apply" onClick={() => applyFibLevels(fibDraft ?? (selectedFib.levels ?? fibDefaults).join(", "))}>Apply</button>
                <button type="button" className="mini-btn" data-testid="fib-levels-reset" onClick={() => applyFibLevels(null)} disabled={!selectedFib.levels}>Reset</button>
              </div>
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
          <div className="side-tabs" data-testid="side-tabs">
            <button type="button" className={sideTab === "watch" ? "on" : ""} onClick={() => setSideTab("watch")} data-testid="tab-watchlist">Watchlist</button>
            <button type="button" className={sideTab === "positions" ? "on" : ""} onClick={() => setSideTab("positions")} data-testid="tab-positions">Positions</button>
          </div>
          {sideTab === "positions" && (
            <PositionsPanel paper={paper} onChange={(next) => { save("tv.paper", next); setPaper(next); }} symbol={symbol} last={ticker?.last} lastPrices={lastPrices} filters={filters} onToast={pushToast} />
          )}
          {sideTab === "watch" && (
          <>
          <div className="side-head">
            <h3>Watchlist</h3>
            {onGoMarkets && (
              <button className="icon-btn" onClick={onGoMarkets} aria-label="Open Markets" title="Open Markets" data-testid="side-markets">
                <IconMarkets />
              </button>
            )}
            {onGoPortfolio && (
              <button className="icon-btn" onClick={onGoPortfolio} aria-label="Open portfolio" title="Open portfolio" data-testid="side-portfolio">
                <IconPortfolio />
              </button>
            )}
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
          </>
          )}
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
                <IndicatorPanel items={indicators} onChange={setIndicators} onToast={pushToast} />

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
                <h3 style={{ margin: "16px 0 8px" }}>Paper positions</h3>
                <PositionsPanel paper={paper} onChange={(next) => { save("tv.paper", next); setPaper(next); }} symbol={symbol} last={ticker?.last} lastPrices={lastPrices} filters={filters} onToast={pushToast} compact />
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

