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
import { FIB_LEVELS, fibPrice, type Drawings, type FibRetracement, type TrendLine } from "./types";

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];
export type TP = { t: number; p: number };

export type Preview =
  | { kind: "trend" | "ray" | "fib"; t1: number; p1: number; t2: number; p2: number }
  | null;

export type DrawingHit = { kind: "trend" | "ray" | "fib"; id: string; dist: number };

const HIT_PX = 16;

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

/**
 * Draws trend lines, rays and Fibonacci retracements as a series primitive.
 * Anchors are stored as (unix time, price) so they stay put across pan, zoom and timeframes.
 */
export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  drawings: Drawings = { hlines: [], trends: [], rays: [], fibs: [] };
  preview: Preview = null;
  selectedId: string | null = null;
  color = "#1C1917";
  labelColor = "#1C1917";
  fibFill = "rgba(28,25,23,0.07)";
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

  update(patch: Partial<Pick<DrawingsPrimitive, "drawings" | "preview" | "selectedId" | "color" | "labelColor" | "fibFill">>) {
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
    let best: DrawingHit | null = null;
    const consider = (kind: DrawingHit["kind"], id: string, dist: number) => {
      if (dist > HIT_PX) return;
      if (!best || dist < best.dist) best = { kind, id, dist };
    };
    for (const ln of this.drawings.trends) {
      const a = this.toXY(ln.t1, ln.p1);
      const b = this.toXY(ln.t2, ln.p2);
      if (a && b) consider("trend", ln.id, distSeg(x, y, a[0], a[1], b[0], b[1]));
    }
    const { width, height } = this.paneSize;
    for (const ln of this.drawings.rays) {
      const a = this.toXY(ln.t1, ln.p1);
      const b = this.toXY(ln.t2, ln.p2);
      if (!a || !b) continue;
      const ext = extendRay(a, b, width, height);
      consider("ray", ln.id, distRay(x, y, a[0], a[1], ext[0], ext[1]));
    }
    for (const fb of this.drawings.fibs) {
      consider("fib", fb.id, this.fibDistance(fb, x, y));
    }
    return best;
  }

  private fibDistance(fb: FibRetracement, x: number, y: number): number {
    const a = this.toXY(fb.t1, fb.p1);
    const b = this.toXY(fb.t2, fb.p2);
    if (!a || !b) return Number.POSITIVE_INFINITY;
    const x1 = Math.min(a[0], b[0]);
    const x2 = Math.max(a[0], b[0]);
    let best = Number.POSITIVE_INFINITY;
    for (const level of FIB_LEVELS) {
      const p = fibPrice(fb.p1, fb.p2, level);
      const yL = this.series?.priceToCoordinate(p);
      if (yL == null) continue;
      best = Math.min(best, distSeg(x, y, x1, yL, x2, yL));
    }
    best = Math.min(best, distSeg(x, y, a[0], a[1], b[0], b[1]));
    return best;
  }

  private draw(target: Target) {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      this.paneSize = { width: mediaSize.width, height: mediaSize.height };
      const ink = this.color;
      const selected = this.selectedId;

      const strokeLine = (a: [number, number], b: [number, number], opts?: { dash?: boolean; width?: number; highlight?: boolean }) => {
        ctx.save();
        ctx.strokeStyle = ink;
        ctx.lineWidth = opts?.width ?? (opts?.highlight ? 2.6 : 2);
        ctx.lineCap = "round";
        if (opts?.dash) ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.restore();
      };

      const dots = (pts: [number, number][], highlight: boolean) => {
        for (const [x, y] of pts) {
          ctx.beginPath();
          ctx.arc(x, y, highlight ? 5 : 3.5, 0, Math.PI * 2);
          ctx.fillStyle = highlight ? "#fff" : ink;
          ctx.fill();
          ctx.lineWidth = 2;
          ctx.strokeStyle = ink;
          ctx.stroke();
        }
      };

      const drawTrend = (ln: TrendLine, isPreview: boolean) => {
        const a = this.toXY(ln.t1, ln.p1);
        const b = this.toXY(ln.t2, ln.p2);
        if (!a || !b) return;
        const hi = !isPreview && ln.id === selected;
        strokeLine(a, b, { dash: isPreview, highlight: hi });
        dots([a, b], hi);
      };

      const drawRay = (ln: TrendLine, isPreview: boolean) => {
        const a = this.toXY(ln.t1, ln.p1);
        const b = this.toXY(ln.t2, ln.p2);
        if (!a || !b) return;
        const ext = extendRay(a, b, mediaSize.width, mediaSize.height);
        const hi = !isPreview && ln.id === selected;
        strokeLine(a, ext, { dash: isPreview, highlight: hi });
        dots([a, b], hi);
      };

      const drawFib = (fb: FibRetracement, isPreview: boolean) => {
        const a = this.toXY(fb.t1, fb.p1);
        const b = this.toXY(fb.t2, fb.p2);
        if (!a || !b) return;
        const x1 = Math.min(a[0], b[0]);
        const x2 = Math.max(a[0], b[0]);
        const width = Math.max(40, x2 - x1);
        const right = x1 + width;
        const ys: { level: number; y: number; price: number }[] = [];
        for (const level of FIB_LEVELS) {
          const price = fibPrice(fb.p1, fb.p2, level);
          const y = this.series?.priceToCoordinate(price);
          if (y == null) continue;
          ys.push({ level, y, price });
        }
        ys.sort((p, q) => p.y - q.y);
        ctx.save();
        for (let i = 0; i < ys.length - 1; i++) {
          const top = ys[i].y;
          const bot = ys[i + 1].y;
          ctx.fillStyle = this.fibFill;
          ctx.fillRect(x1, top, width, bot - top);
        }
        const hi = !isPreview && fb.id === selected;
        ctx.strokeStyle = ink;
        ctx.lineWidth = hi ? 1.4 : 1;
        ctx.font = "11px ui-sans-serif, system-ui, sans-serif";
        ctx.textBaseline = "middle";
        const fmt = (n: number) => {
          const a = Math.abs(n);
          const d = a >= 1000 ? 2 : a >= 1 ? 4 : 6;
          return n.toLocaleString(undefined, { maximumFractionDigits: d });
        };
        for (const row of ys) {
          ctx.globalAlpha = isPreview ? 0.7 : 1;
          ctx.beginPath();
          ctx.moveTo(x1, row.y);
          ctx.lineTo(right, row.y);
          ctx.stroke();
          const label = `${row.level.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")}  (${fmt(row.price)})`;
          const pad = 4;
          const tw = ctx.measureText(label).width;
          ctx.fillStyle = this.fibFill.replace("0.07", "0.86").replace("0.12", "0.86");
          // solid label plate so text stays readable
          ctx.fillStyle = this.labelColor === "#E7E5E4" ? "rgba(22,20,19,0.86)" : "rgba(255,255,255,0.9)";
          ctx.fillRect(right + 6, row.y - 8, tw + pad * 2, 16);
          ctx.fillStyle = this.labelColor;
          ctx.fillText(label, right + 6 + pad, row.y);
        }
        ctx.globalAlpha = 1;
        ctx.restore();
        strokeLine(a, b, { dash: true, width: 1, highlight: hi });
        dots([a, b], hi);
      };

      for (const ln of this.drawings.trends) drawTrend(ln, false);
      for (const ln of this.drawings.rays) drawRay(ln, false);
      for (const fb of this.drawings.fibs) drawFib(fb, false);

      const prev = this.preview;
      if (prev) {
        const fake = { id: "__preview", t1: prev.t1, p1: prev.p1, t2: prev.t2, p2: prev.p2 };
        if (prev.kind === "trend") drawTrend(fake, true);
        else if (prev.kind === "ray") drawRay(fake, true);
        else drawFib(fake, true);
      }
    });
  }
}
