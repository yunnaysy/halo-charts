import type {
  IChartApi,
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesApi,
  ISeriesPrimitive,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from "lightweight-charts";
import type { Candle } from "./binance";
import type { PaperAccount } from "./paper";
import { DEFAULT_FEE_PCT, positionMetrics } from "./paper";
import type { SymbolFilters } from "./binance";
import {
  FIB_EXT_LEVELS,
  FIB_LEVELS,
  fibPrice,
  type BrushStroke,
  type Channel,
  type Drawings,
  type DrawingKind,
  type DrawStyle,
  type FibRetracement,
  type MeasureRange,
  type PositionShape,
  type RectShape,
  type TextNote,
  type TrendLine,
} from "./types";

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];
export type TP = { t: number; p: number };

export type Preview =
  | { kind: "trend" | "ray" | "fib" | "fibext" | "arrow" | "rect" | "measure"; t1: number; p1: number; t2: number; p2: number; style?: DrawStyle }
  | { kind: "channel"; t1: number; p1: number; t2: number; p2: number; t3?: number; p3?: number; style?: DrawStyle }
  | { kind: "position"; side: "long" | "short"; t1: number; t2: number; entry: number; stop: number; target: number; style?: DrawStyle }
  | { kind: "brush"; points: TP[]; style?: DrawStyle }
  | { kind: "text"; t: number; p: number; text: string; style?: DrawStyle }
  | null;

export type DrawingHit = { kind: DrawingKind; id: string; dist: number };

const HIT_PX = 16;
const UP = "#089981";
const DOWN = "#F23645";

function distSeg(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distRay(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(px - x1, py - y1);
  const t = ((px - x1) * dx + (py - y1) * dy) / l2;
  if (t < 0) return Math.hypot(px - x1, py - y1);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function extendRay(a: [number, number], b: [number, number], w: number, h: number): [number, number] {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return b;
  let t = Number.POSITIVE_INFINITY;
  if (dx > 0) t = Math.min(t, (w + 8 - a[0]) / dx);
  else if (dx < 0) t = Math.min(t, (-8 - a[0]) / dx);
  if (dy > 0) t = Math.min(t, (h + 8 - a[1]) / dy);
  else if (dy < 0) t = Math.min(t, (-8 - a[1]) / dy);
  if (!Number.isFinite(t) || t < 1) return b;
  return [a[0] + dx * t, a[1] + dy * t];
}

function offsetPoint(a: [number, number], b: [number, number], p: [number, number]): [number, number] {
  return [b[0] + (p[0] - a[0]), b[1] + (p[1] - a[1])];
}

function fmtNum(n: number): string {
  const a = Math.abs(n);
  const d = a >= 1000 ? 2 : a >= 1 ? 4 : 6;
  return n.toLocaleString(undefined, { maximumFractionDigits: d });
}

function styleColor(s: DrawStyle | undefined, fallback: string) {
  return s?.color ?? fallback;
}
function styleWidth(s: DrawStyle | undefined, fallback = 2) {
  return s?.width ?? fallback;
}

/**
 * Canvas primitive for all drawing tools. Anchors are stored as (unix time, price)
 * so they stay correct across pan, zoom and timeframe changes.
 */
export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  drawings: Drawings = {
    hlines: [],
    trends: [],
    rays: [],
    fibs: [],
    fibexts: [],
    channels: [],
    rects: [],
    arrows: [],
    texts: [],
    measures: [],
    positions: [],
    brushes: [],
  };
  preview: Preview = null;
  selectedId: string | null = null;
  color = "#1C1917";
  labelColor = "#1C1917";
  fibFill = "rgba(28,25,23,0.07)";
  hidden = false;
  account: PaperAccount = { balance: 10000, riskPct: 1, feePct: DEFAULT_FEE_PCT, slippagePct: 0 };
  tickSize = 0.01;
  /** Binance LOT_SIZE etc. for the active symbol, when known. */
  filters: SymbolFilters | null = null;
  /** Hit tolerance in px; ChartView raises it for touch input. */
  hitPx = HIT_PX;
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;
  private paneSize = { width: 0, height: 0 };
  private readonly view: IPrimitivePaneView;

  constructor(
    private getCandles: () => Candle[],
    private getBarSeconds: () => number,
  ) {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t) };
    this.view = { renderer: () => renderer, zOrder: () => "top" };
  }

  attached(p: SeriesAttachedParameter<Time>) {
    this.chart = p.chart;
    this.series = p.series;
    this.requestUpdate = p.requestUpdate;
  }

  detached() {
    this.chart = this.series = this.requestUpdate = null;
  }

  paneViews() {
    return [this.view];
  }

  update(
    patch: Partial<
      Pick<
        DrawingsPrimitive,
        "drawings" | "preview" | "selectedId" | "color" | "labelColor" | "fibFill" | "hidden" | "account" | "tickSize" | "filters"
      >
    >,
  ) {
    Object.assign(this, patch);
    this.requestUpdate?.();
  }

  timeToLogical(t: number): number | null {
    const c = this.getCandles();
    if (!c.length) return null;
    const dur = this.getBarSeconds();
    const first = c[0].time;
    const last = c[c.length - 1].time;
    if (t <= first) return (t - first) / dur;
    if (t >= last) return c.length - 1 + (t - last) / dur;
    let lo = 0;
    let hi = c.length - 1;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (c[mid].time <= t) lo = mid;
      else hi = mid;
    }
    const span = c[hi].time - c[lo].time;
    return span === 0 ? lo : lo + (t - c[lo].time) / span;
  }

  toXY(t: number, p: number): [number, number] | null {
    if (!this.chart || !this.series) return null;
    const l = this.timeToLogical(t);
    if (l === null) return null;
    const x = this.chart.timeScale().logicalToCoordinate(l as Logical);
    const y = this.series.priceToCoordinate(p);
    return x === null || y === null ? null : [x, y];
  }

  hitAt(x: number, y: number): DrawingHit | null {
    if (this.hidden) return null;
    let best: DrawingHit | null = null;
    const consider = (kind: DrawingKind, id: string, dist: number) => {
      if (dist > this.hitPx) return;
      if (!best || dist < best.dist) best = { kind, id, dist };
    };
    const { width, height } = this.paneSize;
    for (const ln of this.drawings.trends) {
      const a = this.toXY(ln.t1, ln.p1);
      const b = this.toXY(ln.t2, ln.p2);
      if (a && b) consider("trend", ln.id, distSeg(x, y, a[0], a[1], b[0], b[1]));
    }
    for (const ln of this.drawings.rays) {
      const a = this.toXY(ln.t1, ln.p1);
      const b = this.toXY(ln.t2, ln.p2);
      if (!a || !b) continue;
      const ext = extendRay(a, b, width, height);
      consider("ray", ln.id, distRay(x, y, a[0], a[1], ext[0], ext[1]));
    }
    for (const ln of this.drawings.arrows) {
      const a = this.toXY(ln.t1, ln.p1);
      const b = this.toXY(ln.t2, ln.p2);
      if (a && b) consider("arrow", ln.id, distSeg(x, y, a[0], a[1], b[0], b[1]));
    }
    for (const fb of this.drawings.fibs) consider("fib", fb.id, this.fibDistance(fb, x, y, fb.levels ?? (FIB_LEVELS as unknown as number[])));
    for (const fb of this.drawings.fibexts) consider("fibext", fb.id, this.fibDistance(fb, x, y, fb.levels ?? (FIB_EXT_LEVELS as unknown as number[])));
    for (const ch of this.drawings.channels) {
      const a = this.toXY(ch.t1, ch.p1);
      const b = this.toXY(ch.t2, ch.p2);
      const c = this.toXY(ch.t3, ch.p3);
      if (!a || !b || !c) continue;
      const d = offsetPoint(a, b, c);
      consider("channel", ch.id, Math.min(distSeg(x, y, a[0], a[1], b[0], b[1]), distSeg(x, y, c[0], c[1], d[0], d[1])));
    }
    for (const r of this.drawings.rects) {
      const a = this.toXY(r.t1, r.p1);
      const b = this.toXY(r.t2, r.p2);
      if (!a || !b) continue;
      const x1 = Math.min(a[0], b[0]);
      const x2 = Math.max(a[0], b[0]);
      const y1 = Math.min(a[1], b[1]);
      const y2 = Math.max(a[1], b[1]);
      const inside = x >= x1 && x <= x2 && y >= y1 && y <= y2;
      const edge = Math.min(
        distSeg(x, y, x1, y1, x2, y1),
        distSeg(x, y, x1, y2, x2, y2),
        distSeg(x, y, x1, y1, x1, y2),
        distSeg(x, y, x2, y1, x2, y2),
      );
      consider("rect", r.id, inside ? Math.min(edge, 8) : edge);
    }
    for (const m of this.drawings.measures) {
      const a = this.toXY(m.t1, m.p1);
      const b = this.toXY(m.t2, m.p2);
      if (!a || !b) continue;
      consider("measure", m.id, distSeg(x, y, a[0], a[1], b[0], b[1]));
    }
    for (const t of this.drawings.texts) {
      const a = this.toXY(t.t, t.p);
      if (a) consider("text", t.id, Math.hypot(x - a[0], y - a[1]));
    }
    for (const b of this.drawings.brushes) {
      let bestD = Infinity;
      for (let i = 1; i < b.points.length; i++) {
        const p = this.toXY(b.points[i - 1].t, b.points[i - 1].p);
        const q = this.toXY(b.points[i].t, b.points[i].p);
        if (p && q) bestD = Math.min(bestD, distSeg(x, y, p[0], p[1], q[0], q[1]));
      }
      consider("brush", b.id, bestD);
    }
    for (const p of this.drawings.positions) {
      const ye = this.series?.priceToCoordinate(p.entry);
      const ys = this.series?.priceToCoordinate(p.stop);
      const yt = this.series?.priceToCoordinate(p.target);
      const a = this.toXY(p.t1, p.entry);
      const b = this.toXY(p.t2, p.entry);
      if (ye == null || ys == null || yt == null || !a || !b) continue;
      const x1 = Math.min(a[0], b[0]);
      const x2 = Math.max(a[0], b[0]);
      const y1 = Math.min(ye, ys, yt);
      const y2 = Math.max(ye, ys, yt);
      const inside = x >= x1 && x <= x2 && y >= y1 && y <= y2;
      consider("position", p.id, inside ? 4 : Math.min(Math.abs(y - ye), Math.abs(y - ys), Math.abs(y - yt)) + (x < x1 || x > x2 ? 40 : 0));
    }
    return best;
  }

  private fibDistance(fb: FibRetracement, x: number, y: number, levels: number[]): number {
    const a = this.toXY(fb.t1, fb.p1);
    const b = this.toXY(fb.t2, fb.p2);
    if (!a || !b) return Number.POSITIVE_INFINITY;
    const x1 = Math.min(a[0], b[0]);
    const x2 = Math.max(a[0], b[0]);
    let best = Number.POSITIVE_INFINITY;
    for (const level of levels) {
      const p = fibPrice(fb.p1, fb.p2, level);
      const yL = this.series?.priceToCoordinate(p);
      if (yL == null) continue;
      best = Math.min(best, distSeg(x, y, x1, yL, x2, yL));
    }
    best = Math.min(best, distSeg(x, y, a[0], a[1], b[0], b[1]));
    return best;
  }

  private draw(target: Target) {
    if (this.hidden && !this.preview) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      this.paneSize = { width: mediaSize.width, height: mediaSize.height };
      const ink = this.color;
      const selected = this.selectedId;

      const strokeLine = (
        a: [number, number],
        b: [number, number],
        opts?: { dash?: boolean; width?: number; highlight?: boolean; color?: string },
      ) => {
        ctx.save();
        ctx.strokeStyle = opts?.color ?? ink;
        ctx.lineWidth = opts?.width ?? (opts?.highlight ? 2.6 : 2);
        ctx.lineCap = "round";
        if (opts?.dash) ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.restore();
      };

      const dots = (pts: [number, number][], highlight: boolean, color = ink) => {
        for (const [x, y] of pts) {
          ctx.beginPath();
          ctx.arc(x, y, highlight ? 5 : 3.5, 0, Math.PI * 2);
          ctx.fillStyle = highlight ? "#fff" : color;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = color;
          ctx.stroke();
        }
      };

      const arrowHead = (a: [number, number], b: [number, number], color: string, w: number) => {
        const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
        const len = 12 + w;
        ctx.save();
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.moveTo(b[0], b[1]);
        ctx.lineTo(b[0] - len * Math.cos(ang - 0.4), b[1] - len * Math.sin(ang - 0.4));
        ctx.lineTo(b[0] - len * Math.cos(ang + 0.4), b[1] - len * Math.sin(ang + 0.4));
        ctx.closePath();
        ctx.fill();
        ctx.restore();
      };

      const drawTrend = (ln: TrendLine, isPreview: boolean, kind: "trend" | "arrow" = "trend") => {
        const a = this.toXY(ln.t1, ln.p1);
        const b = this.toXY(ln.t2, ln.p2);
        if (!a || !b) return;
        const col = styleColor(ln.style, ink);
        const hi = !isPreview && ln.id === selected;
        strokeLine(a, b, { dash: isPreview, highlight: hi, color: col, width: styleWidth(ln.style) });
        if (kind === "arrow") arrowHead(a, b, col, styleWidth(ln.style));
        dots([a, b], hi, col);
      };

      const drawRay = (ln: TrendLine, isPreview: boolean) => {
        const a = this.toXY(ln.t1, ln.p1);
        const b = this.toXY(ln.t2, ln.p2);
        if (!a || !b) return;
        const ext = extendRay(a, b, mediaSize.width, mediaSize.height);
        const col = styleColor(ln.style, ink);
        const hi = !isPreview && ln.id === selected;
        strokeLine(a, ext, { dash: isPreview, highlight: hi, color: col, width: styleWidth(ln.style) });
        dots([a, b], hi, col);
      };

      const drawFib = (fb: FibRetracement, isPreview: boolean, levels: number[]) => {
        const a = this.toXY(fb.t1, fb.p1);
        const b = this.toXY(fb.t2, fb.p2);
        if (!a || !b) return;
        const col = styleColor(fb.style, ink);
        const x1 = Math.min(a[0], b[0]);
        const x2 = Math.max(a[0], b[0]);
        const width = Math.max(40, x2 - x1);
        const right = x1 + width;
        const ys: { level: number; y: number; price: number }[] = [];
        for (const level of levels) {
          const price = fibPrice(fb.p1, fb.p2, level);
          const y = this.series?.priceToCoordinate(price);
          if (y == null) continue;
          ys.push({ level, y, price });
        }
        ys.sort((p, q) => p.y - q.y);
        ctx.save();
        for (let i = 0; i < ys.length - 1; i++) {
          ctx.fillStyle = this.fibFill;
          ctx.fillRect(x1, ys[i].y, width, ys[i + 1].y - ys[i].y);
        }
        const hi = !isPreview && fb.id === selected;
        ctx.strokeStyle = col;
        ctx.lineWidth = hi ? 1.4 : 1;
        ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
        ctx.textBaseline = "middle";
        for (const row of ys) {
          ctx.globalAlpha = isPreview ? 0.7 : 1;
          ctx.beginPath();
          ctx.moveTo(x1, row.y);
          ctx.lineTo(right, row.y);
          ctx.stroke();
          const label = `${row.level.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}  (${fmtNum(row.price)})`;
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = this.labelColor === "#E7E5E4" ? "rgba(22,20,19,0.86)" : "rgba(255,255,255,0.9)";
          ctx.fillRect(right + 6, row.y - 8, tw + 8, 16);
          ctx.fillStyle = this.labelColor;
          ctx.fillText(label, right + 10, row.y);
        }
        ctx.globalAlpha = 1;
        ctx.restore();
        strokeLine(a, b, { dash: true, width: 1, highlight: hi, color: col });
        dots([a, b], hi, col);
      };

      const drawChannel = (ch: Channel, isPreview: boolean) => {
        const a = this.toXY(ch.t1, ch.p1);
        const b = this.toXY(ch.t2, ch.p2);
        if (!a || !b) return;
        const c = ch.t3 !== undefined && ch.p3 !== undefined ? this.toXY(ch.t3, ch.p3) : null;
        const col = styleColor(ch.style, ink);
        const hi = !isPreview && ch.id === selected;
        strokeLine(a, b, { dash: isPreview, highlight: hi, color: col, width: styleWidth(ch.style) });
        if (c) {
          const d = offsetPoint(a, b, c);
          ctx.save();
          ctx.fillStyle = col === "#1C1917" ? "rgba(28,25,23,0.06)" : "rgba(37,99,235,0.08)";
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]);
          ctx.lineTo(b[0], b[1]);
          ctx.lineTo(d[0], d[1]);
          ctx.lineTo(c[0], c[1]);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
          strokeLine(c, d, { dash: isPreview, highlight: hi, color: col, width: styleWidth(ch.style) });
          dots([a, b, c], hi, col);
        } else dots([a, b], hi, col);
      };

      const drawRect = (r: RectShape, isPreview: boolean) => {
        const a = this.toXY(r.t1, r.p1);
        const b = this.toXY(r.t2, r.p2);
        if (!a || !b) return;
        const col = styleColor(r.style, ink);
        const hi = !isPreview && r.id === selected;
        const x = Math.min(a[0], b[0]);
        const y = Math.min(a[1], b[1]);
        const w = Math.abs(b[0] - a[0]);
        const h = Math.abs(b[1] - a[1]);
        ctx.save();
        ctx.fillStyle = "rgba(37,99,235,0.08)";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = col;
        ctx.lineWidth = hi ? 2.4 : styleWidth(r.style);
        if (isPreview) ctx.setLineDash([6, 5]);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
        dots([a, b, [a[0], b[1]], [b[0], a[1]]], hi, col);
      };

      const drawMeasure = (m: MeasureRange, isPreview: boolean) => {
        const a = this.toXY(m.t1, m.p1);
        const b = this.toXY(m.t2, m.p2);
        if (!a || !b) return;
        const col = styleColor(m.style, ink);
        const hi = !isPreview && m.id === selected;
        const x = Math.min(a[0], b[0]);
        const y = Math.min(a[1], b[1]);
        const w = Math.abs(b[0] - a[0]);
        const h = Math.abs(b[1] - a[1]);
        const up = m.p2 >= m.p1;
        ctx.save();
        ctx.fillStyle = up ? "rgba(8,153,129,0.12)" : "rgba(242,54,69,0.12)";
        ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = up ? UP : DOWN;
        ctx.lineWidth = hi ? 2 : 1.4;
        if (isPreview) ctx.setLineDash([5, 4]);
        ctx.strokeRect(x, y, w, h);
        ctx.restore();
        strokeLine(a, b, { dash: true, width: 1, color: col });
        const dp = m.p2 - m.p1;
        const pct = m.p1 ? (dp / m.p1) * 100 : 0;
        const bars = Math.max(1, Math.round(Math.abs(m.t2 - m.t1) / this.getBarSeconds()));
        const label = `${dp >= 0 ? "+" : ""}${fmtNum(dp)}   ${pct >= 0 ? "+" : ""}${pct.toFixed(2)}%   ${bars} bars`;
        ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
        const tw = ctx.measureText(label).width;
        const lx = (a[0] + b[0]) / 2 - tw / 2;
        const ly = (a[1] + b[1]) / 2;
        ctx.fillStyle = this.labelColor === "#E7E5E4" ? "rgba(22,20,19,0.9)" : "rgba(255,255,255,0.94)";
        ctx.fillRect(lx - 6, ly - 9, tw + 12, 18);
        ctx.fillStyle = this.labelColor;
        ctx.textBaseline = "middle";
        ctx.fillText(label, lx, ly);
        dots([a, b], hi, col);
      };

      const drawText = (t: TextNote, isPreview: boolean) => {
        const a = this.toXY(t.t, t.p);
        if (!a) return;
        const col = styleColor(t.style, ink);
        const hi = !isPreview && t.id === selected;
        ctx.font = "13px ui-sans-serif, system-ui, sans-serif";
        const text = t.text || "Note";
        const tw = ctx.measureText(text).width;
        ctx.fillStyle = this.labelColor === "#E7E5E4" ? "rgba(22,20,19,0.92)" : "rgba(255,255,255,0.94)";
        ctx.strokeStyle = hi ? col : "rgba(28,25,23,0.12)";
        ctx.lineWidth = hi ? 2 : 1;
        ctx.beginPath();
        ctx.roundRect?.(a[0] - 6, a[1] - 12, tw + 16, 24, 8);
        if (!ctx.roundRect) ctx.rect(a[0] - 6, a[1] - 12, tw + 16, 24);
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = col;
        ctx.textBaseline = "middle";
        ctx.fillText(text, a[0] + 2, a[1]);
      };

      const drawBrush = (b: BrushStroke, isPreview: boolean) => {
        if (b.points.length < 2) return;
        const pts = b.points.map((p) => this.toXY(p.t, p.p)).filter(Boolean) as [number, number][];
        if (pts.length < 2) return;
        const col = styleColor(b.style, ink);
        const hi = !isPreview && b.id === selected;
        ctx.save();
        ctx.strokeStyle = col;
        ctx.lineWidth = hi ? styleWidth(b.style, 2) + 1 : styleWidth(b.style, 2);
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        if (isPreview) ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.stroke();
        ctx.restore();
      };

      const drawPosition = (p: PositionShape, isPreview: boolean) => {
        const ye = this.series?.priceToCoordinate(p.entry);
        const ys = this.series?.priceToCoordinate(p.stop);
        const yt = this.series?.priceToCoordinate(p.target);
        const a = this.toXY(p.t1, p.entry);
        const b = this.toXY(p.t2, p.entry);
        if (ye == null || ys == null || yt == null || !a || !b) return;
        const x1 = Math.min(a[0], b[0]);
        const x2 = Math.max(a[0], b[0]);
        const w = Math.max(40, x2 - x1);
        const hi = !isPreview && p.id === selected;
        const m = positionMetrics(p, this.account, this.tickSize, undefined, this.filters);
        ctx.save();
        const topProfit = Math.min(ye, yt);
        const botProfit = Math.max(ye, yt);
        const topStop = Math.min(ye, ys);
        const botStop = Math.max(ye, ys);
        ctx.fillStyle = "rgba(8,153,129,0.16)";
        ctx.fillRect(x1, topProfit, w, botProfit - topProfit);
        ctx.fillStyle = "rgba(242,54,69,0.16)";
        ctx.fillRect(x1, topStop, w, botStop - topStop);
        const lines: { y: number; label: string; color: string }[] = [
          { y: ye, label: `Entry  ${fmtNum(p.entry)}`, color: this.labelColor },
          { y: ys, label: `SL  ${fmtNum(p.stop)}   −${fmtNum(m.risk)}  (${m.riskPct.toFixed(2)}%)`, color: DOWN },
          { y: yt, label: `TP  ${fmtNum(p.target)}   +${fmtNum(m.reward)}  (${m.rewardPct.toFixed(2)}%)`, color: UP },
        ];
        ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
        ctx.textBaseline = "middle";
        for (const row of lines) {
          ctx.strokeStyle = row.color;
          ctx.lineWidth = hi ? 2 : 1.4;
          ctx.beginPath();
          ctx.moveTo(x1, row.y);
          ctx.lineTo(x1 + w, row.y);
          ctx.stroke();
          const tw = ctx.measureText(row.label).width;
          ctx.fillStyle = this.labelColor === "#E7E5E4" ? "rgba(22,20,19,0.9)" : "rgba(255,255,255,0.94)";
          ctx.fillRect(x1 + w + 6, row.y - 8, tw + 10, 16);
          ctx.fillStyle = row.color;
          ctx.fillText(row.label, x1 + w + 11, row.y);
        }
        const tag = `${p.side === "long" ? "LONG" : "SHORT"}   R:R ${m.rr.toFixed(2)}   Risk $${m.riskUsd.toFixed(2)}   Reward $${m.rewardUsd.toFixed(2)}   Qty ${this.filters ? m.qty.toFixed(this.filters.qtyPrecision) : m.qty.toPrecision(4)}   net of fees`;
        const midY = (topProfit + botStop) / 2;
        const tw = ctx.measureText(tag).width;
        ctx.fillStyle = this.labelColor === "#E7E5E4" ? "rgba(22,20,19,0.92)" : "rgba(255,255,255,0.95)";
        ctx.fillRect(x1 + 8, midY - 10, tw + 12, 20);
        ctx.fillStyle = p.side === "long" ? UP : DOWN;
        ctx.fillText(tag, x1 + 14, midY);
        ctx.restore();
        if (hi) dots([[x1, ye], [x1 + w, ye], [x1 + w / 2, ys], [x1 + w / 2, yt]], true, this.color);
      };

      if (!this.hidden) {
        for (const ln of this.drawings.trends) drawTrend(ln, false);
        for (const ln of this.drawings.rays) drawRay(ln, false);
        for (const ln of this.drawings.arrows) drawTrend(ln, false, "arrow");
        for (const fb of this.drawings.fibs) drawFib(fb, false, fb.levels ?? (FIB_LEVELS as unknown as number[]));
        for (const fb of this.drawings.fibexts) drawFib(fb, false, fb.levels ?? (FIB_EXT_LEVELS as unknown as number[]));
        for (const ch of this.drawings.channels) drawChannel(ch, false);
        for (const r of this.drawings.rects) drawRect(r, false);
        for (const m of this.drawings.measures) drawMeasure(m, false);
        for (const t of this.drawings.texts) drawText(t, false);
        for (const b of this.drawings.brushes) drawBrush(b, false);
        for (const p of this.drawings.positions) drawPosition(p, false);
      }

      const prev = this.preview;
      if (prev) {
        if (prev.kind === "trend") drawTrend({ id: "__p", ...prev }, true);
        else if (prev.kind === "ray") drawRay({ id: "__p", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2 }, true);
        else if (prev.kind === "arrow") drawTrend({ id: "__p", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2 }, true, "arrow");
        else if (prev.kind === "fib") drawFib({ id: "__p", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2 }, true, FIB_LEVELS as unknown as number[]);
        else if (prev.kind === "fibext") drawFib({ id: "__p", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2 }, true, FIB_EXT_LEVELS as unknown as number[]);
        else if (prev.kind === "channel") drawChannel({ id: "__p", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2, t3: prev.t3 ?? prev.t1, p3: prev.p3 ?? prev.p1 }, true);
        else if (prev.kind === "rect") drawRect({ id: "__p", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2 }, true);
        else if (prev.kind === "measure") drawMeasure({ id: "__p", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2 }, true);
        else if (prev.kind === "brush") drawBrush({ id: "__p", points: prev.points }, true);
        else if (prev.kind === "text") drawText({ id: "__p", t: prev.t, p: prev.p, text: prev.text }, true);
        else if (prev.kind === "position") drawPosition({ id: "__p", ...prev }, true);
      }
    });
  }
}

export type VpBin = { price: number; volume: number; buy: number };

export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  bins: VpBin[] = [];
  color = "rgba(37,99,235,0.35)";
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;
  private readonly view: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t) };
    this.view = { renderer: () => renderer, zOrder: () => "normal" };
  }
  attached(p: SeriesAttachedParameter<Time>) {
    this.series = p.series;
    this.requestUpdate = p.requestUpdate;
  }
  detached() {
    this.series = this.requestUpdate = null;
  }
  paneViews() {
    return [this.view];
  }
  update(bins: VpBin[]) {
    this.bins = bins;
    this.requestUpdate?.();
  }
  private draw(target: Target) {
    if (!this.bins.length || !this.series) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const max = Math.max(...this.bins.map((b) => b.volume), 1);
      const width = Math.min(160, mediaSize.width * 0.22);
      for (const b of this.bins) {
        const y1 = this.series!.priceToCoordinate(b.price);
        if (y1 == null) continue;
        const next = this.bins[this.bins.indexOf(b) + 1];
        const y2 = next ? this.series!.priceToCoordinate(next.price) : y1 + 8;
        if (y2 == null) continue;
        const h = Math.max(1, Math.abs(y2 - y1));
        const y = Math.min(y1, y2);
        const w = (b.volume / max) * width;
        ctx.fillStyle = "rgba(8,153,129,0.28)";
        ctx.fillRect(mediaSize.width - w, y, w * (b.buy / (b.volume || 1)), h);
        ctx.fillStyle = "rgba(242,54,69,0.22)";
        const bw = w * (1 - b.buy / (b.volume || 1));
        ctx.fillRect(mediaSize.width - w + (w - bw), y, bw, h);
      }
    });
  }
}
