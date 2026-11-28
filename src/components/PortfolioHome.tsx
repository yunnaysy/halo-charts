"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  IconChartNav,
  IconMarkets,
  IconMoon,
  IconPortfolio,
  IconStar,
  IconSun,
  IconTrendUp,
  Logo,
} from "./Icons";
import { fetchTickers, parseMiniTickerMsg, splitPair, subscribe } from "@/lib/binance";
import { fmtPrice } from "@/lib/format";
import {
  DEFAULT_PAPER,
  closePaper,
  netUnrealized,
  normalizePaper,
  rMultiple,
  riskUsdOf,
  slip,
  type PaperPosition,
  type PaperState,
} from "@/lib/paper";
import {
  allocationSlices,
  equityCurveNow,
  maxDrawdown,
  tradeStats,
  type EquityPoint,
  type Slice,
} from "@/lib/paperStats";
import { load, save } from "@/lib/storage";
import type { Theme } from "@/lib/types";

function money(v: number) {
  const sign = v >= 0 ? "+" : "−";
  return `${sign}$${fmtPrice(Math.abs(v), 2)}`;
}
function fmtQty(q: number) {
  if (!Number.isFinite(q)) return "—";
  return q.toFixed(8).replace(/\.?0+$/, "");
}
function fmtR(v: number | undefined) {
  if (v === undefined || !Number.isFinite(v)) return "—";
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(2)}R`;
}
function fmtWhen(t: number) {
  return new Date(t).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

function Donut({ slices, totalLabel, totalValue }: { slices: Slice[]; totalLabel: string; totalValue: string }) {
  const sum = slices.reduce((s, x) => s + x.value, 0);
  const R = 36;
  const C = 2 * Math.PI * R;
  let off = 0;
  const arcs =
    sum > 0
      ? slices.map((sl) => {
          const len = (sl.value / sum) * C;
          const item = { ...sl, dash: `${len.toFixed(2)} ${(C - len).toFixed(2)}`, off };
          off += len;
          return item;
        })
      : [];
  return (
    <div className="pf-donut" data-testid="pf-donut">
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle cx="50" cy="50" r={R} className="pf-donut-track" />
        {arcs.map((a) => (
          <circle
            key={a.label}
            cx="50"
            cy="50"
            r={R}
            fill="none"
            stroke={a.color}
            strokeWidth="14"
            strokeDasharray={a.dash}
            strokeDashoffset={(-a.off).toFixed(2)}
            strokeLinecap="butt"
            transform="rotate(-90 50 50)"
          />
        ))}
      </svg>
      <div className="pf-donut-center">
        <small>{totalLabel}</small>
        <b>{totalValue}</b>
      </div>
    </div>
  );
}

function EquityCurve({ points }: { points: EquityPoint[] }) {
  const W = 320;
  const H = 140;
  const pad = { l: 8, r: 8, t: 10, b: 10 };
  const ys = points.map((p) => p.equity);
  const lo = Math.min(...ys);
  const hi = Math.max(...ys);
  const span = hi - lo || Math.max(Math.abs(hi) * 0.02, 1);
  const xs = points.map((p) => p.t);
  const t0 = Math.min(...xs);
  const t1 = Math.max(...xs);
  const tspan = t1 - t0 || 1;
  const xy = (p: EquityPoint) => {
    const x = pad.l + ((p.t - t0) / tspan) * (W - pad.l - pad.r);
    const y = pad.t + (1 - (p.equity - lo) / span) * (H - pad.t - pad.b);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };
  const d = points.length ? `M${points.map(xy).join(" L")}` : "";
  const last = points[points.length - 1];
  const first = points[0];
  const up = (last?.equity ?? 0) >= (first?.equity ?? 0);
  return (
    <div className="pf-curve" data-testid="pf-curve" data-ready={d ? "true" : "false"}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        {d && (
          <path
            d={d}
            fill="none"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className={up ? "up" : "down"}
            vectorEffect="non-scaling-stroke"
          />
        )}
      </svg>
      <div className="pf-curve-range">
        <span>{first ? `$${fmtPrice(first.equity, 2)}` : "—"}</span>
        <span>{last ? `$${fmtPrice(last.equity, 2)}` : "—"}</span>
      </div>
    </div>
  );
}

export default function PortfolioHome({
  onOpenChart,
  onGoMarkets,
}: {
  onOpenChart: (symbol?: string) => void;
  onGoMarkets: (tab?: "watch" | "movers" | "all") => void;
}) {
  const [theme, setTheme] = useState<Theme>(() => load<Theme>("tv.theme", "light"));
  const [paper, setPaper] = useState<PaperState>(() => normalizePaper(load("tv.paper", null)));
  const [marks, setMarks] = useState<Record<string, number>>({});
  const [feed, setFeed] = useState<"loading" | "live" | "offline" | "error">("loading");
  const [confirmReset, setConfirmReset] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  const updatePaper = useCallback((next: PaperState) => {
    setPaper(next);
    save("tv.paper", next);
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save("tv.theme", theme);
  }, [theme]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  const streamSyms = useMemo(() => Array.from(new Set(paper.open.map((p) => p.symbol))).sort(), [paper.open]);
  const streamKey = streamSyms.join(",");
  useEffect(() => {
    const list = streamKey.split(",").filter(Boolean);
    if (!list.length) {
      setFeed("live");
      return;
    }
    let alive = true;
    fetchTickers(list)
      .then((rows) => {
        if (!alive) return;
        setMarks((m) => {
          const next = { ...m };
          rows.forEach((r) => (next[r.symbol] = r.last));
          return next;
        });
      })
      .catch(() => {});
    const pending: Record<string, number> = {};
    const unsub = subscribe(
      `/stream?streams=${list.map((x) => `${x.toLowerCase()}@miniTicker`).join("/")}`,
      (m) => {
        const t = parseMiniTickerMsg(m);
        if (t) pending[t.symbol] = t.last;
      },
      (st) => alive && setFeed(st === "live" ? "live" : "offline"),
    );
    const flush = setInterval(() => {
      const keys = Object.keys(pending);
      if (!keys.length) return;
      const batch = { ...pending };
      keys.forEach((k) => delete pending[k]);
      setMarks((m) => ({ ...m, ...batch }));
    }, 700);
    return () => {
      alive = false;
      unsub();
      clearInterval(flush);
    };
  }, [streamKey]);

  const markOf = useCallback((p: PaperPosition) => marks[p.symbol] ?? p.entry, [marks]);

  const rows = useMemo(
    () =>
      paper.open.map((p) => {
        const mark = markOf(p);
        const u = netUnrealized(p, mark);
        const risk = riskUsdOf(p);
        return { p, mark, u, r: rMultiple(u.net, risk), notional: p.qty * mark };
      }),
    [paper.open, markOf],
  );
  const upnl = rows.reduce((s, r) => s + r.u.net, 0);
  const exposure = rows.reduce((s, r) => s + r.notional, 0);
  const cash = paper.account.balance;
  const equity = cash + upnl;
  const stats = useMemo(() => tradeStats(paper.history), [paper.history]);
  const curve = useMemo(() => equityCurveNow(paper, upnl), [paper, upnl]);
  const dd = useMemo(() => maxDrawdown(curve), [curve]);
  const slices = useMemo(() => allocationSlices(rows.map((r) => ({ symbol: r.p.symbol, notional: r.notional }))), [rows]);
  const empty = paper.open.length === 0 && paper.history.length === 0;

  const closePos = (p: PaperPosition) => {
    const px = slip(p.side, markOf(p), paper.account.slippagePct, false);
    updatePaper(closePaper(paper, p.id, px, "manual"));
    setToast(`${p.symbol} closed @ ${fmtPrice(px)}`);
  };

  const doReset = () => {
    updatePaper({ account: { ...DEFAULT_PAPER.account }, open: [], history: [] });
    setConfirmReset(false);
    setToast("Paper account reset to $10,000");
  };

  const pf = (v: number | undefined, kind: "pct" | "usd" | "mult" | "num" = "num") => {
    if (v === undefined || !Number.isFinite(v)) return "—";
    if (v === Infinity) return "∞";
    if (kind === "pct") return `${(v * 100).toFixed(1)}%`;
    if (kind === "usd") return money(v);
    if (kind === "mult") return `${v.toFixed(2)}×`;
    return v.toFixed(2);
  };

  return (
    <div className="app mk-app pf-app" data-testid="pf-root">
      <header className="nav glass mk-nav">
        <div className="brand">
          <Logo />
          <span>Halo</span>
        </div>
        <span className="nav-sep" />
        <div className="seg mk-nav-seg" role="tablist" aria-label="Screens">
          <button type="button" role="tab" aria-selected={false} onClick={() => onGoMarkets()} data-testid="nav-markets">
            Markets
          </button>
          <button type="button" role="tab" aria-selected className="on" data-testid="nav-portfolio-on">
            Portfolio
          </button>
          <button type="button" role="tab" aria-selected={false} onClick={() => onOpenChart()} data-testid="nav-chart">
            Chart
          </button>
        </div>
        <h1 className="mk-title">Portfolio</h1>
        <div className="nav-right">
          <span className={`status ${feed === "live" ? "live" : feed === "error" ? "error" : ""}`} role="status" aria-label={`Feed ${feed}`} title={`Feed: ${feed}`}>
            <i /> <span className="status-txt">{feed === "live" ? "Live" : feed === "loading" ? "Loading" : "Reconnecting"}</span>
          </span>
          <button type="button" className="icon-btn" onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))} aria-label="Toggle theme" title="Toggle theme" data-testid="pf-theme">
            {theme === "light" ? <IconMoon /> : <IconSun />}
          </button>
        </div>
      </header>

      <main className="pf-body">
        <section className="mk-card glass pf-hero" aria-label="Account summary">
          <div className="mk-card-title">
            <span>Paper portfolio</span>
            <span className="mk-badge">Simulation · no real funds</span>
          </div>
          <div className="pf-hero-nums">
            <div className="mk-equity">
              <small>Equity</small>
              <b data-testid="pf-equity">${fmtPrice(equity, 2)}</b>
            </div>
            <div className="pf-hero-grid">
              <span>
                <small>Cash</small>
                <b data-testid="pf-cash">${fmtPrice(cash, 2)}</b>
              </span>
              <span>
                <small>Open P/L (net)</small>
                <b className={upnl >= 0 ? "up" : "down"} data-testid="pf-upnl">
                  {money(upnl)}
                </b>
              </span>
              <span>
                <small>Realized P/L</small>
                <b className={stats.realized >= 0 ? "up" : "down"} data-testid="pf-realized">
                  {money(stats.realized)}
                </b>
              </span>
              <span>
                <small>Open exposure</small>
                <b data-testid="pf-exposure">${fmtPrice(exposure, 2)}</b>
              </span>
            </div>
          </div>
        </section>

        {empty && (
          <section className="mk-card glass pf-empty" data-testid="pf-empty">
            <h2>No paper trades yet</h2>
            <p>
              This is a local simulation. Open any chart, go to the <b>Positions</b> tab in the side panel, set a size (and optionally a stop and target), then tap <b>Open paper long</b> or{" "}
              <b>Open paper short</b>. Trades, fees and this portfolio stay in your browser — nothing is sent to an exchange.
            </p>
            <button type="button" className="cta" onClick={() => onOpenChart()} data-testid="pf-empty-chart">
              <IconChartNav width={16} height={16} /> Open a chart to trade
            </button>
          </section>
        )}

        <div className="pf-grid">
          <section className="mk-card glass pf-positions" aria-label="Open positions">
            <div className="mk-card-title">
              <span>Open positions</span>
              <span className="mk-badge">{rows.length}</span>
            </div>
            {rows.length ? (
              <div className="pf-table-wrap">
                <table className="pf-table pf-open-table" data-testid="pf-open-table">
                  <thead>
                    <tr>
                      <th>Symbol</th>
                      <th>Side</th>
                      <th className="num">Qty</th>
                      <th className="num">Entry</th>
                      <th className="num">Mark</th>
                      <th className="num">Open P/L (net)</th>
                      <th className="num">R</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map(({ p, mark, u, r }) => (
                      <tr
                        key={p.id}
                        className="pf-pos"
                        data-testid="pf-open-row"
                        data-symbol={p.symbol}
                        tabIndex={0}
                        role="link"
                        aria-label={`${p.side} ${p.symbol}. Open chart`}
                        onClick={() => onOpenChart(p.symbol)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            onOpenChart(p.symbol);
                          }
                        }}
                      >
                        <td>
                          <span className="pf-sym">
                            <span className="coin sm">{splitPair(p.symbol).base.slice(0, 1)}</span>
                            <b>{splitPair(p.symbol).base}</b>
                            <small>{splitPair(p.symbol).quote}</small>
                          </span>
                        </td>
                        <td>
                          <span className={`pf-side ${p.side}`}>{p.side}</span>
                        </td>
                        <td className="num">{fmtQty(p.qty)}</td>
                        <td className="num">{fmtPrice(p.entry)}</td>
                        <td className="num" data-testid="pf-mark">
                          {fmtPrice(mark)}
                        </td>
                        <td className={`num ${u.net >= 0 ? "up" : "down"}`} data-testid="pf-row-upnl">
                          {money(u.net)}
                        </td>
                        <td className={`num ${r === undefined ? "" : r >= 0 ? "up" : "down"}`} data-testid="pf-row-r">
                          {fmtR(r)}
                        </td>
                        <td className="pf-row-act" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                          <button type="button" className="pill-btn pf-close" onClick={() => closePos(p)} data-testid="pf-close" aria-label={`Close ${p.side} ${p.symbol} at market`}>
                            Close
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              !empty && <p className="pf-muted">No open positions. Open a long or short from any chart.</p>
            )}
          </section>

          <aside className="pf-side">
            <section className="mk-card glass" aria-label="Allocation">
              <div className="mk-card-title">
                <span>Allocation</span>
                <span className="mk-badge">By notional</span>
              </div>
              {slices.length ? (
                <>
                  <Donut slices={slices} totalLabel="Exposure" totalValue={`$${fmtPrice(exposure, 0)}`} />
                  <ul className="pf-legend">
                    {slices.map((s) => (
                      <li key={s.label}>
                        <i style={{ background: s.color }} />
                        <b>{splitPair(s.label).base}</b>
                        <span>${fmtPrice(s.value, 0)}</span>
                        <small>{exposure ? `${((s.value / exposure) * 100).toFixed(0)}%` : ""}</small>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="pf-muted">No open exposure to allocate.</p>
              )}
            </section>
            <section className="mk-card glass" aria-label="Equity curve">
              <div className="mk-card-title">
                <span>Equity curve</span>
                <span className="mk-badge">From trade history</span>
              </div>
              <EquityCurve points={curve} />
            </section>
            <section className="mk-card glass pf-stats" aria-label="Performance">
              <div className="mk-card-title">
                <span>Performance</span>
                <span className="mk-badge">{stats.n} closed</span>
              </div>
              <div className="pf-stats-grid">
                <span>
                  <small>Win rate</small>
                  <b data-testid="pf-winrate">{pf(stats.winRate, "pct")}</b>
                </span>
                <span>
                  <small>Profit factor</small>
                  <b data-testid="pf-pf">{pf(stats.profitFactor, "mult")}</b>
                </span>
                <span>
                  <small>Expectancy</small>
                  <b data-testid="pf-expectancy">{pf(stats.expectancy, "usd")}</b>
                </span>
                <span>
                  <small>Avg R</small>
                  <b data-testid="pf-avgr">{stats.avgR === undefined ? "—" : fmtR(stats.avgR)}</b>
                </span>
                <span>
                  <small>Max drawdown</small>
                  <b data-testid="pf-dd">
                    {dd.abs > 0 ? `${money(-dd.abs)} (${(dd.pct * 100).toFixed(1)}%)` : "$0.00"}
                  </b>
                </span>
                <span>
                  <small>Fees paid</small>
                  <b data-testid="pf-fees">${fmtPrice(stats.fees, 2)}</b>
                </span>
              </div>
            </section>
          </aside>
        </div>

        <section className="mk-card glass pf-history" aria-label="Trade history">
          <div className="mk-card-title">
            <span>Trade history</span>
            <span className="mk-badge">Net of fees</span>
          </div>
          {paper.history.length ? (
            <div className="pf-table-wrap">
              <table className="pf-table" data-testid="pf-history-table">
                <thead>
                  <tr>
                    <th>Closed</th>
                    <th>Symbol</th>
                    <th>Side</th>
                    <th className="num">Qty</th>
                    <th className="num">Entry → Exit</th>
                    <th className="num">Fees</th>
                    <th className="num">Net P/L</th>
                    <th>Reason</th>
                  </tr>
                </thead>
                <tbody>
                  {paper.history.map((t) => (
                    <tr key={`${t.id}-${t.closedAt}`} data-testid="pf-history-row" data-symbol={t.symbol}>
                      <td>{fmtWhen(t.closedAt)}</td>
                      <td>
                        <b>{splitPair(t.symbol).base}</b>
                        <small className="pf-quote"> {splitPair(t.symbol).quote}</small>
                      </td>
                      <td>
                        <span className={`pf-side ${t.side}`}>{t.side}</span>
                      </td>
                      <td className="num">{fmtQty(t.qty)}</td>
                      <td className="num">
                        {fmtPrice(t.entry)} → {fmtPrice(t.exit)}
                      </td>
                      <td className="num" data-testid="pf-hist-fees">
                        ${fmtPrice(t.fees ?? 0, 2)}
                      </td>
                      <td className={`num ${t.pnl >= 0 ? "up" : "down"}`}>{money(t.pnl)}</td>
                      <td className="pf-reason">{t.reason === "sl" ? "Stop" : t.reason === "tp" ? "Target" : "Manual"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            !empty && <p className="pf-muted">Closed paper trades will show up here, with entry, exit and fees.</p>
          )}
        </section>

        <section className="mk-card glass pf-reset-card">
          <div>
            <b>Reset paper account</b>
            <p>Clears open positions and history, and restores a $10,000 starting balance. This cannot be undone.</p>
          </div>
          <button type="button" className="pill-btn pf-reset" onClick={() => setConfirmReset(true)} data-testid="pf-reset">
            Reset account
          </button>
        </section>
      </main>

      <nav className="mk-bnav glass" aria-label="Main">
        <button type="button" onClick={() => onGoMarkets("watch")} data-testid="mk-bnav-watch">
          <IconStar width={20} height={20} />
          <span>Watch</span>
        </button>
        <button type="button" onClick={() => onGoMarkets("movers")} data-testid="mk-bnav-movers">
          <IconTrendUp width={20} height={20} />
          <span>Movers</span>
        </button>
        <button type="button" onClick={() => onGoMarkets("all")} data-testid="mk-bnav-all">
          <IconMarkets width={20} height={20} />
          <span>Markets</span>
        </button>
        <button type="button" className="on" aria-current="page" data-testid="mk-bnav-portfolio">
          <IconPortfolio width={20} height={20} />
          <span>Paper</span>
        </button>
        <button type="button" onClick={() => onOpenChart()} data-testid="mk-bnav-chart">
          <IconChartNav width={20} height={20} />
          <span>Chart</span>
        </button>
      </nav>

      {confirmReset && (
        <div className="modal-backdrop" data-testid="pf-reset-modal" onMouseDown={() => setConfirmReset(false)}>
          <div className="modal glass pf-confirm" role="dialog" aria-label="Reset paper account" onMouseDown={(e) => e.stopPropagation()}>
            <h2>Reset paper account?</h2>
            <p>All open positions and trade history will be deleted, and the balance will return to $10,000. This stays in your browser only, but it cannot be undone.</p>
            <div className="pf-confirm-acts">
              <button type="button" className="pill-btn" onClick={() => setConfirmReset(false)} data-testid="pf-reset-cancel">
                Cancel
              </button>
              <button type="button" className="cta pf-reset-go" onClick={doReset} data-testid="pf-reset-confirm">
                Reset account
              </button>
            </div>
          </div>
        </div>
      )}
      {toast && (
        <div className="toasts">
          <div className="toast glass" role="status">
            <b>{toast}</b>
          </div>
        </div>
      )}
    </div>
  );
}
