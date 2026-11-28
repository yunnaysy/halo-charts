"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import SymbolSearch from "./SymbolSearch";
import {
  IconArrowDown,
  IconArrowUp,
  IconChartNav,
  IconMarkets,
  IconMoon,
  IconPlus,
  IconPortfolio,
  IconSearch,
  IconStar,
  IconStarFill,
  IconSun,
  IconTrendUp,
  IconX,
  Logo,
} from "./Icons";
import {
  cachedSparkline,
  fetchAllUsdtTickers,
  fetchSparkline,
  fetchTickers,
  parseMiniTickerMsg,
  splitPair,
  subscribe,
  type Ticker,
} from "@/lib/binance";
import { fmtCompact, fmtPct, fmtPrice } from "@/lib/format";
import { breadth, moveItem, normalizeWatchlist, sortTickers, topMovers, type SortKey } from "@/lib/markets";
import { netUnrealized, normalizePaper } from "@/lib/paper";
import { load, save } from "@/lib/storage";
import type { Theme } from "@/lib/types";

type Tab = "watch" | "movers" | "all";
const TABS: { id: Tab; label: string }[] = [
  { id: "watch", label: "Watchlist" },
  { id: "movers", label: "Movers" },
  { id: "all", label: "Markets" },
];

/** Tiny 24h line. Loads lazily when scrolled into view; the last point follows the live price. */
function Sparkline({ symbol, last, up }: { symbol: string; last?: number; up: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [closes, setCloses] = useState<number[] | null>(() => cachedSparkline(symbol));
  useEffect(() => {
    if (closes) return;
    const el = ref.current;
    let alive = true;
    const go = () => fetchSparkline(symbol).then((c) => alive && setCloses(c)).catch(() => {});
    if (!el || typeof IntersectionObserver === "undefined") {
      go();
      return () => {
        alive = false;
      };
    }
    const io = new IntersectionObserver((es) => {
      if (es.some((e) => e.isIntersecting)) {
        io.disconnect();
        go();
      }
    });
    io.observe(el);
    return () => {
      alive = false;
      io.disconnect();
    };
  }, [symbol, closes]);

  const W = 96;
  const H = 32;
  let d = "";
  if (closes && closes.length > 1) {
    const pts = last && last > 0 ? [...closes.slice(0, -1), last] : closes;
    const lo = Math.min(...pts);
    const hi = Math.max(...pts);
    const span = hi - lo || 1;
    d = pts.map((v, i) => `${i ? "L" : "M"}${((i / (pts.length - 1)) * W).toFixed(1)} ${(H - 3 - ((v - lo) / span) * (H - 6)).toFixed(1)}`).join("");
  }
  return (
    <span ref={ref} className={`mk-spark ${up ? "up" : "down"}`} data-testid="mk-spark" data-ready={d ? "true" : "false"}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
        {d ? <path d={d} fill="none" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" /> : <path d={`M0 ${H / 2}H${W}`} className="mk-spark-empty" strokeWidth="1.5" strokeDasharray="2 4" vectorEffect="non-scaling-stroke" />}
      </svg>
    </span>
  );
}

export default function MarketsHome({ onOpenChart, onGoPortfolio }: { onOpenChart: (symbol?: string) => void; onGoPortfolio: () => void }) {
  const [theme, setTheme] = useState<Theme>(() => load<Theme>("tv.theme", "light"));
  const [watchlist, setWatchlist] = useState<string[]>(() => normalizeWatchlist(load<unknown>("tv.watchlist", null)));
  const [tab, setTab] = useState<Tab>(() => {
    const t = load<string>("tv.mkTab", "watch");
    return t === "movers" || t === "all" ? t : "watch";
  });
  const [dir, setDir] = useState<"gain" | "lose">("gain");
  const [edit, setEdit] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: "asc" | "desc" }>({ key: "quoteVolume", dir: "desc" });
  const [filter, setFilter] = useState("");
  const [limit, setLimit] = useState(60);
  const [all, setAll] = useState<Record<string, Ticker>>({});
  const [live, setLive] = useState<Record<string, Ticker>>({});
  const [feed, setFeed] = useState<"loading" | "live" | "offline" | "error">("loading");
  const [search, setSearch] = useState<"add" | "open" | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const paper = useMemo(() => normalizePaper(load("tv.paper", null)), []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save("tv.theme", theme);
  }, [theme]);
  useEffect(() => {
    save("tv.watchlist", watchlist);
  }, [watchlist]);
  useEffect(() => {
    save("tv.mkTab", tab);
  }, [tab]);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 2600);
    return () => clearTimeout(id);
  }, [toast]);

  /* ---- all USDT pairs: REST, refreshed while the tab is visible ---- */
  useEffect(() => {
    let alive = true;
    const ac = new AbortController();
    const run = () => {
      if (document.visibilityState === "hidden") return;
      fetchAllUsdtTickers(ac.signal)
        .then((rows) => {
          if (!alive) return;
          setAll((prev) => {
            const next = { ...prev };
            rows.forEach((r) => (next[r.symbol] = r));
            return next;
          });
          setLive({});
          setFeed((f) => (f === "loading" || f === "error" ? "live" : f));
        })
        .catch((e) => {
          if (alive && (e as Error).name !== "AbortError") setFeed((f) => (f === "loading" ? "error" : f));
        });
    };
    run();
    const id = setInterval(run, 20000);
    return () => {
      alive = false;
      ac.abort();
      clearInterval(id);
    };
  }, []);

  /* ---- live WebSocket for the watchlist + open paper positions ---- */
  const streamSyms = useMemo(
    () => Array.from(new Set([...watchlist, ...paper.open.map((p) => p.symbol)])).sort(),
    [watchlist, paper.open],
  );
  const streamKey = streamSyms.join(",");
  useEffect(() => {
    const list = streamKey.split(",").filter(Boolean);
    if (!list.length) return;
    let alive = true;
    const pending: Record<string, Ticker> = {};
    // Non-USDT symbols are not in the bulk REST call.
    const missing = list.filter((s) => !s.endsWith("USDT"));
    if (missing.length)
      fetchTickers(missing)
        .then((rows) => alive && setAll((p) => ({ ...p, ...Object.fromEntries(rows.map((r) => [r.symbol, r])) })))
        .catch(() => {});
    const unsub = subscribe(
      `/stream?streams=${list.map((x) => `${x.toLowerCase()}@miniTicker`).join("/")}`,
      (m) => {
        const t = parseMiniTickerMsg(m);
        if (t) pending[t.symbol] = t;
      },
      (st) => alive && setFeed((f) => (st === "live" ? "live" : f === "loading" ? f : "offline")),
    );
    const flush = setInterval(() => {
      const keys = Object.keys(pending);
      if (!keys.length) return;
      const batch = { ...pending };
      keys.forEach((k) => delete pending[k]);
      setLive((l) => ({ ...l, ...batch }));
    }, 700);
    return () => {
      alive = false;
      unsub();
      clearInterval(flush);
    };
  }, [streamKey]);

  const tk = useCallback((s: string): Ticker | undefined => live[s] ?? all[s], [live, all]);
  const inList = useMemo(() => new Set(watchlist), [watchlist]);

  const toggleWatch = (sym: string) => {
    setWatchlist((w) => (w.includes(sym) ? w.filter((x) => x !== sym) : [...w, sym]));
    setToast(inList.has(sym) ? `${sym} removed from watchlist` : `${sym} added to watchlist`);
  };

  /* ---- rows for the active tab ---- */
  const allRows = useMemo(() => Object.values(all).map((t) => live[t.symbol] ?? t), [all, live]);
  const rows: { symbol: string; t?: Ticker }[] = useMemo(() => {
    if (tab === "watch") return watchlist.map((s) => ({ symbol: s, t: tk(s) }));
    if (tab === "movers") return topMovers(allRows, dir).map((t) => ({ symbol: t.symbol, t }));
    const q = filter.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    const list = q ? allRows.filter((t) => t.symbol.includes(q)) : allRows;
    return sortTickers(list, sort.key, sort.dir).slice(0, limit).map((t) => ({ symbol: t.symbol, t }));
  }, [tab, watchlist, tk, allRows, dir, filter, sort, limit]);
  const totalMatches = useMemo(() => {
    const q = filter.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    return q ? allRows.filter((t) => t.symbol.includes(q)).length : allRows.length;
  }, [allRows, filter]);

  /* ---- paper summary ---- */
  const pf = useMemo(() => {
    let upnl = 0;
    for (const p of paper.open) upnl += netUnrealized(p, tk(p.symbol)?.last ?? p.entry).net;
    const realized = paper.history.reduce((s, t) => s + t.pnl, 0);
    return { upnl, realized, equity: paper.account.balance + upnl, n: paper.open.length };
  }, [paper, tk]);
  const br = useMemo(() => breadth(allRows), [allRows]);
  const gainers = useMemo(() => topMovers(allRows, "gain", 1)[0], [allRows]);
  const losers = useMemo(() => topMovers(allRows, "lose", 1)[0], [allRows]);

  const sortBtn = (key: SortKey, label: string) => (
    <button
      type="button"
      className={`mk-sort ${sort.key === key ? "on" : ""}`}
      data-testid={`mk-sort-${key}`}
      aria-label={`Sort by ${label}`}
      onClick={() => setSort((s) => (s.key === key ? { key, dir: s.dir === "desc" ? "asc" : "desc" } : { key, dir: key === "name" ? "asc" : "desc" }))}
    >
      {label}
      {sort.key === key && (sort.dir === "desc" ? <IconArrowDown width={12} height={12} /> : <IconArrowUp width={12} height={12} />)}
    </button>
  );

  const goTab = (t: Tab) => {
    setTab(t);
    setEdit(false);
  };
  const pnlCls = (v: number) => (v >= 0 ? "up" : "down");
  const sign = (v: number) => (v >= 0 ? "+" : "−");
  const money = (v: number) => `${sign(v)}$${fmtPrice(Math.abs(v), 2)}`;

  return (
    <div className="app mk-app" data-testid="mk-root">
      {/* ---------- floating pill nav ---------- */}
      <header className="nav glass mk-nav">
        <div className="brand">
          <Logo />
          <span>Halo</span>
        </div>
        <span className="nav-sep" />
        <div className="seg mk-nav-seg" role="tablist" aria-label="Screens">
          <button type="button" role="tab" aria-selected className="on" data-testid="nav-markets-on">
            Markets
          </button>
          <button type="button" role="tab" aria-selected={false} onClick={onGoPortfolio} data-testid="nav-portfolio">
            Portfolio
          </button>
          <button type="button" role="tab" aria-selected={false} onClick={() => onOpenChart()} data-testid="nav-chart">
            Chart
          </button>
        </div>
        <h1 className="mk-title">Markets</h1>
        <button type="button" className="pill-btn mk-nav-search" onClick={() => setSearch("open")} data-testid="mk-search-open" aria-label="Search Binance markets" title="Search Binance markets">
          <IconSearch width={16} height={16} /> <span className="mk-nav-search-txt">Search markets</span>
        </button>
        <div className="nav-right">
          <button type="button" className="icon-btn mk-nav-search-icon" onClick={() => setSearch("open")} aria-label="Search Binance markets" title="Search markets">
            <IconSearch />
          </button>
          <span className={`status ${feed === "live" ? "live" : feed === "error" ? "error" : ""}`} role="status" aria-label={`Feed ${feed}`} title={`Feed: ${feed}`}>
            <i /> <span className="status-txt">{feed === "live" ? "Live" : feed === "loading" ? "Loading" : feed === "error" ? "Error" : "Reconnecting"}</span>
          </span>
          <button type="button" className="icon-btn" onClick={() => setTheme((t) => (t === "light" ? "dark" : "light"))} aria-label="Toggle theme" title="Toggle theme" data-testid="mk-theme">
            {theme === "light" ? <IconMoon /> : <IconSun />}
          </button>
        </div>
      </header>

      <main className="mk-body">
        {/* ---------- side cards ---------- */}
        <aside className="mk-side">
          <section
            className="mk-card glass mk-portfolio"
            data-testid="mk-portfolio"
            aria-label="Paper portfolio"
            role="link"
            tabIndex={0}
            onClick={onGoPortfolio}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                onGoPortfolio();
              }
            }}
          >
            <div className="mk-card-title">
              <span>Paper portfolio</span>
              <span className="mk-badge">Simulation</span>
            </div>
            <div className="mk-equity">
              <small>Equity</small>
              <b data-testid="mk-equity">${fmtPrice(pf.equity, 2)}</b>
            </div>
            <div className="mk-stats3">
              <span>
                <small>Open P/L (net)</small>
                <b className={pnlCls(pf.upnl)}>{money(pf.upnl)}</b>
              </span>
              <span>
                <small>Realized</small>
                <b className={pnlCls(pf.realized)}>{money(pf.realized)}</b>
              </span>
              <span>
                <small>Open positions</small>
                <b>{pf.n}</b>
              </span>
            </div>
            {pf.n === 0 && <p className="mk-hint">No open paper positions. Open a long or short from any chart, then open Portfolio to manage them.</p>}
            <div className="mk-port-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
              <button type="button" className="cta mk-cta" onClick={onGoPortfolio} data-testid="mk-view-portfolio">
                <IconPortfolio width={16} height={16} /> View portfolio
              </button>
              <button type="button" className="pill-btn mk-cta-chart" onClick={() => onOpenChart()} data-testid="mk-open-chart">
                <IconChartNav width={16} height={16} /> Open chart
              </button>
            </div>
          </section>
          <section className="mk-card glass mk-pulse" aria-label="Market pulse">
            <div className="mk-card-title">
              <span>Market pulse</span>
              <span className="mk-badge">24h · USDT</span>
            </div>
            <div className="mk-breadth" aria-label={`${br.up} rising, ${br.down} falling`}>
              <i style={{ flex: Math.max(br.up, 0.001) }} className="up" />
              <i style={{ flex: Math.max(br.down, 0.001) }} className="down" />
            </div>
            <div className="mk-stats3">
              <span>
                <small>Rising</small>
                <b className="up">{br.up || "—"}</b>
              </span>
              <span>
                <small>Falling</small>
                <b className="down">{br.down || "—"}</b>
              </span>
              <span>
                <small>Pairs</small>
                <b>{allRows.length || "—"}</b>
              </span>
            </div>
            {gainers && losers && (
              <div className="mk-pulse-movers">
                <button type="button" onClick={() => onOpenChart(gainers.symbol)}>
                  <small>Top gainer</small>
                  <b>{splitPair(gainers.symbol).base}</b>
                  <span className="up">{fmtPct(gainers.changePct)}</span>
                </button>
                <button type="button" onClick={() => onOpenChart(losers.symbol)}>
                  <small>Top loser</small>
                  <b>{splitPair(losers.symbol).base}</b>
                  <span className="down">{fmtPct(losers.changePct)}</span>
                </button>
              </div>
            )}
          </section>
        </aside>

        {/* ---------- main list ---------- */}
        <section className="mk-card glass mk-main" aria-label="Markets list">
          <div className="mk-head">
            <div className="seg mk-tabs" role="tablist" aria-label="Markets sections">
              {TABS.map((t) => (
                <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? "on" : ""} onClick={() => goTab(t.id)} data-testid={`mk-tab-${t.id}`}>
                  {t.label}
                </button>
              ))}
            </div>
            <div className="mk-tools">
              {tab === "watch" && (
                <>
                  <button type="button" className={`pill-btn ${edit ? "on" : ""}`} onClick={() => setEdit((v) => !v)} data-testid="mk-edit" aria-pressed={edit}>
                    {edit ? "Done" : "Edit"}
                  </button>
                  <button type="button" className="pill-btn mk-add" onClick={() => setSearch("add")} data-testid="mk-add">
                    <IconPlus width={16} height={16} /> Add
                  </button>
                </>
              )}
              {tab === "movers" && (
                <div className="seg" role="tablist" aria-label="Direction">
                  <button type="button" role="tab" aria-selected={dir === "gain"} className={dir === "gain" ? "on" : ""} onClick={() => setDir("gain")} data-testid="mk-dir-gain">
                    Gainers
                  </button>
                  <button type="button" role="tab" aria-selected={dir === "lose"} className={dir === "lose" ? "on" : ""} onClick={() => setDir("lose")} data-testid="mk-dir-lose">
                    Losers
                  </button>
                </div>
              )}
              {tab === "all" && (
                <label className="mk-filter">
                  <IconSearch width={15} height={15} />
                  <input
                    value={filter}
                    onChange={(e) => {
                      setFilter(e.target.value);
                      setLimit(60);
                    }}
                    placeholder="Filter USDT pairs"
                    spellCheck={false}
                    autoComplete="off"
                    data-testid="mk-filter"
                    aria-label="Filter USDT pairs"
                  />
                </label>
              )}
            </div>
          </div>

          <div className="mk-cols" aria-hidden={tab !== "all" ? "true" : undefined}>
            <span>{tab === "all" ? sortBtn("name", "Symbol") : "Symbol"}</span>
            <span className="mk-col-spark">24h</span>
            <span className="mk-col-r">{tab === "all" ? sortBtn("last", "Last") : "Last"}</span>
            <span className="mk-col-r">{tab === "all" ? sortBtn("changePct", "24h %") : "24h %"}</span>
            <span className="mk-col-r mk-col-vol">{tab === "all" ? sortBtn("quoteVolume", "Volume") : "Volume"}</span>
            <span />
          </div>

          <div className="mk-list" data-testid="mk-list" data-tab={tab}>
            {rows.map(({ symbol, t }, i) => {
              const p = splitPair(symbol);
              const up = (t?.changePct ?? 0) >= 0;
              const starred = inList.has(symbol);
              return (
                <div
                  key={symbol}
                  className="mk-row"
                  role="button"
                  tabIndex={0}
                  data-testid="mk-row"
                  data-symbol={symbol}
                  aria-label={`${symbol} ${t ? `${fmtPrice(t.last)}, ${fmtPct(t.changePct)}` : "loading"}. Open chart`}
                  onClick={() => onOpenChart(symbol)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === " ") {
                      e.preventDefault();
                      onOpenChart(symbol);
                    }
                  }}
                >
                  <span className="mk-sym">
                    <span className="coin">{p.base.slice(0, 1)}</span>
                    <span className="mk-sym-txt">
                      <b>{p.base}</b>
                      <small>
                        {p.quote ? `/${p.quote}` : ""}
                        <span className="mk-vol-inline"> · ${fmtCompact(t?.quoteVolume)}</span>
                      </small>
                    </span>
                  </span>
                  <Sparkline symbol={symbol} last={t?.last} up={up} />
                  <span className="mk-last" data-testid="mk-last">{t ? fmtPrice(t.last) : "—"}</span>
                  <span className={`mk-chg ${up ? "up" : "down"}`} data-testid="mk-chg">{t ? fmtPct(t.changePct) : "—"}</span>
                  <span className="mk-vol">{t ? fmtCompact(t.quoteVolume) : "—"}</span>
                  <span className="mk-actions" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => e.stopPropagation()}>
                    {tab === "watch" && edit ? (
                      <>
                        <button type="button" className="mk-act" onClick={() => setWatchlist((w) => moveItem(w, i, -1))} disabled={i === 0} aria-label={`Move ${symbol} up`} title="Move up" data-testid="mk-up">
                          <IconArrowUp width={16} height={16} />
                        </button>
                        <button type="button" className="mk-act" onClick={() => setWatchlist((w) => moveItem(w, i, 1))} disabled={i === rows.length - 1} aria-label={`Move ${symbol} down`} title="Move down" data-testid="mk-down">
                          <IconArrowDown width={16} height={16} />
                        </button>
                        <button type="button" className="mk-act danger" onClick={() => toggleWatch(symbol)} aria-label={`Remove ${symbol}`} title="Remove" data-testid="mk-remove">
                          <IconX width={15} height={15} />
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className={`mk-act star ${starred ? "on" : ""}`}
                        onClick={() => toggleWatch(symbol)}
                        aria-pressed={starred}
                        aria-label={starred ? `Remove ${symbol} from watchlist` : `Add ${symbol} to watchlist`}
                        title={starred ? "Remove from watchlist" : "Add to watchlist"}
                        data-testid="mk-star"
                      >
                        {starred ? <IconStarFill width={18} height={18} /> : <IconStar width={18} height={18} />}
                      </button>
                    )}
                  </span>
                </div>
              );
            })}
            {tab === "watch" && !rows.length && (
              <div className="mk-empty">
                <p>Your watchlist is empty.</p>
                <button type="button" className="cta" onClick={() => setSearch("add")}>
                  <IconPlus width={16} height={16} /> Add a symbol
                </button>
              </div>
            )}
            {tab !== "watch" && !rows.length && (
              <div className="mk-empty">
                <p>{feed === "error" ? "Couldn’t load markets. Check your connection." : Object.keys(all).length ? "No matching pairs." : "Loading markets…"}</p>
              </div>
            )}
            {tab === "all" && rows.length > 0 && totalMatches > rows.length && (
              <button type="button" className="mk-more" onClick={() => setLimit((l) => l + 100)} data-testid="mk-more">
                Show more ({totalMatches - rows.length} left)
              </button>
            )}
          </div>
          <p className="mk-foot">
            Live prices from Binance public data. {tab === "movers" ? "Movers need at least $1M 24h volume." : "Tap a row to open its chart."}
          </p>
        </section>
      </main>

      {/* ---------- mobile bottom pill nav ---------- */}
      <nav className="mk-bnav glass" aria-label="Main">
        <button type="button" className={tab === "watch" ? "on" : ""} onClick={() => goTab("watch")} data-testid="mk-bnav-watch" aria-current={tab === "watch" ? "page" : undefined}>
          <IconStar width={20} height={20} />
          <span>Watch</span>
        </button>
        <button type="button" className={tab === "movers" ? "on" : ""} onClick={() => goTab("movers")} data-testid="mk-bnav-movers" aria-current={tab === "movers" ? "page" : undefined}>
          <IconTrendUp width={20} height={20} />
          <span>Movers</span>
        </button>
        <button type="button" className={tab === "all" ? "on" : ""} onClick={() => goTab("all")} data-testid="mk-bnav-all" aria-current={tab === "all" ? "page" : undefined}>
          <IconMarkets width={20} height={20} />
          <span>Markets</span>
        </button>
        <button type="button" onClick={onGoPortfolio} data-testid="mk-bnav-portfolio">
          <IconPortfolio width={20} height={20} />
          <span>Paper</span>
        </button>
        <button type="button" onClick={() => onOpenChart()} data-testid="mk-bnav-chart">
          <IconChartNav width={20} height={20} />
          <span>Chart</span>
        </button>
      </nav>

      {search && (
        <SymbolSearch
          title={search === "add" ? "Add to watchlist" : "Open chart"}
          initialQuery=""
          defaultQuote="USDT"
          onSelect={(sym) => {
            if (search === "add") {
              setWatchlist((w) => (w.includes(sym) ? w : [...w, sym]));
              setToast(`${sym} added to watchlist`);
              setTab("watch");
              setSearch(null);
            } else {
              setSearch(null);
              onOpenChart(sym);
            }
          }}
          onClose={() => setSearch(null)}
        />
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
