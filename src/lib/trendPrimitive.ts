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
import type { TrendLine } from "./types";

type Target = Parameters<IPrimitivePaneRenderer["draw"]>[0];

/**
 * Draws trend lines on the price pane as a series primitive.
 * Anchors are stored as (unix time, price) and mapped to fractional logical indices,
 * so lines stay correct across timeframes and never inject points into the time scale.
 */
export class TrendLinesPrimitive implements ISeriesPrimitive<Time> {
  lines: TrendLine[] = [];
  preview: TrendLine | null = null;
  color = "#1C1917";
  private chart: IChartApi | null = null;
  private series: ISeriesApi<SeriesType> | null = null;
  private requestUpdate: (() => void) | null = null;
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

  update(patch: Partial<Pick<TrendLinesPrimitive, "lines" | "preview" | "color">>) {
    Object.assign(this, patch);
    this.requestUpdate?.();
  }

  private timeToLogical(t: number): number | null {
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
    return lo + (t - c[lo].time) / (c[hi].time - c[lo].time);
  }

  private toXY(t: number, p: number): [number, number] | null {
    if (!this.chart || !this.series) return null;
    const l = this.timeToLogical(t);
    if (l === null) return null;
    const x = this.chart.timeScale().logicalToCoordinate(l as Logical);
    const y = this.series.priceToCoordinate(p);
    return x === null || y === null ? null : [x, y];
  }

  private draw(target: Target) {
    const all = this.preview ? [...this.lines, this.preview] : this.lines;
    if (!all.length) return;
    target.useMediaCoordinateSpace(({ context: ctx }) => {
      all.forEach((ln, i) => {
        const a = this.toXY(ln.t1, ln.p1);
        const b = this.toXY(ln.t2, ln.p2);
        if (!a || !b) return;
        const isPreview = this.preview !== null && i === all.length - 1;
        ctx.save();
        ctx.strokeStyle = this.color;
        ctx.lineWidth = 2;
        ctx.lineCap = "round";
        if (isPreview) ctx.setLineDash([6, 5]);
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.setLineDash([]);
        for (const [x, y] of [a, b]) {
          ctx.beginPath();
          ctx.arc(x, y, 3.5, 0, Math.PI * 2);
          ctx.fillStyle = this.color;
          ctx.fill();
        }
        ctx.restore();
      });
    });
  }
}
