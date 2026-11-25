"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  TickMarkType,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type LogicalRange,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  fetchKlines,
  klineStreamPath,
  parseKlineMsg,
  subscribe,
  type Candle,
  type Interval,
} from "@/lib/binance";
import { ema, macd, rsi, sma, type MacdResult, type Point } from "@/lib/indicators";
import { fmtCompact, fmtPct, fmtPrice, pricePrecision } from "@/lib/format";
import type { Drawings, IndicatorState, PriceAlert, Theme, Tool } from "@/lib/types";
import { TrendLinesPrimitive } from "@/lib/trendPrimitive";

const BAR_SECONDS: Record<Interval, number> = { "1m": 60, "5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400 };

export const COLORS = {
  up: "#089981",
  down: "#F23645",
  ma: "#2563EB",
  ema: "#9333EA",
  rsi: "#7E57C2",
  macd: "#2563EB",
  signal: "#E11D48",
  compare: "#0EA5E9",
  hline: "#2563EB",
  trend: "#1C1917",
  trendDark: "#E7E5E4",
  alert: "#7C3AED",
};

const THEMES = {
  light: {
    bg: "#FFFFFF",
    text: "#6B6A68",
    grid: "rgba(28,25,23,0.045)",
    border: "rgba(28,25,23,0.08)",
    crosshair: "rgba(28,25,23,0.35)",
    label: "#1C1917",
  },
  dark: {
    bg: "#161413",
    text: "#A8A29E",
    grid: "rgba(255,255,255,0.045)",
    border: "rgba(255,255,255,0.08)",
    crosshair: "rgba(255,255,255,0.35)",
    label: "#3A3633",
  },
};

type LineSeriesApi = ISeriesApi<"Line">;

interface SeriesRefs {
  candle: ISeriesApi<"Candlestick"> | null;
  vol: ISeriesApi<"Histogram"> | null;
  ma: LineSeriesApi | null;
  ema: LineSeriesApi | null;
  rsi: LineSeriesApi | null;
  macd: LineSeriesApi | null;
  signal: LineSeriesApi | null;
  hist: ISeriesApi<"Histogram"> | null;
  compare: LineSeriesApi | null;
}

interface IndData {
  ma: Point[];
  ema: Point[];
  rsi: Point[];
  macd: MacdResult;
}

export interface Legend {
  candle?: Candle;
  prevClose?: number;
  ma?: number;
  ema?: number;
  rsi?: number;
  macd?: number;
  signal?: number;
  hist?: number;
  compare?: number;
}

export type FeedStatus = "loading" | "live" | "connecting" | "offline" | "error";

interface Props {
  symbol: string;
  interval: Interval;
  theme: Theme;
  indicators: IndicatorState;
  compare: string | null;
  tool: Tool;
  drawings: Drawings;
  alerts: PriceAlert[];
  onToolDone: () => void;
  onDrawingsChange: (d: Drawings) => void;
  onCreateAlert: (price: number) => void;
  onLastCandle: (symbol: string, c: Candle) => void;
  onStatus: (s: FeedStatus) => void;
  onHint: (msg: string | null) => void;
}

const ts = (t: number) => t as UTCTimestamp;
const toLine = (p: Point[]) => p.map((x) => ({ time: ts(x.time), value: x.value }));

function idxAt<T extends { time: number }>(arr: T[], time: number): number {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid].time === time) return mid;
    if (arr[mid].time < time) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

const valAt = (arr: Point[], time: number) => {
  const i = idxAt(arr, time);
  return i >= 0 ? arr[i].value : undefined;
};

const volData = (c: Candle[]) =>
  c.map((x) => ({
    time: ts(x.time),
    value: x.volume,
    color: x.close >= x.open ? "rgba(8,153,129,0.45)" : "rgba(242,54,69,0.45)",
  }));

const histColor = (v: number, prev: number | undefined) => {
  const rising = prev === undefined || v >= prev;
  if (v >= 0) return rising ? "rgba(8,153,129,0.75)" : "rgba(8,153,129,0.35)";
  return rising ? "rgba(242,54,69,0.35)" : "rgba(242,54,69,0.75)";
};

const histData = (h: Point[]) =>
  h.map((p, i) => ({ time: ts(p.time), value: p.value, color: histColor(p.value, h[i - 1]?.value) }));


export default function ChartView(props: Props) {
  const { symbol, interval, theme, indicators, compare, tool, drawings, alerts } = props;
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const s = useRef<SeriesRefs>({
    candle: null,
    vol: null,
    ma: null,
    ema: null,
    rsi: null,
    macd: null,
    signal: null,
    hist: null,
    compare: null,
  });
  const candlesRef = useRef<Candle[]>([]);
  const compareRef = useRef<Candle[]>([]);
  const indRef = useRef<IndData>({ ma: [], ema: [], rsi: [], macd: { macd: [], signal: [], hist: [] } });
  const propsRef = useRef(props);
  const keyRef = useRef("");
  const loadingOlderRef = useRef(false);
  const historyDoneRef = useRef(false);
  const hoverRef = useRef(false);
  const anchorRef = useRef<{ t: number; p: number } | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const trendRef = useRef<TrendLinesPrimitive | null>(null);
  const paneKeysRef = useRef<string[]>(["main"]);

  const [legend, setLegend] = useState<Legend>({});
  const [paneTops, setPaneTops] = useState<{ key: string; top: number }[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  const [precision, setPrecision] = useState(2);

  useEffect(() => {
    propsRef.current = props;
  });

  /* ---------------- legend helpers ---------------- */
  const legendAt = useCallback((time?: number): Legend => {
    const c = candlesRef.current;
    if (!c.length) return {};
    let i = time === undefined ? c.length - 1 : idxAt(c, time);
    if (i < 0) i = c.length - 1;
    const t = c[i].time;
    const ind = indRef.current;
    return {
      candle: c[i],
      prevClose: i > 0 ? c[i - 1].close : undefined,
      ma: valAt(ind.ma, t),
      ema: valAt(ind.ema, t),
      rsi: valAt(ind.rsi, t),
      macd: valAt(ind.macd.macd, t),
      signal: valAt(ind.macd.signal, t),
      hist: valAt(ind.macd.hist, t),
      compare: (() => {
        const j = idxAt(compareRef.current, t);
        return j >= 0 ? compareRef.current[j].close : undefined;
      })(),
    };
  }, []);

  const measurePanes = useCallback(() => {
    const chart = chartRef.current;
    const box = containerRef.current;
    if (!chart || !box) return;
    const base = box.getBoundingClientRect().top;
    const tops = chart.panes().map((p, i) => {
      const el = p.getHTMLElement();
      return { key: paneKeysRef.current[i] ?? `p${i}`, top: el ? el.getBoundingClientRect().top - base : 0 };
    });
    setPaneTops((prev) =>
      prev.length === tops.length && prev.every((x, i) => x.key === tops[i].key && Math.abs(x.top - tops[i].top) < 1)
        ? prev
        : tops,
    );
  }, []);

  /* ---------------- data → series ---------------- */
  /** Recompute indicators; full=true does setData, otherwise only updates the last bar. */
  const applyIndicators = useCallback((full: boolean) => {
    const c = candlesRef.current;
    const ind = propsRef.current.indicators;
    const r = s.current;
    if (!c.length) {
      indRef.current = { ma: [], ema: [], rsi: [], macd: { macd: [], signal: [], hist: [] } };
      [r.ma, r.ema, r.rsi, r.macd, r.signal].forEach((x) => x?.setData([]));
      r.hist?.setData([]);
      r.vol?.setData([]);
      return;
    }
    const data: IndData = {
      ma: ind.ma ? sma(c, ind.maPeriod) : [],
      ema: ind.ema ? ema(c, ind.emaPeriod) : [],
      rsi: ind.rsi ? rsi(c, 14) : [],
      macd: ind.macd ? macd(c) : { macd: [], signal: [], hist: [] },
    };
    indRef.current = data;
    const last = <T,>(a: T[]) => a[a.length - 1];
    const line = (series: LineSeriesApi | null, pts: Point[]) => {
      if (!series) return;
      if (full) series.setData(toLine(pts));
      else if (pts.length) series.update({ time: ts(last(pts).time), value: last(pts).value });
    };
    line(r.ma, data.ma);
    line(r.ema, data.ema);
    line(r.rsi, data.rsi);
    line(r.macd, data.macd.macd);
    line(r.signal, data.macd.signal);
    if (r.hist) {
      const h = data.macd.hist;
      if (full) r.hist.setData(histData(h));
      else if (h.length) {
        const p = last(h);
        r.hist.update({ time: ts(p.time), value: p.value, color: histColor(p.value, h[h.length - 2]?.value) });
      }
    }
    if (r.vol) {
      if (full) r.vol.setData(volData(c));
      else r.vol.update(volData([last(c)])[0]);
    }
  }, []);

  /* ---------------- chart creation (once) ---------------- */
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const th = THEMES[propsRef.current.theme];
    const chart = createChart(el, {
      autoSize: true,
      layout: {
        background: { type: ColorType.Solid, color: th.bg },
        textColor: th.text,
        fontFamily: getComputedStyle(document.body).fontFamily || "system-ui, sans-serif",
        fontSize: 11,
        attributionLogo: true,
        panes: { separatorColor: th.border, separatorHoverColor: "rgba(28,25,23,0.12)", enableResize: true },
      },
      grid: { vertLines: { color: th.grid }, horzLines: { color: th.grid } },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: { color: th.crosshair, style: LineStyle.Dashed, labelBackgroundColor: th.label },
        horzLine: { color: th.crosshair, style: LineStyle.Dashed, labelBackgroundColor: th.label },
      },
      rightPriceScale: { borderColor: th.border, scaleMargins: { top: 0.08, bottom: 0.06 } },
      timeScale: {
        borderColor: th.border,
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 8,
        barSpacing: 8,
        tickMarkFormatter: (time: Time, type: TickMarkType) => {
          const d = new Date((time as number) * 1000);
          switch (type) {
            case TickMarkType.Year:
              return String(d.getFullYear());
            case TickMarkType.Month:
              return d.toLocaleString("en-US", { month: "short" });
            case TickMarkType.DayOfMonth:
              return String(d.getDate());
            default:
              return d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
          }
        },
      },
      localization: {
        locale: "en-US",
        timeFormatter: (time: Time) => {
          const d = new Date((time as number) * 1000);
          const daily = propsRef.current.interval === "1d";
          const date = d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "2-digit" });
          return daily ? date : `${date}  ${d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}`;
        },
      },
    });
    chartRef.current = chart;
    if (process.env.NODE_ENV !== "production") (window as unknown as { __halo: unknown }).__halo = { chart, s, candlesRef, trendRef };
    s.current.candle = chart.addSeries(CandlestickSeries, {
      upColor: COLORS.up,
      downColor: COLORS.down,
      wickUpColor: COLORS.up,
      wickDownColor: COLORS.down,
      borderVisible: false,
    });
    const trend = new TrendLinesPrimitive(
      () => candlesRef.current,
      () => BAR_SECONDS[propsRef.current.interval],
    );
    s.current.candle.attachPrimitive(trend);
    trendRef.current = trend;

    const logicalToTime = (l: number | undefined): number | undefined => {
      const c = candlesRef.current;
      if (l === undefined || !c.length) return undefined;
      const dur = BAR_SECONDS[propsRef.current.interval];
      if (l < 0) return c[0].time + l * dur;
      if (l > c.length - 1) return c[c.length - 1].time + (l - (c.length - 1)) * dur;
      return c[Math.round(l)].time;
    };

    const onMove = (p: MouseEventParams<Time>) => {
      hoverRef.current = p.time !== undefined;
      setLegend(legendAt(p.time as number | undefined));
      const a = anchorRef.current;
      if (a && p.point && s.current.candle) {
        const price = s.current.candle.coordinateToPrice(p.point.y);
        const t = logicalToTime(p.logical as number | undefined);
        if (price !== null && t !== undefined) trend.update({ preview: { t1: a.t, p1: a.p, t2: t, p2: price } });
      }
      measurePanes();
    };
    chart.subscribeCrosshairMove(onMove);

    const onClick = (p: MouseEventParams<Time>) => {
      const P = propsRef.current;
      const candle = s.current.candle;
      if (P.tool === "cursor" || !p.point || !candle) return;
      if (p.paneIndex !== undefined && p.paneIndex !== 0) return;
      const price = candle.coordinateToPrice(p.point.y);
      if (price === null) return;
      if (P.tool === "hline") {
        P.onDrawingsChange({ ...P.drawings, hlines: [...P.drawings.hlines, price] });
        P.onToolDone();
      } else if (P.tool === "alert") {
        P.onCreateAlert(price);
        P.onToolDone();
      } else if (P.tool === "trend") {
        const t = logicalToTime(p.logical as number | undefined);
        if (t === undefined) return;
        const a = anchorRef.current;
        if (!a) {
          anchorRef.current = { t, p: price };
          P.onHint("Click the second point");
        } else if (t !== a.t || price !== a.p) {
          const [p1, p2] = a.t <= t ? [{ t: a.t, p: a.p }, { t, p: price }] : [{ t, p: price }, { t: a.t, p: a.p }];
          P.onDrawingsChange({ ...P.drawings, trends: [...P.drawings.trends, { t1: p1.t, p1: p1.p, t2: p2.t, p2: p2.p }] });
          anchorRef.current = null;
          trend.update({ preview: null });
          P.onHint(null);
          P.onToolDone();
        }
      }
    };
    chart.subscribeClick(onClick);
    // a quick second click is reported as a double-click, so treat it as a click too
    chart.subscribeDblClick(onClick);

    const onRange = (range: LogicalRange | null) => {
      if (!range || range.from > 40 || loadingOlderRef.current || historyDoneRef.current) return;
      const c = candlesRef.current;
      if (!c.length) return;
      const key = keyRef.current;
      const { symbol: sym, interval: iv } = propsRef.current;
      loadingOlderRef.current = true;
      fetchKlines(sym, iv, { endTime: c[0].time * 1000 - 1 })
        .then((older) => {
          if (keyRef.current !== key) return;
          const first = candlesRef.current[0]?.time ?? Infinity;
          const add = older.filter((x) => x.time < first);
          if (older.length < 1000) historyDoneRef.current = true;
          if (!add.length) return;
          candlesRef.current = [...add, ...candlesRef.current];
          s.current.candle?.setData(
            candlesRef.current.map((x) => ({ time: ts(x.time), open: x.open, high: x.high, low: x.low, close: x.close })),
          );
          applyIndicators(true);
        })
        .catch(() => {})
        .finally(() => {
          loadingOlderRef.current = false;
        });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);

    const ro = new ResizeObserver(() => measurePanes());
    ro.observe(el);
    const onViewport = () => measurePanes();
    window.addEventListener("resize", onViewport);
    window.addEventListener("orientationchange", onViewport);
    document.addEventListener("fullscreenchange", onViewport);
    document.addEventListener("webkitfullscreenchange", onViewport);
    const vv = window.visualViewport;
    vv?.addEventListener("resize", onViewport);
    vv?.addEventListener("scroll", onViewport);

    return () => {
      ro.disconnect();
      window.removeEventListener("resize", onViewport);
      window.removeEventListener("orientationchange", onViewport);
      document.removeEventListener("fullscreenchange", onViewport);
      document.removeEventListener("webkitfullscreenchange", onViewport);
      vv?.removeEventListener("resize", onViewport);
      vv?.removeEventListener("scroll", onViewport);
      chart.unsubscribeCrosshairMove(onMove);
      chart.unsubscribeClick(onClick);
      chart.unsubscribeDblClick(onClick);
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.remove();
      chartRef.current = null;
      s.current = {
        candle: null,
        vol: null,
        ma: null,
        ema: null,
        rsi: null,
        macd: null,
        signal: null,
        hist: null,
        compare: null,
      };
    };
  }, [applyIndicators, legendAt, measurePanes]);

  /* ---------------- theme ---------------- */
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const th = THEMES[theme];
    chart.applyOptions({
      layout: {
        background: { type: ColorType.Solid, color: th.bg },
        textColor: th.text,
        panes: {
          separatorColor: th.border,
          separatorHoverColor: theme === "dark" ? "rgba(255,255,255,0.12)" : "rgba(28,25,23,0.12)",
        },
      },
      grid: { vertLines: { color: th.grid }, horzLines: { color: th.grid } },
      crosshair: {
        vertLine: { color: th.crosshair, labelBackgroundColor: th.label },
        horzLine: { color: th.crosshair, labelBackgroundColor: th.label },
      },
      rightPriceScale: { borderColor: th.border },
      leftPriceScale: { borderColor: th.border },
      timeScale: { borderColor: th.border },
    });
  }, [theme]);

  /* ---------------- indicator series layout ---------------- */
  const { volume, ma, ema: emaOn, rsi: rsiOn, macd: macdOn, maPeriod, emaPeriod } = indicators;
  useEffect(() => {
    const chart = chartRef.current;
    const r = s.current;
    if (!chart) return;
    const pf = { type: "price" as const, precision, minMove: 1 / 10 ** precision };

    // Overlays on the main pane
    if (ma && !r.ma)
      r.ma = chart.addSeries(LineSeries, { color: COLORS.ma, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: pf }, 0);
    if (!ma && r.ma) {
      chart.removeSeries(r.ma);
      r.ma = null;
    }
    if (emaOn && !r.ema)
      r.ema = chart.addSeries(LineSeries, { color: COLORS.ema, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, priceFormat: pf }, 0);
    if (!emaOn && r.ema) {
      chart.removeSeries(r.ema);
      r.ema = null;
    }

    // Sub-panes: rebuild from scratch (cheap, keeps indices consistent)
    // Remove series explicitly first: removePane alone can leave their time points in the time scale.
    [r.vol, r.rsi, r.macd, r.signal, r.hist].forEach((x) => x && chart.removeSeries(x));
    r.vol = r.rsi = r.macd = r.signal = r.hist = null;
    while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);
    const keys = ["main"];
    let idx = 1;
    if (volume) {
      r.vol = chart.addSeries(HistogramSeries, { priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: true }, idx++);
      keys.push("volume");
    }
    if (rsiOn) {
      r.rsi = chart.addSeries(LineSeries, { color: COLORS.rsi, lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false, priceFormat: { type: "price", precision: 2, minMove: 0.01 } }, idx);
      for (const lvl of [70, 30])
        r.rsi.createPriceLine({ price: lvl, color: "rgba(126,87,194,0.45)", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: "" });
      idx++;
      keys.push("rsi");
    }
    if (macdOn) {
      const mpf = { type: "price" as const, precision: Math.max(2, precision), minMove: 1 / 10 ** Math.max(2, precision) };
      r.hist = chart.addSeries(HistogramSeries, { priceLineVisible: false, lastValueVisible: false, priceFormat: mpf }, idx);
      r.macd = chart.addSeries(LineSeries, { color: COLORS.macd, lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false, priceFormat: mpf }, idx);
      r.signal = chart.addSeries(LineSeries, { color: COLORS.signal, lineWidth: 2, priceLineVisible: false, crosshairMarkerVisible: false, priceFormat: mpf }, idx);
      idx++;
      keys.push("macd");
    }
    paneKeysRef.current = keys;
    const panes = chart.panes();
    panes[0]?.setStretchFactor(4);
    keys.forEach((k, i) => {
      if (i > 0) panes[i]?.setStretchFactor(k === "volume" ? 0.9 : 1.2);
    });
    applyIndicators(true);
    setLegend(legendAt());
    requestAnimationFrame(measurePanes);
  }, [volume, ma, emaOn, rsiOn, macdOn, maPeriod, emaPeriod, precision, applyIndicators, legendAt, measurePanes]);

  /* ---------------- data feed ---------------- */
  useEffect(() => {
    const chart = chartRef.current;
    const candle = s.current.candle;
    if (!chart || !candle) return;
    const key = `${symbol}:${interval}:${Date.now()}`;
    keyRef.current = key;
    historyDoneRef.current = false;
    loadingOlderRef.current = false;
    candlesRef.current = [];
    candle.setData([]);
    applyIndicators(true);
    setLegend({});
    propsRef.current.onStatus("loading");
    const ac = new AbortController();
    let unsub: (() => void) | null = null;

    fetchKlines(symbol, interval, { signal: ac.signal })
      .then((c) => {
        if (keyRef.current !== key) return;
        candlesRef.current = c;
        historyDoneRef.current = c.length < 1000;
        const prec = pricePrecision(c[c.length - 1]?.close ?? 1);
        candle.applyOptions({ priceFormat: { type: "price", precision: prec, minMove: 1 / 10 ** prec } });
        setPrecision(prec);
        candle.setData(c.map((x) => ({ time: ts(x.time), open: x.open, high: x.high, low: x.low, close: x.close })));
        applyIndicators(true);
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, c.length - 160), to: c.length + 8 });
        setLegend(legendAt());
        setDataVersion((v) => v + 1);
        if (c.length) propsRef.current.onLastCandle(symbol, c[c.length - 1]);

        unsub = subscribe(
          klineStreamPath(symbol, interval),
          (m) => {
            if (keyRef.current !== key) return;
            const k = parseKlineMsg(m);
            const arr = candlesRef.current;
            if (!k || !arr.length) return;
            const last = arr[arr.length - 1];
            if (k.time === last.time) arr[arr.length - 1] = k;
            else if (k.time > last.time) arr.push(k);
            else return;
            candle.update({ time: ts(k.time), open: k.open, high: k.high, low: k.low, close: k.close });
            applyIndicators(false);
            if (!hoverRef.current) setLegend(legendAt());
            propsRef.current.onLastCandle(symbol, k);
          },
          (st) => propsRef.current.onStatus(st),
        );
      })
      .catch((e) => {
        if ((e as Error).name !== "AbortError") propsRef.current.onStatus("error");
      });

    return () => {
      ac.abort();
      unsub?.();
    };
  }, [symbol, interval, applyIndicators, legendAt]);

  /* ---------------- compare symbol ---------------- */
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    compareRef.current = [];
    if (!compare) {
      chart.priceScale("right").applyOptions({ mode: PriceScaleMode.Normal });
      return;
    }
    const series = chart.addSeries(
      LineSeries,
      { color: COLORS.compare, lineWidth: 2, priceLineVisible: false, lastValueVisible: true, title: compare, crosshairMarkerVisible: false },
      0,
    );
    s.current.compare = series;
    chart.priceScale("right").applyOptions({ mode: PriceScaleMode.Percentage });
    const ac = new AbortController();
    let unsub: (() => void) | null = null;
    let alive = true;
    fetchKlines(compare, interval, { signal: ac.signal })
      .then((c) => {
        if (!alive) return;
        compareRef.current = c;
        series.setData(c.map((x) => ({ time: ts(x.time), value: x.close })));
        if (!hoverRef.current) setLegend(legendAt());
        unsub = subscribe(klineStreamPath(compare, interval), (m) => {
          const k = parseKlineMsg(m);
          const arr = compareRef.current;
          if (!k || !arr.length || !alive) return;
          const last = arr[arr.length - 1];
          if (k.time === last.time) arr[arr.length - 1] = k;
          else if (k.time > last.time) arr.push(k);
          else return;
          series.update({ time: ts(k.time), value: k.close });
        });
      })
      .catch(() => {});
    return () => {
      alive = false;
      ac.abort();
      unsub?.();
      if (chartRef.current && s.current.compare === series) {
        chartRef.current.removeSeries(series);
        s.current.compare = null;
      }
    };
  }, [compare, interval, symbol, legendAt]);

  /* ---------------- drawings + alerts ---------------- */
  useEffect(() => {
    const chart = chartRef.current;
    const candle = s.current.candle;
    if (!chart || !candle) return;
    priceLinesRef.current.forEach((l) => candle.removePriceLine(l));
    priceLinesRef.current = [];

    drawings.hlines.forEach((price) =>
      priceLinesRef.current.push(
        candle.createPriceLine({ price, color: COLORS.hline, lineWidth: 1, lineStyle: LineStyle.Solid, axisLabelVisible: true, title: "" }),
      ),
    );
    alerts
      .filter((a) => a.symbol === symbol)
      .forEach((a) =>
        priceLinesRef.current.push(
          candle.createPriceLine({ price: a.price, color: COLORS.alert, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Alert" }),
        ),
      );

    trendRef.current?.update({ lines: drawings.trends, color: theme === "dark" ? COLORS.trendDark : COLORS.trend });
  }, [drawings, alerts, symbol, theme, dataVersion]);

  /* ---------------- tool changes ---------------- */
  useEffect(() => {
    if (tool !== "trend" && anchorRef.current) {
      anchorRef.current = null;
      trendRef.current?.update({ preview: null });
    }
    const P = propsRef.current;
    if (tool === "hline") P.onHint("Tap the chart to place a horizontal line");
    else if (tool === "alert") P.onHint("Tap a price level to set an alert");
    else if (tool === "trend") P.onHint("Tap the first point of the trend line");
    else P.onHint(null);

    /* Disable drag/pan while a drawing tool is active so a tap places the line. */
    const chart = chartRef.current;
    if (chart) {
      const drawing = tool !== "cursor";
      chart.applyOptions({
        handleScroll: {
          mouseWheel: true,
          pressedMouseMove: !drawing,
          horzTouchDrag: !drawing,
          vertTouchDrag: !drawing,
        },
        handleScale: {
          axisPressedMouseMove: !drawing,
          pinch: true,
        },
      });
    }
  }, [tool]);

  /* ---------------- render ---------------- */
  const c = legend.candle;
  const up = c ? c.close >= c.open : true;
  const chg = c && legend.prevClose ? ((c.close - legend.prevClose) / legend.prevClose) * 100 : undefined;
  const tone = up ? "up" : "down";
  const topOf = (k: string) => paneTops.find((p) => p.key === k)?.top;

  return (
    <div className={`chart-wrap ${tool !== "cursor" ? "is-drawing" : ""}`} data-testid="chart-wrap">
      <div ref={containerRef} className="chart-canvas" data-testid="chart-canvas" />
      <div className="legend" style={{ top: (topOf("main") ?? 0) + 10 }}>
        <div className="legend-row">
          <span className="legend-sym">{symbol}</span>
          <span className="legend-dot">·</span>
          <span className="legend-tf">{interval.toUpperCase()}</span>
          <span className="legend-dot">·</span>
          <span className="legend-src">Binance</span>
          {c && (
            <span className={`legend-ohlc ${tone}`}>
              <span>O<b>{fmtPrice(c.open, precision)}</b></span>
              <span>H<b>{fmtPrice(c.high, precision)}</b></span>
              <span>L<b>{fmtPrice(c.low, precision)}</b></span>
              <span>C<b>{fmtPrice(c.close, precision)}</b></span>
              <span><b>{fmtPct(chg)}</b></span>
            </span>
          )}
        </div>
        {ma && (
          <div className="legend-row small">
            <i style={{ background: COLORS.ma }} /> MA {maPeriod} <b style={{ color: COLORS.ma }}>{fmtPrice(legend.ma, precision)}</b>
          </div>
        )}
        {emaOn && (
          <div className="legend-row small">
            <i style={{ background: COLORS.ema }} /> EMA {emaPeriod} <b style={{ color: COLORS.ema }}>{fmtPrice(legend.ema, precision)}</b>
          </div>
        )}
        {compare && (
          <div className="legend-row small">
            <i style={{ background: COLORS.compare }} /> {compare} <b style={{ color: COLORS.compare }}>{fmtPrice(legend.compare)}</b>
          </div>
        )}
      </div>
      {volume && topOf("volume") !== undefined && (
        <div className="legend pane-legend" style={{ top: topOf("volume")! + 6 }}>
          <div className="legend-row small">
            Vol <b className={tone}>{fmtCompact(c?.volume)}</b>
          </div>
        </div>
      )}
      {rsiOn && topOf("rsi") !== undefined && (
        <div className="legend pane-legend" style={{ top: topOf("rsi")! + 6 }}>
          <div className="legend-row small">
            RSI 14 <b style={{ color: COLORS.rsi }}>{legend.rsi?.toFixed(2) ?? "—"}</b>
          </div>
        </div>
      )}
      {macdOn && topOf("macd") !== undefined && (
        <div className="legend pane-legend" style={{ top: topOf("macd")! + 6 }}>
          <div className="legend-row small">
            MACD 12 26 9 <b style={{ color: COLORS.macd }}>{fmtPrice(legend.macd, Math.max(2, precision))}</b>
            <b style={{ color: COLORS.signal }}>{fmtPrice(legend.signal, Math.max(2, precision))}</b>
            <b className={(legend.hist ?? 0) >= 0 ? "up" : "down"}>{fmtPrice(legend.hist, Math.max(2, precision))}</b>
          </div>
        </div>
      )}
    </div>
  );
}
