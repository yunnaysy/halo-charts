# Halo Charts — TradingView-style charting MVP

A fast, clean crypto charting web app: live Binance candles, indicators, drawings, a watchlist and local price alerts.
Charts and analysis only. It has **no** brokerage, order entry or trade execution.
Stack: Next.js 16 (App Router) + TypeScript + [TradingView Lightweight Charts v5](https://github.com/tradingview/lightweight-charts) (Apache-2.0). It costs $0: no API keys, no backend, no database.

## Run

```bash
npm install
npm run dev          # http://localhost:3000
npm run build && npm start   # production
```

Deploy: push to any Git host and import into Vercel (zero config; the page is fully static and data is fetched in the browser).

## Features

| Area | What's there |
|---|---|
| Chart | Candlesticks, crosshair with OHLC + % change readout, wheel/pinch zoom, drag pan, resizable panes, local-time axis |
| Data | Binance public REST for history (1,000 bars, more pages load automatically when you scroll left) + WebSocket kline stream for live updates; auto-reconnect with host fallback (`data-api.binance.vision` / `api.binance.com`) |
| Symbols | Search across every active Binance spot market (filter by quote: USDT, USDC, FDUSD, BTC, ETH, BNB), keyboard navigation |
| Timeframes | 1m · 5m · 15m · 1H · 4H · 1D |
| Indicators | Volume pane; MA and EMA overlays (editable periods); RSI 14 pane with 70/30 bands; MACD 12/26/9 pane (line, signal, histogram) |
| Watchlist | Live 24h last price + change %, add/remove, click to open, persisted |
| Drawings | Trend lines (series primitive: they stay correct across timeframes) and horizontal lines, stored per symbol |
| Alerts | Local price alerts (bell tool or the price field), drawn on the chart, checked live against the ticker stream; toast + sound + browser notification |
| Compare | Overlay a second symbol; the price scale switches to % mode (TradingView-style compare) |
| Theme | Light (default: pure white, charcoal `#1C1917`, frosted glass, floating pill nav, 24–28px radii) and dark |
| State | Symbol/TF in the URL (`?symbol=ETHUSDT&tf=4h`), everything else in `localStorage` |
| Mobile | Wrapping pill nav, full-width timeframe bar, watchlist as a bottom sheet |
| Layout | Maximize hides the watchlist and tightens the header; Fullscreen fills the phone or desktop screen (CSS immersive mode + Fullscreen API). In fullscreen: a collapsible drawing toolbar, an Indicators sheet (toggles, periods, alerts), and symbol/timeframe in the top dock |

### Keyboard shortcuts

| Key | Action |
|---|---|
| `1`–`6` | 1m / 5m / 15m / 1H / 4H / 1D |
| any letter or `/` | open symbol search (type-to-search like TradingView) |
| `Alt+T` / `Alt+H` / `Alt+A` | trend line / horizontal line / price alert tool |
| `Alt+M` | maximize / restore chart layout |
| `Alt+F` | enter or exit browser fullscreen |
| `Esc` | cancel the tool, close the menu, or exit fullscreen / maximize |

## Project layout

```
src/app/            layout, page, global styles (design tokens live in globals.css)
src/components/
  TradingApp.tsx    app shell: nav, watchlist, alerts, shortcuts, persistence
  ChartView.tsx     Lightweight Charts wrapper: series, panes, live feed, drawings, legend
  SymbolSearch.tsx  market search modal
src/lib/
  binance.ts        REST + WebSocket helpers (no key)
  indicators.ts     SMA, EMA, RSI (Wilder), MACD
  trendPrimitive.ts canvas trend-line primitive
```

## Notes

- Binance blocks `api.binance.com` in some regions (HTTP 451, e.g. US cloud IPs). The app uses Binance's market-data mirrors `data-api.binance.vision` and `data-stream.binance.vision` first, so it works there too.
- Alerts run in the open browser tab only. There is no server push yet (see backlog).
- The TradingView attribution logo in the chart corner is required by the Lightweight Charts license. Keep it.

## Backlog (next features)

1. **More drawing tools**: rays, parallel channels, Fibonacci retracement, rectangles, text notes; select, drag and delete individual drawings; magnet to OHLC.
2. **Indicator engine**: Bollinger Bands, VWAP, Stochastic RSI, ATR, Ichimoku, SuperTrend, volume profile; per-indicator settings dialog and colours; multiple instances.
3. **Chart types**: Heikin-Ashi, line, area, bars, baseline; log scale toggle; percent and indexed-to-100 modes.
4. **Server alerts**: persist alerts (Vercel KV/Neon) plus a cron or edge worker for alerts that fire while the tab is closed; email, Telegram and push delivery.
5. **Accounts and sync**: sign-in, cloud-saved layouts, watchlists, drawings; shareable chart snapshots and links.
6. **Multi-chart layouts**: 2/4-chart grids with synced crosshair and symbol.
7. **More markets**: Binance futures (funding, open interest), other exchanges through CCXT-style adapters, stocks/forex through a free-tier provider.
8. **Screener**: sortable market table (24h change, volume, RSI) with filters, plus a heatmap.
9. **Replay mode**: bar-by-bar playback for practice.
10. **Order book / trades tape** side panel from the depth and trade streams (read-only).
11. **PWA**: installable, offline shell, mobile touch drawing.
12. **Quality**: Playwright e2e in CI, indicator unit tests, an error boundary and a telemetry hook.
