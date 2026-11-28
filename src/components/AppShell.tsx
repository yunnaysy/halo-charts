"use client";

import { useCallback, useEffect, useState } from "react";
import MarketsHome from "./MarketsHome";
import PortfolioHome from "./PortfolioHome";
import TradingApp from "./TradingApp";
import { load, save } from "@/lib/storage";

type Route = { name: "markets" } | { name: "portfolio" } | { name: "chart"; symbol?: string };

/**
 * Hash routes: #/markets (default), #/portfolio, and #/chart/BTCUSDT.
 * Old links with ?symbol=… (and no hash) still open the chart directly.
 */
export function parseRoute(loc: Pick<Location, "hash" | "search">): Route {
  const h = loc.hash || "";
  const m = /^#\/chart(?:\/([A-Za-z0-9]{3,20}))?/.exec(h);
  if (m) return { name: "chart", symbol: m[1]?.toUpperCase() };
  if (h.startsWith("#/portfolio") || h.startsWith("#/paper")) return { name: "portfolio" };
  if (h.startsWith("#/markets") || h.startsWith("#/watchlist")) return { name: "markets" };
  if (new URLSearchParams(loc.search).get("symbol")) return { name: "chart" };
  return { name: "markets" };
}

export default function AppShell() {
  const [route, setRoute] = useState<Route | null>(null);

  useEffect(() => {
    document.documentElement.dataset.theme = load<string>("tv.theme", "light");
    const sync = () => setRoute(parseRoute(window.location));
    sync();
    window.addEventListener("popstate", sync);
    window.addEventListener("hashchange", sync);
    return () => {
      window.removeEventListener("popstate", sync);
      window.removeEventListener("hashchange", sync);
    };
  }, []);

  const goMarkets = useCallback((tab?: "watch" | "movers" | "all") => {
    if (tab) save("tv.mkTab", tab);
    window.history.pushState(null, "", "/#/markets");
    setRoute({ name: "markets" });
  }, []);
  const goPortfolio = useCallback(() => {
    window.history.pushState(null, "", "/#/portfolio");
    setRoute({ name: "portfolio" });
  }, []);
  const goChart = useCallback((symbol?: string) => {
    const sym = (symbol || load<string>("tv.symbol", "BTCUSDT")).toUpperCase();
    window.history.pushState(null, "", `/#/chart/${sym}`);
    setRoute({ name: "chart", symbol: sym });
  }, []);

  if (!route) return <div className="app-boot" aria-hidden="true" />;
  if (route.name === "markets") return <MarketsHome onOpenChart={goChart} onGoPortfolio={goPortfolio} />;
  if (route.name === "portfolio") return <PortfolioHome onOpenChart={goChart} onGoMarkets={goMarkets} />;
  return (
    <TradingApp
      key={route.symbol ?? "legacy"}
      initialSymbol={route.symbol}
      onGoMarkets={goMarkets}
      onGoPortfolio={goPortfolio}
    />
  );
}
