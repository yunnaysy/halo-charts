"use client";

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import {
  createChart,
  CandlestickSeries,
  HistogramSeries,
  LineSeries,
  BarSeries,
  AreaSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  PriceScaleMode,
  TickMarkType,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type SeriesType,
  type ISeriesMarkersPluginApi,
  type LogicalRange,
  type MouseEventParams,
  type Time,
  type UTCTimestamp,
} from "lightweight-charts";
import {
  BAR_SECONDS,
  fetchKlines,
  fetchSymbolFilters,
  klineStreamPath,
  parseKlineMsg,
  subscribe,
  type Candle,
  type Interval,
  type SymbolFilters,
} from "@/lib/binance";
import { heikinAshi, volumeProfile } from "@/lib/indicators";
import {
  computeIndicator,
  guideLevels,
  isSeparatePane,
  panePrecision,
  plotValueAt,
  type PlotOutput,
  type PlotPoint,
} from "@/lib/indicatorEngine";
import { detectPatterns, supportResistance } from "@/lib/patterns";
import { autoTarget, DEFAULT_FEE_PCT, type PaperAccount } from "@/lib/paper";
import { fmtCompact, fmtPct, fmtPrice, pricePrecision } from "@/lib/format";
import type {
  ChartType,
  Drawings,
  DrawingKind,
  DrawingRef,
  DrawStyle,
  IndicatorInstance,
  PositionShape,
  PriceAlert,
  ScaleMode,
  Theme,
  Tool,
} from "@/lib/types";
import { DEFAULT_STYLE, drawingsCount, indicatorLabel, newDrawingId, removeDrawing } from "@/lib/types";
import { DrawingsPrimitive, VolumeProfilePrimitive, type TP } from "@/lib/drawingsPrimitive";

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

interface SeriesRefs {
  candle: ISeriesApi<"Candlestick"> | null;
  compare: ISeriesApi<"Line"> | null;
}

/** One indicator instance mounted on the chart: its series, pane and last computed plots. */
interface EngineEntry {
  id: string;
  type: IndicatorInstance["type"];
  pane: number;
  series: ISeriesApi<SeriesType>[];
}

/** What the legend needs to know about a mounted indicator (kept in state, not read from refs in render). */
interface LegendPlot {
  id: string;
  type: IndicatorInstance["type"];
  pane: number;
  outs: { key: string; color: string; style: PlotOutput["style"] }[];
}

export interface Legend {
  candle?: Candle;
  prevClose?: number;
  compare?: number;
  /** Indicator values at the hovered bar, keyed by instance id, one per plot. */
  ind?: Record<string, (number | undefined)[]>;
  plots?: LegendPlot[];
}

export type FeedStatus = "loading" | "live" | "connecting" | "offline" | "error";

interface Props {
  symbol: string;
  interval: Interval;
  theme: Theme;
  /** The single indicator registry (see indicatorEngine.ts). */
  indicators: IndicatorInstance[];
  compare: string | null;
  tool: Tool;
  drawings: Drawings;
  alerts: PriceAlert[];
  onToolDone: () => void;
  /** transient=true while dragging a handle: update without adding an undo step. */
  onDrawingsChange: (d: Drawings, opts?: { transient?: boolean }) => void;
  onCreateAlert: (price: number) => void;
  onLastCandle: (symbol: string, c: Candle) => void;
  onStatus: (s: FeedStatus) => void;
  onHint: (msg: string | null) => void;
  selected: DrawingRef | null;
  onSelect: (s: DrawingRef | null) => void;
  chartType?: ChartType;
  scaleMode?: ScaleMode;
  magnet?: boolean;
  drawingsHidden?: boolean;
  drawingsLocked?: boolean;
  drawStyle?: DrawStyle;
  account?: PaperAccount;
  replayIndex?: number | null;
  showPatterns?: boolean;
  showSR?: boolean;
  syncTime?: number;
  syncPrice?: number;
  onCrosshair?: (t?: number, p?: number) => void;
  onExportChart?: (fn: () => void) => void;
  onOpenPaper?: (shape: PositionShape) => void;
  /** Number of bars available (live buffer, or the frozen snapshot while replaying). */
  onSeriesLength?: (n: number) => void;
}

const ts = (t: number) => t as UTCTimestamp;
const toSer = (p: PlotPoint) =>
  p.color ? { time: ts(p.time), value: p.value, color: p.color } : { time: ts(p.time), value: p.value };
const ohlc = (c: Candle[]) => c.map((x) => ({ time: ts(x.time), open: x.open, high: x.high, low: x.low, close: x.close }));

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

const HANDLE_LABEL: Record<string, string> = {
  p1: "start point",
  p2: "end point",
  p3: "channel width",
  price: "price level",
  entry: "entry",
  stop: "stop-loss",
  target: "take-profit",
};

const MOUSE_HIT_PX = 16;
const TOUCH_HIT_PX = 26;

export default function ChartView(props: Props) {
  const { symbol, interval, theme, indicators, compare, tool, drawings, alerts } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const s = useRef<SeriesRefs>({ candle: null, compare: null });
  /** Live candle buffer: only the data feed and history loader write here. */
  const candlesRef = useRef<Candle[]>([]);
  /** Frozen copy taken when replay starts; the live feed never touches it. */
  const replaySnapRef = useRef<Candle[] | null>(null);
  /** The prefix of the snapshot currently shown in replay. */
  const replayViewRef = useRef<Candle[] | null>(null);
  const compareRef = useRef<Candle[]>([]);
  const engineRef = useRef<EngineEntry[]>([]);
  const outsRef = useRef<Record<string, PlotOutput[]>>({});
  const precisionRef = useRef(2);
  const filtersRef = useRef<SymbolFilters | null>(null);
  const vpTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const propsRef = useRef(props);
  const keyRef = useRef("");
  const loadingOlderRef = useRef(false);
  const historyDoneRef = useRef(false);
  const hoverRef = useRef(false);
  const anchorRef = useRef<{ t: number; p: number } | null>(null);
  const priceLinesRef = useRef<IPriceLine[]>([]);
  const drawRef = useRef<DrawingsPrimitive | null>(null);
  const gestureRef = useRef<{ pointerId: number; first: boolean; moved: boolean; startX: number; startY: number } | null>(null);
  type HandleWhich = "p1" | "p2" | "p3" | "price" | "entry" | "stop" | "target";
  const handleDragRef = useRef<{ pointerId: number; kind: DrawingKind; id: string; which: HandleWhich; moved: boolean } | null>(null);
  const [handles, setHandles] = useState<{ which: HandleWhich; x: number; y: number }[]>([]);
  const [textDraft, setTextDraft] = useState<{ t: number; p: number; x: number; y: number; value: string } | null>(null);
  const pointsRef = useRef<TP[]>([]);
  const vpRef = useRef<VolumeProfilePrimitive | null>(null);
  const markersRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null);
  const srLinesRef = useRef<IPriceLine[]>([]);
  const altRef = useRef<ISeriesApi<"Line"> | ISeriesApi<"Area"> | ISeriesApi<"Bar"> | null>(null);
  const paneKeysRef = useRef<string[]>(["main"]);

  const [legend, setLegend] = useState<Legend>({});
  const [paneTops, setPaneTops] = useState<{ key: string; top: number }[]>([]);
  const [dataVersion, setDataVersion] = useState(0);
  const [precision, setPrecision] = useState(2);
  const [filters, setFilters] = useState<SymbolFilters | null>(null);

  /** Candles the chart is showing: the replay slice while replaying, otherwise the live buffer. */
  const dispC = (): Candle[] => replayViewRef.current ?? candlesRef.current;

  useEffect(() => {
    propsRef.current = props;
  });

  const logicalToTime = (l: number | null | undefined): number | undefined => {
    const c = dispC();
    if (l === null || l === undefined || !c.length) return undefined;
    const dur = BAR_SECONDS[propsRef.current.interval];
    if (l < 0) return c[0].time + l * dur;
    if (l > c.length - 1) return c[c.length - 1].time + (l - (c.length - 1)) * dur;
    const lo = Math.floor(l);
    const hi = Math.min(c.length - 1, lo + 1);
    if (lo === hi) return c[lo].time;
    return c[lo].time + (c[hi].time - c[lo].time) * (l - lo);
  };

  const mainPlotRect = (): DOMRect | null => {
    const el = chartRef.current?.panes()[0]?.getHTMLElement();
    if (!el) return null;
    const cells = el.querySelectorAll(":scope > td");
    const plot = (cells[1] ?? cells[0]) as HTMLElement | undefined;
    return plot?.getBoundingClientRect() ?? null;
  };

  const eventToTP = (clientX: number, clientY: number): TP | null => {
    const chart = chartRef.current;
    const candle = s.current.candle;
    const plot = mainPlotRect();
    if (!chart || !candle || !plot) return null;
    if (clientX < plot.left || clientX > plot.right || clientY < plot.top || clientY > plot.bottom) return null;
    const logical = chart.timeScale().coordinateToLogical(clientX - plot.left);
    const price = candle.coordinateToPrice(clientY - plot.top);
    if (price === null) return null;
    const t = logicalToTime(logical as number | null) ?? cLastTime();
    if (t === undefined) return null;
    const p = price;
    if (propsRef.current.magnet) {
      const c = dispC();
      if (c.length) {
        let best = c[0];
        let bd = Math.abs(c[0].time - t);
        for (const x of c) {
          const d = Math.abs(x.time - t);
          if (d < bd) {
            bd = d;
            best = x;
          }
        }
        const levels = [best.open, best.high, best.low, best.close];
        const ys = levels.map((lv) => candle.priceToCoordinate(lv));
        const py = clientY - plot.top;
        let pick: number = Number(p);
        let bestD = 10;
        ys.forEach((y, i) => {
          if (y == null) return;
          const d = Math.abs(y - py);
          if (d < bestD) {
            bestD = d;
            pick = levels[i];
          }
        });
        return { t: best.time, p: pick };
      }
    }
    return { t, p };
  };

  const cLastTime = () => {
    const c = dispC();
    return c[c.length - 1]?.time;
  };

  const significant = (a: TP, b: TP) => {
    const pa = drawRef.current?.toXY(a.t, a.p);
    const pb = drawRef.current?.toXY(b.t, b.p);
    if (pa && pb) return Math.hypot(pa[0] - pb[0], pa[1] - pb[1]) >= 12;
    return a.t !== b.t || Math.abs(a.p - b.p) > 1e-8;
  };

  const layoutHandles = () => {
    const P = propsRef.current;
    const wrap = wrapRef.current;
    const prim = drawRef.current;
    const candle = s.current.candle;
    const plot = mainPlotRect();
    if (!P.selected || !wrap || !plot) {
      setHandles([]);
      return;
    }
    const wr = wrap.getBoundingClientRect();
    const pts: { which: HandleWhich; x: number; y: number }[] = [];
    const pushXY = (xy: [number, number] | null, which: HandleWhich) => {
      if (!xy) return;
      pts.push({ which, x: plot.left - wr.left + xy[0], y: plot.top - wr.top + xy[1] });
    };
    const sel = P.selected;
    const d = P.drawings;
    if (sel.kind === "hline") {
      const h = d.hlines.find((x) => x.id === sel.id);
      if (h) {
        const y = candle?.priceToCoordinate(h.price);
        if (y != null) pts.push({ which: "price", x: 22, y: plot.top - wr.top + y });
      }
    } else if (sel.kind === "text") {
      const t = d.texts.find((x) => x.id === sel.id);
      if (t) pushXY(prim?.toXY(t.t, t.p) ?? null, "p1");
    } else if (sel.kind === "position") {
      const pos = d.positions.find((x) => x.id === sel.id);
      if (pos) {
        pushXY(prim?.toXY(pos.t1, pos.entry) ?? null, "p1");
        pushXY(prim?.toXY(pos.t2, pos.entry) ?? null, "p2");
        pushXY(prim?.toXY((pos.t1 + pos.t2) / 2, pos.entry) ?? null, "entry");
        pushXY(prim?.toXY((pos.t1 + pos.t2) / 2, pos.stop) ?? null, "stop");
        pushXY(prim?.toXY((pos.t1 + pos.t2) / 2, pos.target) ?? null, "target");
      }
    } else if (sel.kind === "channel") {
      const ch = d.channels.find((x) => x.id === sel.id);
      if (ch) {
        pushXY(prim?.toXY(ch.t1, ch.p1) ?? null, "p1");
        pushXY(prim?.toXY(ch.t2, ch.p2) ?? null, "p2");
        pushXY(prim?.toXY(ch.t3, ch.p3) ?? null, "p3");
      }
    } else if (sel.kind === "brush") {
      const b = d.brushes.find((x) => x.id === sel.id);
      if (b && b.points.length) {
        pushXY(prim?.toXY(b.points[0].t, b.points[0].p) ?? null, "p1");
        pushXY(prim?.toXY(b.points[b.points.length - 1].t, b.points[b.points.length - 1].p) ?? null, "p2");
      }
    } else {
      const map: Record<string, { id: string; t1: number; p1: number; t2: number; p2: number }[] | undefined> = {
        trend: d.trends, ray: d.rays, fib: d.fibs, fibext: d.fibexts, arrow: d.arrows, rect: d.rects, measure: d.measures,
      };
      const list = map[sel.kind];
      const ln = list?.find((x) => x.id === sel.id);
      if (ln) {
        pushXY(prim?.toXY(ln.t1, ln.p1) ?? null, "p1");
        pushXY(prim?.toXY(ln.t2, ln.p2) ?? null, "p2");
      }
    }
    setHandles(pts);
  };

  /* ---------------- legend helpers ---------------- */
  const legendAt = useCallback((time?: number): Legend => {
    const c = replayViewRef.current ?? candlesRef.current;
    if (!c.length) return {};
    let i = time === undefined ? c.length - 1 : idxAt(c, time);
    if (i < 0) i = c.length - 1;
    const t = c[i].time;
    const ind: Record<string, (number | undefined)[]> = {};
    const plots: LegendPlot[] = [];
    for (const e of engineRef.current) {
      const outs = outsRef.current[e.id] ?? [];
      ind[e.id] = outs.map((o) => plotValueAt(o.data, t));
      plots.push({ id: e.id, type: e.type, pane: e.pane, outs: outs.map((o) => ({ key: o.key, color: o.color, style: o.style })) });
    }
    const j = idxAt(compareRef.current, t);
    return {
      candle: c[i],
      prevClose: i > 0 ? c[i - 1].close : undefined,
      compare: j >= 0 ? compareRef.current[j].close : undefined,
      ind,
      plots,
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

  /* ---------------- data → series (single render pipeline) ---------------- */
  /** Main price series + the alternate line/area/bar series, from the displayed candles. */
  const renderMain = useCallback((lastOnly = false) => {
    const main = s.current.candle;
    if (!main) return;
    const c = replayViewRef.current ?? candlesRef.current;
    const type = propsRef.current.chartType ?? "candles";
    const vis = type === "heikin" ? heikinAshi(c) : c;
    const alt = altRef.current;
    const isBar = !!alt && "thinBars" in (alt.options() as object);
    if (lastOnly && vis.length) {
      const k = vis[vis.length - 1];
      try {
        main.update({ time: ts(k.time), open: k.open, high: k.high, low: k.low, close: k.close });
        if (alt && isBar) (alt as ISeriesApi<"Bar">).update({ time: ts(k.time), open: k.open, high: k.high, low: k.low, close: k.close });
        else if (alt) (alt as ISeriesApi<"Line">).update({ time: ts(k.time), value: k.close });
        return;
      } catch {
        /* fall through to a full setData */
      }
    }
    const rows = ohlc(vis);
    main.setData(rows);
    if (alt && isBar) (alt as ISeriesApi<"Bar">).setData(rows);
    else if (alt) (alt as ISeriesApi<"Line">).setData(vis.map((x) => ({ time: ts(x.time), value: x.close })));
  }, []);

  /** Recompute every mounted indicator from the displayed candles. full=false only pushes the last point. */
  const renderIndicators = useCallback((full: boolean) => {
    const c = replayViewRef.current ?? candlesRef.current;
    const insts = propsRef.current.indicators;
    for (const e of engineRef.current) {
      const inst = insts.find((i) => i.id === e.id);
      if (!inst) continue;
      let outs: PlotOutput[] = [];
      try {
        outs = computeIndicator(inst, c);
      } catch {
        outs = [];
      }
      outsRef.current[e.id] = outs;
      outs.forEach((o, k) => {
        const ser = e.series[k];
        if (!ser) return;
        const last = o.data[o.data.length - 1];
        if (!full && last) {
          try {
            ser.update(toSer(last) as never);
            return;
          } catch {
            /* out-of-order: fall back to full */
          }
        }
        ser.setData(o.data.map(toSer) as never);
      });
    }
  }, []);

  /** Volume profile over the visible range of the displayed candles. */
  const renderVP = useCallback(() => {
    const chart = chartRef.current;
    const vp = vpRef.current;
    if (!chart || !vp) return;
    const inst = propsRef.current.indicators.find((i) => i.type === "vp" && i.visible);
    const c = replayViewRef.current ?? candlesRef.current;
    if (!inst || !c.length) {
      vp.update([]);
      return;
    }
    const range = chart.timeScale().getVisibleLogicalRange();
    const from = range ? Math.max(0, Math.floor(range.from)) : 0;
    const to = range ? Math.min(c.length, Math.ceil(range.to) + 1) : c.length;
    vp.update(to > from ? volumeProfile(c.slice(from, to), inst.params.bins || 24) : []);
  }, []);

  /** Support/resistance lines and candlestick-pattern markers from the displayed candles. */
  const renderOverlays = useCallback(() => {
    const candle = s.current.candle;
    if (!candle) return;
    const P = propsRef.current;
    const c = replayViewRef.current ?? candlesRef.current;
    srLinesRef.current.forEach((l) => {
      try {
        candle.removePriceLine(l);
      } catch {
        /* */
      }
    });
    srLinesRef.current = [];
    if (P.showSR && c.length) {
      for (const lv of supportResistance(c)) {
        srLinesRef.current.push(
          candle.createPriceLine({
            price: lv.price,
            color: lv.kind === "support" ? "rgba(8,153,129,0.7)" : "rgba(242,54,69,0.7)",
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: lv.kind === "support" ? "S" : "R",
          }),
        );
      }
    }
    if (markersRef.current) {
      markersRef.current.setMarkers(
        P.showPatterns && c.length
          ? detectPatterns(c).map((p) => ({
              time: ts(p.time),
              position: p.direction === "bear" ? "aboveBar" : "belowBar",
              color: p.direction === "bear" ? COLORS.down : p.direction === "bull" ? COLORS.up : "#6B6A68",
              shape: p.direction === "bear" ? "arrowDown" : p.direction === "bull" ? "arrowUp" : "circle",
              text: p.name,
            }))
          : [],
      );
    }
    renderVP();
  }, [renderVP]);

  /** Everything derived from candles, in one place. Called whenever the displayed data set changes. */
  const renderAll = useCallback(() => {
    renderMain();
    renderIndicators(true);
    renderOverlays();
    if (!hoverRef.current) setLegend(legendAt());
    drawRef.current?.update({});
  }, [renderMain, renderIndicators, renderOverlays, legendAt]);

  /** (Re)mount indicator series and panes. Called when the set/visibility/colour of indicators changes. */
  const buildEngine = useCallback(() => {
    const chart = chartRef.current;
    if (!chart) return;
    for (const e of engineRef.current)
      for (const ser of e.series) {
        try {
          chart.removeSeries(ser);
        } catch {
          /* already gone */
        }
      }
    engineRef.current = [];
    outsRef.current = {};
    while (chart.panes().length > 1) chart.removePane(chart.panes().length - 1);
    const prec = precisionRef.current;
    const keys = ["main"];
    let paneIdx = 1;
    for (const inst of propsRef.current.indicators) {
      if (!inst.visible) continue;
      const sep = isSeparatePane(inst.type);
      const pane = sep ? paneIdx : 0;
      let shapes: PlotOutput[] = [];
      try {
        shapes = computeIndicator(inst, []);
      } catch {
        shapes = [];
      }
      const pp = panePrecision(inst.type, prec);
      const priceFormat =
        pp === "volume" ? { type: "volume" as const } : { type: "price" as const, precision: pp, minMove: 1 / 10 ** pp };
      const series: ISeriesApi<SeriesType>[] = shapes.map((o) =>
        o.style === "line"
          ? chart.addSeries(
              LineSeries,
              {
                color: o.color,
                lineWidth: (o.width ?? 2) as 1 | 2,
                priceLineVisible: false,
                lastValueVisible: sep,
                crosshairMarkerVisible: false,
                priceFormat,
              },
              pane,
            )
          : chart.addSeries(HistogramSeries, { priceFormat, priceLineVisible: false, lastValueVisible: o.style === "volume" }, pane),
      );
      if (series[0])
        for (const lvl of guideLevels(inst.type))
          series[0].createPriceLine({ price: lvl, color: "rgba(107,106,104,0.45)", lineStyle: LineStyle.Dashed, lineWidth: 1, axisLabelVisible: false, title: "" });
      engineRef.current.push({ id: inst.id, type: inst.type, pane, series });
      if (sep && series.length) {
        keys.push(inst.id);
        paneIdx++;
      }
    }
    paneKeysRef.current = keys;
    const panes = chart.panes();
    panes[0]?.setStretchFactor(4);
    keys.forEach((k, i) => {
      const type = engineRef.current.find((e) => e.id === k)?.type;
      if (i > 0) panes[i]?.setStretchFactor(type === "volume" ? 0.9 : 1.2);
    });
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
    if (process.env.NODE_ENV !== "production") (window as unknown as { __halo: unknown }).__halo = { chart, s, candlesRef, drawRef };
    s.current.candle = chart.addSeries(CandlestickSeries, {
      upColor: COLORS.up,
      downColor: COLORS.down,
      wickUpColor: COLORS.up,
      wickDownColor: COLORS.down,
      borderVisible: false,
    });
    const drawingsPrim = new DrawingsPrimitive(
      () => replayViewRef.current ?? candlesRef.current,
      () => BAR_SECONDS[propsRef.current.interval],
    );
    s.current.candle.attachPrimitive(drawingsPrim);
    drawRef.current = drawingsPrim;
    const vp = new VolumeProfilePrimitive();
    s.current.candle.attachPrimitive(vp);
    vpRef.current = vp;
    markersRef.current = createSeriesMarkers(s.current.candle, []);

    const onMove = (p: MouseEventParams<Time>) => {
      hoverRef.current = p.time !== undefined;
      setLegend(legendAt(p.time as number | undefined));
      measurePanes();
      const price = p.point && s.current.candle ? s.current.candle.coordinateToPrice(p.point.y) : null;
      propsRef.current.onCrosshair?.(p.time as number | undefined, price ?? undefined);
    };
    chart.subscribeCrosshairMove(onMove);

    const onClick = (p: MouseEventParams<Time>) => {
      const P = propsRef.current;
      if (P.tool !== "cursor" || !p.point) return;
      if (p.paneIndex !== undefined && p.paneIndex !== 0) {
        P.onSelect(null);
        return;
      }
      const candle = s.current.candle;
      let best: { ref: DrawingRef; dist: number } | null = null;
      if (candle) {
        for (const h of P.drawings.hlines) {
          const y = candle.priceToCoordinate(h.price);
          if (y == null) continue;
          const dist = Math.abs(y - p.point.y);
          if (dist <= (drawRef.current?.hitPx ?? MOUSE_HIT_PX) && (!best || dist < best.dist)) best = { ref: { kind: "hline", id: h.id }, dist };
        }
      }
      const primHit = drawRef.current?.hitAt(p.point.x, p.point.y);
      if (primHit && (!best || primHit.dist < best.dist)) best = { ref: { kind: primHit.kind, id: primHit.id }, dist: primHit.dist };
      P.onSelect(best ? best.ref : null);
    };
    chart.subscribeClick(onClick);

    const onRange = (range: LogicalRange | null) => {
      // Volume profile follows the visible range (debounced).
      if (vpTimerRef.current) clearTimeout(vpTimerRef.current);
      vpTimerRef.current = setTimeout(renderVP, 120);
      // Replay works on a frozen snapshot: never page in more history while replaying.
      if (replaySnapRef.current) return;
      if (!range || range.from > 40 || loadingOlderRef.current || historyDoneRef.current) return;
      const c = candlesRef.current;
      if (!c.length) return;
      const key = keyRef.current;
      const { symbol: sym, interval: iv } = propsRef.current;
      loadingOlderRef.current = true;
      fetchKlines(sym, iv, { endTime: c[0].time * 1000 - 1 })
        .then((older) => {
          if (keyRef.current !== key || replaySnapRef.current) return;
          const first = candlesRef.current[0]?.time ?? Infinity;
          const add = older.filter((x) => x.time < first);
          if (older.length < 1000) historyDoneRef.current = true;
          if (!add.length) return;
          candlesRef.current = [...add, ...candlesRef.current];
          // One pipeline: candles, alt series, indicators, S/R, patterns, VP and legend all refresh together.
          renderAll();
          setDataVersion((v) => v + 1);
          propsRef.current.onSeriesLength?.(candlesRef.current.length);
        })
        .catch((e) => console.warn("Halo: loading older bars failed", e))
        .finally(() => {
          loadingOlderRef.current = false;
        });
    };
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);

    const ro = new ResizeObserver(() => measurePanes());
    ro.observe(el);
    // Remember the input type so taps on touch screens get a larger hit area for selection.
    const onPointerDownCapture = (e: PointerEvent) => {
      if (drawRef.current) drawRef.current.hitPx = e.pointerType === "touch" || e.pointerType === "pen" ? TOUCH_HIT_PX : MOUSE_HIT_PX;
    };
    el.addEventListener("pointerdown", onPointerDownCapture, true);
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
      el.removeEventListener("pointerdown", onPointerDownCapture, true);
      if (vpTimerRef.current) clearTimeout(vpTimerRef.current);
      window.removeEventListener("resize", onViewport);
      window.removeEventListener("orientationchange", onViewport);
      document.removeEventListener("fullscreenchange", onViewport);
      document.removeEventListener("webkitfullscreenchange", onViewport);
      vv?.removeEventListener("resize", onViewport);
      vv?.removeEventListener("scroll", onViewport);
      chart.unsubscribeCrosshairMove(onMove);
      chart.unsubscribeClick(onClick);
      drawRef.current = null;
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      chart.remove();
      chartRef.current = null;
      engineRef.current = [];
      s.current = { candle: null, compare: null };
    };
  }, [legendAt, measurePanes, renderAll, renderVP]);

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

  /* ---------------- indicator engine ---------------- */
  // Structure (which series / panes exist) only changes with the set, visibility, colour or precision.
  const structKey = JSON.stringify(indicators.filter((i) => i.visible).map((i) => [i.id, i.type, i.color]));
  const paramsKey = JSON.stringify(indicators.map((i) => [i.id, i.params]));
  useEffect(() => {
    precisionRef.current = precision;
    buildEngine();
    renderIndicators(true);
    renderVP();
    if (!hoverRef.current) setLegend(legendAt());
    requestAnimationFrame(measurePanes);
  }, [structKey, precision, buildEngine, renderIndicators, renderVP, legendAt, measurePanes]);

  useEffect(() => {
    renderIndicators(true);
    renderVP();
    if (!hoverRef.current) setLegend(legendAt());
  }, [paramsKey, renderIndicators, renderVP, legendAt]);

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
    replaySnapRef.current = null;
    replayViewRef.current = null;
    renderAll();
    setLegend({});
    propsRef.current.onStatus("loading");
    const ac = new AbortController();
    let unsub: (() => void) | null = null;

    const applyPrecision = (prec: number) => {
      const p = Math.max(0, Math.min(8, prec));
      candle.applyOptions({ priceFormat: { type: "price", precision: p, minMove: 1 / 10 ** p } });
      altRef.current?.applyOptions({ priceFormat: { type: "price", precision: p, minMove: 1 / 10 ** p } });
      precisionRef.current = p;
      setPrecision(p);
    };
    // Exchange trading rules: tick size drives price precision and paper-trade rounding.
    filtersRef.current = null;
    setFilters(null);
    fetchSymbolFilters(symbol).then((f) => {
      if (keyRef.current !== key || !f) return;
      filtersRef.current = f;
      setFilters(f);
      applyPrecision(f.pricePrecision);
    });

    fetchKlines(symbol, interval, { signal: ac.signal })
      .then((c) => {
        if (keyRef.current !== key) return;
        candlesRef.current = c;
        historyDoneRef.current = c.length < 1000;
        applyPrecision(filtersRef.current?.pricePrecision ?? pricePrecision(c[c.length - 1]?.close ?? 1));
        renderAll();
        chart.timeScale().setVisibleLogicalRange({ from: Math.max(0, c.length - 160), to: c.length + 8 });
        setLegend(legendAt());
        setDataVersion((v) => v + 1);
        propsRef.current.onSeriesLength?.(c.length);
        if (c.length) propsRef.current.onLastCandle(symbol, c[c.length - 1]);

        unsub = subscribe(
          klineStreamPath(symbol, interval),
          (m) => {
            if (keyRef.current !== key) return;
            const k = parseKlineMsg(m);
            const arr = candlesRef.current;
            if (!k || !arr.length) return;
            const last = arr[arr.length - 1];
            let isNew = false;
            if (k.time === last.time) arr[arr.length - 1] = k;
            else if (k.time > last.time) {
              arr.push(k);
              isNew = true;
            } else return;
            // Paper trading and alerts always follow the live market.
            propsRef.current.onLastCandle(symbol, k);
            // Replay isolation: the live buffer keeps updating, but nothing on screen changes.
            if (replaySnapRef.current) return;
            renderMain(true);
            renderIndicators(false);
            if (isNew) {
              renderOverlays();
              propsRef.current.onSeriesLength?.(arr.length);
            }
            if (!hoverRef.current) setLegend(legendAt());
          },
          (st) => propsRef.current.onStatus(st),
        );
      })
      .catch((e) => {
        if ((e as Error).name !== "AbortError") propsRef.current.onStatus("error");
      });

    return () => {
      // Invalidate any in-flight responses (klines, older history, exchange filters) for this feed.
      if (keyRef.current === key) keyRef.current = "";
      ac.abort();
      unsub?.();
    };
  }, [symbol, interval, legendAt, renderAll, renderMain, renderIndicators, renderOverlays]);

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

    const selectedH = props.selected?.kind === "hline" ? props.selected.id : null;
    drawings.hlines.forEach((h) =>
      priceLinesRef.current.push(
        candle.createPriceLine({
          price: h.price,
          color: COLORS.hline,
          lineWidth: h.id === selectedH ? 2 : 1,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: "",
        }),
      ),
    );
    alerts
      .filter((a) => a.symbol === symbol)
      .forEach((a) =>
        priceLinesRef.current.push(
          candle.createPriceLine({ price: a.price, color: COLORS.alert, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: "Alert" }),
        ),
      );

    const ink = theme === "dark" ? COLORS.trendDark : COLORS.trend;
    drawRef.current?.update({
      drawings,
      color: props.drawStyle?.color || ink,
      labelColor: ink,
      fibFill: theme === "dark" ? "rgba(231,229,228,0.12)" : "rgba(28,25,23,0.07)",
      selectedId: props.selected && props.selected.kind !== "hline" ? props.selected.id : null,
      hidden: !!props.drawingsHidden,
      account: props.account ?? { balance: 10000, riskPct: 1, feePct: DEFAULT_FEE_PCT, slippagePct: 0 },
      tickSize: filters?.tickSize ?? 1 / 10 ** precision,
      filters,
    });
    requestAnimationFrame(layoutHandles);
  }, [drawings, alerts, symbol, theme, dataVersion, props.selected, props.drawingsHidden, props.account, props.drawStyle, precision, filters]);

  /* ---------------- tool changes ---------------- */
  useEffect(() => {
    const keep = tool === "trend" || tool === "ray" || tool === "fib" || tool === "fibext" || tool === "arrow" || tool === "rect" || tool === "measure" || tool === "channel" || tool === "long" || tool === "short" || tool === "brush" || tool === "text";
    if (!keep && (anchorRef.current || pointsRef.current.length)) {
      anchorRef.current = null;
      pointsRef.current = [];
      drawRef.current?.update({ preview: null });
    }
    const P = propsRef.current;
    if (tool !== "cursor") P.onSelect(null);
    const hints: Partial<Record<Tool, string>> = {
      hline: "Tap the chart to place a horizontal line",
      alert: "Tap a price level to set an alert",
      trend: "Tap two points, or drag, to draw a trend line",
      ray: "Tap two points, or drag, to draw a ray",
      fib: "Tap two points, or drag, to draw a Fibonacci retracement",
      fibext: "Tap two points, or drag, to draw a Fibonacci extension",
      arrow: "Tap two points, or drag, to draw an arrow",
      rect: "Tap two corners, or drag, to draw a rectangle",
      measure: "Tap two points, or drag, to measure a price range",
      channel: "Tap two points for the base, then a third for the channel width",
      long: "Tap entry, then drag or tap the stop. Take-profit is set at 2R and can be dragged.",
      short: "Tap entry, then drag or tap the stop. Take-profit is set at 2R and can be dragged.",
      brush: "Drag to sketch a freehand brush stroke",
      text: "Tap the chart to place a text note",
    };
    P.onHint(hints[tool] ?? null);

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


  const styleOf = () => propsRef.current.drawStyle ?? DEFAULT_STYLE;

  const TWO_POINT = new Set<Tool>(["trend", "ray", "fib", "fibext", "arrow", "rect", "measure"]);

  const commitTwoPoint = (a: TP, b: TP, kind: "trend" | "ray" | "fib" | "fibext" | "arrow" | "rect" | "measure") => {
    const P = propsRef.current;
    const line = { id: newDrawingId(), t1: a.t, p1: a.p, t2: b.t, p2: b.p, style: styleOf() };
    const next = { ...P.drawings };
    if (kind === "trend") next.trends = [...next.trends, line];
    else if (kind === "ray") next.rays = [...next.rays, line];
    else if (kind === "fib") next.fibs = [...next.fibs, line];
    else if (kind === "fibext") next.fibexts = [...(next.fibexts ?? []), line];
    else if (kind === "arrow") next.arrows = [...(next.arrows ?? []), line];
    else if (kind === "rect") next.rects = [...(next.rects ?? []), line];
    else next.measures = [...(next.measures ?? []), line];
    P.onDrawingsChange(next);
    anchorRef.current = null;
    pointsRef.current = [];
    gestureRef.current = null;
    drawRef.current?.update({ preview: null });
    P.onHint(null);
    P.onToolDone();
  };

  const commitPosition = (entry: TP, stopP: number, targetP: number, side: "long" | "short") => {
    const P = propsRef.current;
    const dur = BAR_SECONDS[P.interval] * 24;
    const shape = {
      id: newDrawingId(),
      side,
      t1: entry.t,
      t2: entry.t + dur,
      entry: entry.p,
      stop: stopP,
      target: targetP,
      style: styleOf(),
    };
    P.onDrawingsChange({ ...P.drawings, positions: [...(P.drawings.positions ?? []), shape] });
    P.onSelect({ kind: "position", id: shape.id });
    anchorRef.current = null;
    pointsRef.current = [];
    gestureRef.current = null;
    drawRef.current?.update({ preview: null });
    P.onHint(null);
    P.onToolDone();
  };

  const updatePreview = (a: TP, b: TP) => {
    const tool = propsRef.current.tool;
    if (TWO_POINT.has(tool)) {
      drawRef.current?.update({ preview: { kind: tool as "trend", t1: a.t, p1: a.p, t2: b.t, p2: b.p, style: styleOf() } });
    } else if (tool === "channel") {
      const pts = pointsRef.current;
      if (pts.length >= 2) drawRef.current?.update({ preview: { kind: "channel", t1: pts[0].t, p1: pts[0].p, t2: pts[1].t, p2: pts[1].p, t3: b.t, p3: b.p, style: styleOf() } });
      else drawRef.current?.update({ preview: { kind: "channel", t1: a.t, p1: a.p, t2: b.t, p2: b.p, style: styleOf() } });
    } else if (tool === "long" || tool === "short") {
      const stop = b.p;
      const target = autoTarget(tool, a.p, stop);
      const dur = BAR_SECONDS[propsRef.current.interval] * 24;
      drawRef.current?.update({
        preview: { kind: "position", side: tool, t1: a.t, t2: Math.max(a.t + dur, b.t), entry: a.p, stop, target, style: styleOf() },
      });
    }
  };

  const onDrawPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    if (propsRef.current.drawingsLocked && propsRef.current.tool === "cursor") return;
    const tp = eventToTP(e.clientX, e.clientY);
    if (!tp) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
    const tool = propsRef.current.tool;
    if (tool === "hline" || tool === "alert") {
      gestureRef.current = { pointerId: e.pointerId, first: true, moved: false, startX: e.clientX, startY: e.clientY };
      anchorRef.current = tp;
      return;
    }
    if (tool === "text") {
      const wrap = wrapRef.current?.getBoundingClientRect();
      setTextDraft({ t: tp.t, p: tp.p, x: e.clientX - (wrap?.left ?? 0), y: e.clientY - (wrap?.top ?? 0), value: "" });
      return;
    }
    if (tool === "brush") {
      pointsRef.current = [tp];
      gestureRef.current = { pointerId: e.pointerId, first: true, moved: false, startX: e.clientX, startY: e.clientY };
      drawRef.current?.update({ preview: { kind: "brush", points: [tp], style: styleOf() } });
      return;
    }
    if (tool === "channel") {
      gestureRef.current = { pointerId: e.pointerId, first: pointsRef.current.length === 0, moved: false, startX: e.clientX, startY: e.clientY };
      if (pointsRef.current.length === 0) {
        pointsRef.current = [tp];
        anchorRef.current = tp;
        updatePreview(tp, tp);
      } else if (pointsRef.current.length === 1) {
        updatePreview(pointsRef.current[0], tp);
      } else {
        updatePreview(pointsRef.current[0], tp);
      }
      return;
    }
    if (tool === "long" || tool === "short" || TWO_POINT.has(tool)) {
      if (!anchorRef.current) {
        anchorRef.current = tp;
        gestureRef.current = { pointerId: e.pointerId, first: true, moved: false, startX: e.clientX, startY: e.clientY };
        updatePreview(tp, tp);
        propsRef.current.onHint(tool === "long" || tool === "short" ? "Drag or tap the stop-loss" : "Tap the second point, or drag");
      } else {
        gestureRef.current = { pointerId: e.pointerId, first: false, moved: false, startX: e.clientX, startY: e.clientY };
        updatePreview(anchorRef.current, tp);
      }
    }
  };

  const onDrawPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g && g.pointerId === e.pointerId && Math.hypot(e.clientX - g.startX, e.clientY - g.startY) >= 8) g.moved = true;
    const tp = eventToTP(e.clientX, e.clientY);
    if (!tp) return;
    const tool = propsRef.current.tool;
    if (tool === "brush" && pointsRef.current.length) {
      const last = pointsRef.current[pointsRef.current.length - 1];
      if (significant(last, tp) || true) {
        pointsRef.current = [...pointsRef.current, tp];
        drawRef.current?.update({ preview: { kind: "brush", points: pointsRef.current, style: styleOf() } });
      }
      return;
    }
    const a = anchorRef.current ?? pointsRef.current[0];
    if (a) updatePreview(a, tp);
  };

  const onDrawPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (g && g.pointerId !== e.pointerId) return;
    const tp = eventToTP(e.clientX, e.clientY) ?? (anchorRef.current && g?.moved ? null : anchorRef.current);
    const tool = propsRef.current.tool;
    const a = anchorRef.current;
    if (tool === "hline" || tool === "alert") {
      const price = tp?.p ?? a?.p;
      if (price !== undefined) {
        if (tool === "hline") {
          propsRef.current.onDrawingsChange({
            ...propsRef.current.drawings,
            hlines: [...propsRef.current.drawings.hlines, { id: newDrawingId(), price, style: styleOf() }],
          });
        } else propsRef.current.onCreateAlert(price);
        propsRef.current.onHint(null);
        propsRef.current.onToolDone();
      }
      anchorRef.current = null;
      gestureRef.current = null;
      return;
    }
    if (tool === "brush") {
      const pts = pointsRef.current;
      if (pts.length >= 2) {
        propsRef.current.onDrawingsChange({
          ...propsRef.current.drawings,
          brushes: [...(propsRef.current.drawings.brushes ?? []), { id: newDrawingId(), points: pts, style: styleOf() }],
        });
        propsRef.current.onToolDone();
      }
      pointsRef.current = [];
      gestureRef.current = null;
      drawRef.current?.update({ preview: null });
      return;
    }
    if (tool === "channel") {
      if (!tp) { gestureRef.current = null; return; }
      if (pointsRef.current.length === 0 && a) pointsRef.current = [a];
      if (pointsRef.current.length === 1) {
        if (g?.first && !g.moved) { gestureRef.current = null; return; }
        if (significant(pointsRef.current[0], tp)) {
          pointsRef.current = [pointsRef.current[0], tp];
          propsRef.current.onHint("Tap the third point to set channel width");
        }
        gestureRef.current = null;
        return;
      }
      if (pointsRef.current.length >= 2) {
        const [p1, p2] = pointsRef.current;
        if (g?.first && !g.moved && pointsRef.current.length === 2) {
          /* wait for third tap after first line */
        }
        propsRef.current.onDrawingsChange({
          ...propsRef.current.drawings,
          channels: [...(propsRef.current.drawings.channels ?? []), { id: newDrawingId(), t1: p1.t, p1: p1.p, t2: p2.t, p2: p2.p, t3: tp.t, p3: tp.p, style: styleOf() }],
        });
        pointsRef.current = [];
        anchorRef.current = null;
        gestureRef.current = null;
        drawRef.current?.update({ preview: null });
        propsRef.current.onHint(null);
        propsRef.current.onToolDone();
      }
      return;
    }
    if ((tool === "long" || tool === "short") && a) {
      if (!tp) { gestureRef.current = null; return; }
      if (g?.first && !g.moved) {
        gestureRef.current = null;
        updatePreview(a, a);
        propsRef.current.onHint("Drag or tap the stop-loss");
        return;
      }
      if (Math.abs(tp.p - a.p) < 1e-12) { gestureRef.current = null; return; }
      commitPosition(a, tp.p, autoTarget(tool, a.p, tp.p), tool);
      return;
    }
    if (!TWO_POINT.has(tool) || !a) {
      gestureRef.current = null;
      return;
    }
    if (!tp) { gestureRef.current = null; return; }
    if (g?.first && !g.moved) {
      gestureRef.current = null;
      updatePreview(a, a);
      propsRef.current.onHint("Tap the second point, or drag");
      return;
    }
    if (significant(a, tp)) commitTwoPoint(a, tp, tool as "trend");
    else {
      gestureRef.current = null;
      propsRef.current.onHint("Tap the second point, or drag");
    }
  };

  const onHandlePointerDown = (e: ReactPointerEvent<HTMLButtonElement>, which: HandleWhich) => {
    e.preventDefault();
    e.stopPropagation();
    if (propsRef.current.drawingsLocked) return;
    const sel = propsRef.current.selected;
    if (!sel) return;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic or already-released pointer */
    }
    handleDragRef.current = { pointerId: e.pointerId, kind: sel.kind, id: sel.id, which, moved: false };
  };

  const onHandlePointerMove = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = handleDragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    const tp = eventToTP(e.clientX, e.clientY);
    if (!tp) return;
    const P0 = propsRef.current;
    // First move of a drag records one undo step; the rest of the drag is transient.
    const transient = d.moved;
    d.moved = true;
    const P = { ...P0, onDrawingsChange: (next: Drawings) => P0.onDrawingsChange(next, { transient }) };
    if (d.kind === "hline") {
      P.onDrawingsChange({ ...P.drawings, hlines: P.drawings.hlines.map((h) => (h.id === d.id ? { ...h, price: tp.p } : h)) });
      return;
    }
    if (d.kind === "position") {
      P.onDrawingsChange({
        ...P.drawings,
        positions: (P.drawings.positions ?? []).map((pos) => {
          if (pos.id !== d.id) return pos;
          if (d.which === "p1") return { ...pos, t1: tp.t };
          if (d.which === "p2") return { ...pos, t2: tp.t };
          if (d.which === "entry") return { ...pos, entry: tp.p };
          if (d.which === "stop") return { ...pos, stop: tp.p };
          if (d.which === "target") return { ...pos, target: tp.p };
          return pos;
        }),
      });
      return;
    }
    if (d.kind === "channel") {
      P.onDrawingsChange({
        ...P.drawings,
        channels: (P.drawings.channels ?? []).map((ch) =>
          ch.id !== d.id ? ch : d.which === "p1" ? { ...ch, t1: tp.t, p1: tp.p } : d.which === "p2" ? { ...ch, t2: tp.t, p2: tp.p } : { ...ch, t3: tp.t, p3: tp.p },
        ),
      });
      return;
    }
    if (d.kind === "text") {
      P.onDrawingsChange({ ...P.drawings, texts: (P.drawings.texts ?? []).map((t) => (t.id === d.id ? { ...t, t: tp.t, p: tp.p } : t)) });
      return;
    }
    const key = d.kind === "trend" ? "trends" : d.kind === "ray" ? "rays" : d.kind === "fib" ? "fibs" : d.kind === "fibext" ? "fibexts" : d.kind === "arrow" ? "arrows" : d.kind === "rect" ? "rects" : d.kind === "measure" ? "measures" : null;
    if (!key) return;
    P.onDrawingsChange({
      ...P.drawings,
      [key]: (P.drawings[key] as { id: string; t1: number; p1: number; t2: number; p2: number }[]).map((ln) =>
        ln.id === d.id ? { ...ln, ...(d.which === "p1" ? { t1: tp.t, p1: tp.p } : { t2: tp.t, p2: tp.p }) } : ln,
      ),
    });
  };

  const onHandlePointerUp = (e: ReactPointerEvent<HTMLButtonElement>) => {
    const d = handleDragRef.current;
    if (d && d.pointerId === e.pointerId) handleDragRef.current = null;
  };

  /* Keep endpoint handles glued to the chart when the user pans or zooms. */
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const onRange = () => layoutHandles();
    chart.timeScale().subscribeVisibleLogicalRangeChange(onRange);
    const ro = new ResizeObserver(() => layoutHandles());
    if (wrapRef.current) ro.observe(wrapRef.current);
    layoutHandles();
    return () => {
      chart.timeScale().unsubscribeVisibleLogicalRangeChange(onRange);
      ro.disconnect();
    };
  }, [props.selected, drawings, dataVersion]);


  /* ---------------- scale, extras, patterns, replay, export ---------------- */
  useEffect(() => {
    const chart = chartRef.current;
    if (!chart) return;
    const mode = props.scaleMode === "log" ? PriceScaleMode.Logarithmic : props.scaleMode === "percent" ? PriceScaleMode.Percentage : PriceScaleMode.Normal;
    if (!compare) chart.priceScale("right").applyOptions({ mode });
  }, [props.scaleMode, compare]);

  useEffect(() => {
    const chart = chartRef.current;
    const main = s.current.candle;
    if (!chart || !main) return;
    const type: ChartType = props.chartType ?? "candles";
    const hollow = type === "hollow";
    const showCandle = type === "candles" || type === "hollow" || type === "heikin";
    main.applyOptions({
      visible: showCandle,
      upColor: hollow ? "rgba(0,0,0,0)" : COLORS.up,
      downColor: COLORS.down,
      wickUpColor: COLORS.up,
      wickDownColor: COLORS.down,
      borderVisible: hollow,
      borderUpColor: COLORS.up,
      borderDownColor: COLORS.down,
    });
    if (altRef.current) {
      try { chart.removeSeries(altRef.current); } catch { /* already gone */ }
      altRef.current = null;
    }
    if (type === "line") {
      altRef.current = chart.addSeries(LineSeries, { color: COLORS.ma, lineWidth: 2, priceLineVisible: true, lastValueVisible: true }, 0);
    } else if (type === "area") {
      altRef.current = chart.addSeries(AreaSeries, { lineColor: COLORS.ma, topColor: "rgba(37,99,235,0.28)", bottomColor: "rgba(37,99,235,0.02)", lineWidth: 2, priceLineVisible: true }, 0);
    } else if (type === "bars") {
      altRef.current = chart.addSeries(BarSeries, { upColor: COLORS.up, downColor: COLORS.down, thinBars: false, openVisible: true }, 0);
    }
    renderMain();
  }, [props.chartType, renderMain]);

  /* ---------------- bar replay (isolated) ---------------- */
  useEffect(() => {
    const idx = props.replayIndex;
    if (idx == null) {
      if (replaySnapRef.current) {
        replaySnapRef.current = null;
        replayViewRef.current = null;
        renderAll();
        setDataVersion((v) => v + 1);
        propsRef.current.onSeriesLength?.(candlesRef.current.length);
      }
      return;
    }
    if (!replaySnapRef.current) {
      if (!candlesRef.current.length) return;
      replaySnapRef.current = candlesRef.current.slice();
      propsRef.current.onSeriesLength?.(replaySnapRef.current.length);
    }
    const snap = replaySnapRef.current;
    const n = Math.max(1, Math.min(snap.length, idx + 1));
    replayViewRef.current = snap.slice(0, n);
    renderAll();
    setDataVersion((v) => v + 1);
  }, [props.replayIndex, renderAll]);

  useEffect(() => {
    renderOverlays();
  }, [props.showSR, props.showPatterns, renderOverlays]);

  useEffect(() => {
    props.onExportChart?.(() => {
      const chart = chartRef.current;
      if (!chart) return;
      const canvas = chart.takeScreenshot(true);
      canvas.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = `${propsRef.current.symbol}-${propsRef.current.interval}.png`;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
      });
    });
  }, [props.onExportChart]);

  useEffect(() => {
    const chart = chartRef.current;
    const ser = s.current.candle;
    if (!chart || !ser || props.syncTime == null || props.syncPrice == null) return;
    try {
      chart.setCrosshairPosition(props.syncPrice, ts(props.syncTime), ser);
    } catch {
      /* range */
    }
  }, [props.syncTime, props.syncPrice]);

  /* ---------------- render ---------------- */
  const c = legend.candle;
  const up = c ? c.close >= c.open : true;
  const chg = c && legend.prevClose ? ((c.close - legend.prevClose) / legend.prevClose) * 100 : undefined;
  const tone = up ? "up" : "down";
  const topOf = (k: string) => paneTops.find((p) => p.key === k)?.top;

  return (
    <div
      ref={wrapRef}
      className={`chart-wrap ${tool !== "cursor" ? "is-drawing" : ""}`}
      data-testid="chart-wrap"
      data-ready={dataVersion > 0 ? "true" : "false"}
      data-version={dataVersion}
      data-replay={props.replayIndex != null ? "true" : "false"}
      data-panes={paneTops.length}
      data-drawing-count={drawingsCount(drawings)}
      data-trend-count={drawings.trends.length}
      data-ray-count={drawings.rays.length}
      data-fib-count={drawings.fibs.length}
      data-hline-count={drawings.hlines.length}
      data-position-count={(drawings.positions ?? []).length}
      data-channel-count={(drawings.channels ?? []).length}
      data-rect-count={(drawings.rects ?? []).length}
      data-measure-count={(drawings.measures ?? []).length}
      data-fibext-count={(drawings.fibexts ?? []).length}
      data-selected={props.selected ? `${props.selected.kind}:${props.selected.id}` : ""}
    >
      <div ref={containerRef} className="chart-canvas" data-testid="chart-canvas" />
      {tool !== "cursor" && (
        <div
          className="draw-layer"
          data-testid="draw-layer"
          onPointerDown={onDrawPointerDown}
          onPointerMove={onDrawPointerMove}
          onPointerUp={onDrawPointerUp}
          onPointerCancel={onDrawPointerUp}
        />
      )}
      {tool === "cursor" &&
        handles.map((h) => (
          <button
            key={h.which}
            type="button"
            className="draw-handle"
            data-testid={`draw-handle-${h.which}`}
            style={{ left: h.x, top: h.y }}
            aria-label={`Drag to move ${HANDLE_LABEL[h.which]}`}
            title={HANDLE_LABEL[h.which]}
            onPointerDown={(e) => onHandlePointerDown(e, h.which)}
            onPointerMove={onHandlePointerMove}
            onPointerUp={onHandlePointerUp}
            onPointerCancel={onHandlePointerUp}
          />
        ))}
      {tool === "cursor" && props.selected && handles.length > 0 && (
        <button
          type="button"
          className="draw-del"
          data-testid="draw-delete"
          style={{
            left: handles.reduce((s, h) => s + h.x, 0) / handles.length,
            top: Math.min(...handles.map((h) => h.y)) - 28,
          }}
          aria-label="Delete drawing"
          title="Delete drawing (Del)"
          onClick={() => {
            const sel = props.selected;
            if (!sel || props.drawingsLocked) return;
            props.onDrawingsChange(removeDrawing(drawings, sel));
            props.onSelect(null);
          }}
        >
          ×
        </button>
      )}
      {textDraft && (
        <input
          className="draw-text-input"
          data-testid="draw-text-input"
          autoFocus
          style={{ left: textDraft.x, top: textDraft.y }}
          value={textDraft.value}
          placeholder="Note"
          onChange={(e) => setTextDraft((t) => (t ? { ...t, value: e.target.value } : t))}
          onBlur={() => {
            if (textDraft.value.trim()) {
              props.onDrawingsChange({
                ...drawings,
                texts: [...(drawings.texts ?? []), { id: newDrawingId(), t: textDraft.t, p: textDraft.p, text: textDraft.value.trim(), style: props.drawStyle ?? DEFAULT_STYLE }],
              });
              props.onToolDone();
            }
            setTextDraft(null);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.target as HTMLInputElement).blur();
            if (e.key === "Escape") setTextDraft(null);
          }}
        />
      )}
      {tool === "cursor" && props.selected?.kind === "position" && handles.length > 0 && props.onOpenPaper && (
        <button
          type="button"
          className="draw-open-paper"
          data-testid="open-paper-from-drawing"
          style={{
            left: handles.reduce((s, h) => s + h.x, 0) / handles.length,
            top: Math.max(...handles.map((h) => h.y)) + 18,
          }}
          onClick={() => {
            const pos = drawings.positions.find((x) => x.id === props.selected?.id);
            if (pos) props.onOpenPaper?.(pos);
          }}
        >
          Open as paper
        </button>
      )}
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
        {(legend.plots ?? [])
          .filter((e) => e.pane === 0 && e.outs.length)
          .map((e) => {
            const inst = indicators.find((i) => i.id === e.id);
            if (!inst) return null;
            const vals = legend.ind?.[e.id] ?? [];
            return (
              <div className="legend-row small" key={e.id} data-testid={`legend-${inst.type}`}>
                <i style={{ background: inst.color }} /> {indicatorLabel(inst)}
                {e.outs.map((o, k) => (
                  <b key={o.key} style={{ color: o.color.startsWith("rgba") ? undefined : o.color }}>
                    {fmtPrice(vals[k], precision)}
                  </b>
                ))}
              </div>
            );
          })}
        {compare && (
          <div className="legend-row small">
            <i style={{ background: COLORS.compare }} /> {compare} <b style={{ color: COLORS.compare }}>{fmtPrice(legend.compare)}</b>
          </div>
        )}
      </div>
      {(legend.plots ?? [])
        .filter((e) => e.pane > 0)
        .map((e) => {
          const inst = indicators.find((i) => i.id === e.id);
          const top = topOf(e.id);
          if (!inst || top === undefined) return null;
          const vals = legend.ind?.[e.id] ?? [];
          const pp = panePrecision(inst.type, precision);
          const fmt = (v: number | undefined) => (pp === "volume" ? fmtCompact(v) : fmtPrice(v, pp));
          return (
            <div className="legend pane-legend" style={{ top: top + 6 }} key={e.id} data-testid={`pane-legend-${inst.type}`}>
              <div className="legend-row small">
                {inst.type === "volume" ? "Vol" : indicatorLabel(inst)}
                {e.outs.map((o, k) => (
                  <b
                    key={o.key}
                    className={o.style !== "line" ? ((vals[k] ?? 0) >= 0 && (inst.type !== "volume" || tone === "up") ? "up" : "down") : undefined}
                    style={o.style === "line" ? { color: o.color } : undefined}
                  >
                    {fmt(vals[k])}
                  </b>
                ))}
              </div>
            </div>
          );
        })}
    </div>
  );
}
