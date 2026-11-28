// v4: Markets / Watchlist home screen, routing, persistence, chart watchlist panel, mobile layouts.
import pkg from "/home/box/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js";
const { chromium } = pkg;
import fs from "node:fs";

const OUT = process.env.HALO_OUT || "/tmp/halo-v4-shots";
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.HALO_BASE || "http://127.0.0.1:3000";
const errors = [];
let passes = 0;
const ok = (name, extra = {}) => {
  passes++;
  console.log("PASS", name, JSON.stringify(extra));
};
const assert = (cond, msg) => {
  if (!cond) throw new Error("ASSERT: " + msg);
};
const attachLogs = (page, label) => {
  page.on("pageerror", (e) => errors.push(`[${label} pageerror] ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`[${label} console] ${m.text()}`); });
};
const ls = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), key);
const rowsSyms = (page) => page.$$eval('[data-testid="mk-row"]', (els) => els.map((e) => e.getAttribute("data-symbol")));
const click = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error("missing " + s);
    el.click();
  }, sel);
const pct = (t) => parseFloat(t.replace("−", "-").replace("+", "").replace("%", "").replace(/,/g, ""));
const gotoMarkets = async (page, url = "/") => {
  await page.goto(BASE + url, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-root"]', { timeout: 20000 });
};
const waitPrices = (page) =>
  page.waitForFunction(() => { const r = [...document.querySelectorAll('[data-testid="mk-row"] [data-testid="mk-last"]')]; return r.length > 0 && r.every((e) => /\d/.test(e.textContent)); }, { timeout: 25000 });
const noHScroll = (page) => page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);

async function desktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  attachLogs(page, "desktop");

  /* --- default route is the Markets home with default watchlist --- */
  await gotoMarkets(page);
  assert((await page.locator('[data-testid="chart-wrap"]').count()) === 0, "chart must not render on home");
  await waitPrices(page);
  const defaults = await rowsSyms(page);
  assert(defaults.join() === "BTCUSDT,ETHUSDT,SOLUSDT,BNBUSDT,XRPUSDT,DOGEUSDT,ADAUSDT,AVAXUSDT", "default watchlist " + defaults);
  ok("opens on Markets home with default watchlist", { rows: defaults.length });

  /* --- row content: price, coloured %, volume, sparkline --- */
  const first = await page.$eval('[data-testid="mk-row"]', (r) => ({
    last: r.querySelector('[data-testid="mk-last"]').textContent,
    chg: r.querySelector('[data-testid="mk-chg"]').textContent,
    cls: r.querySelector('[data-testid="mk-chg"]').className,
    vol: r.querySelector(".mk-vol").textContent,
  }));
  assert(/\d/.test(first.last) && /%$/.test(first.chg) && /\d/.test(first.vol), "row text " + JSON.stringify(first));
  assert(first.cls.includes(pct(first.chg) >= 0 ? "up" : "down"), "colour class matches sign");
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="mk-spark"][data-ready="true"]').length >= 4, { timeout: 25000 });
  ok("rows show price, coloured 24h %, volume and sparkline", first);

  /* --- live updates --- */
  await page.waitForFunction(() => document.querySelector('[data-testid="mk-root"] .status.live'), { timeout: 20000 });
  const snap = () => page.$$eval('[data-testid="mk-last"]', (els) => els.map((e) => e.textContent).join("|"));
  const before = await snap();
  await page.waitForFunction((b) => [...document.querySelectorAll('[data-testid="mk-last"]')].map((e) => e.textContent).join("|") !== b, before, { timeout: 30000 });
  ok("prices update live (WebSocket)");

  /* --- add / reorder / remove / persistence --- */
  await click(page, '[data-testid="mk-add"]');
  await page.waitForSelector('[data-testid="symbol-search"] .search-field input', { timeout: 5000 });
  assert((await page.locator('[data-testid="symbol-search"] .chip.on').first().textContent()).trim() === "USDT", "search defaults to USDT");
  await page.fill('[data-testid="symbol-search"] .search-field input', "LINK");
  await page.waitForSelector('[data-testid="symbol-search"] .result', { timeout: 15000 });
  await page.waitForTimeout(400);
  const picked = await page.evaluate(() => {
    const cands = [...document.querySelectorAll('[data-testid="symbol-search"] .result')];
    const el = cands.find((e) => /^\s*L\s*LINK\s*\/?\s*USDT/i.test(e.textContent || "")) || cands.find((e) => /LINK/.test(e.textContent || ""));
    if (!el) return null;
    const t = (el.textContent || "").slice(0, 40);
    el.click();
    return t;
  });
  assert(picked, "search result found");
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid="mk-row"]')].some((r) => /LINK/.test(r.getAttribute("data-symbol") || "")), { timeout: 8000 });
  const added = (await ls(page, "tv.watchlist")).find((s) => s.startsWith("LINK"));
  assert(added, "persisted add");
  ok("search + add a USDT pair persists", { added });

  await click(page, '[data-testid="mk-edit"]');
  const order0 = await rowsSyms(page);
  await click(page, '[data-testid="mk-row"] [data-testid="mk-down"]');
  const order1 = await rowsSyms(page);
  assert(order1[0] === order0[1] && order1[1] === order0[0], "move down swaps first two");
  assert(JSON.stringify(await ls(page, "tv.watchlist")) === JSON.stringify(order1), "order persisted");
  await page.evaluate(() => document.querySelectorAll('[data-testid="mk-up"]')[1].click());
  assert((await rowsSyms(page))[0] === order0[0], "move up restores");
  ok("reorder with up/down in Edit mode");
  await page.evaluate((s) => document.querySelector(`[data-symbol="${s}"] [data-testid="mk-remove"]`).click(), added);
  assert(!(await rowsSyms(page)).includes(added), "removed");
  assert(!(await ls(page, "tv.watchlist")).includes(added), "removal persisted");
  await click(page, '[data-testid="mk-edit"]');
  await page.evaluate(() => document.querySelectorAll('[data-testid="mk-row"] [data-testid="mk-star"]')[7].click());
  const afterStar = await ls(page, "tv.watchlist");
  assert(afterStar.length === 7, "star toggles removal");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-row"]');
  assert((await rowsSyms(page)).length === 7, "persists across reload");
  ok("remove + star toggle persist across reload");

  /* --- movers --- */
  await click(page, '[data-testid="mk-tab-movers"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="mk-row"]').length >= 10, { timeout: 25000 });
  const gains = await page.$$eval('[data-testid="mk-chg"]', (els) => els.map((e) => e.textContent));
  const gv = gains.map(pct);
  assert(gv.every((v, i) => i === 0 || gv[i - 1] >= v) && gv[0] > 0, "gainers sorted desc " + gains.slice(0, 5));
  await click(page, '[data-testid="mk-dir-lose"]');
  await page.waitForTimeout(300);
  const loses = (await page.$$eval('[data-testid="mk-chg"]', (els) => els.map((e) => e.textContent))).map(pct);
  assert(loses.every((v, i) => i === 0 || loses[i - 1] <= v) && loses[0] < 0, "losers sorted asc");
  ok("top gainers / losers", { topGain: gains[0], topLoss: loses[0] });

  /* --- all markets: sort + filter --- */
  await click(page, '[data-testid="mk-tab-all"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="mk-row"]').length >= 50, { timeout: 25000 });
  const vols = await page.$$eval(".mk-vol", (els) => els.map((e) => e.textContent));
  assert(vols.length >= 50, "many rows");
  await page.fill('[data-testid="mk-filter"]', "ETH");
  await page.waitForTimeout(300);
  const f = await rowsSyms(page);
  assert(f.length > 0 && f.every((s) => s.includes("ETH")), "filter");
  await click(page, '[data-testid="mk-sort-name"]');
  const names = await rowsSyms(page);
  assert(names.join() === [...names].sort().join(), "sort by name asc");
  await click(page, '[data-testid="mk-sort-changePct"]');
  const ch = (await page.$$eval('[data-testid="mk-chg"]', (els) => els.map((e) => e.textContent))).map(pct);
  assert(ch.every((v, i) => i === 0 || ch[i - 1] >= v), "sort by change desc");
  ok("all USDT markets: filter + sortable columns", { matches: f.length });
  await page.fill('[data-testid="mk-filter"]', "");

  /* --- portfolio card with a seeded paper position --- */
  await page.evaluate(() => localStorage.setItem("tv.paper", JSON.stringify({ account: { balance: 10000, riskPct: 1, feePct: 0.1, slippagePct: 0 }, open: [{ id: "p1", symbol: "BTCUSDT", side: "long", entry: 1000, qty: 0.5, openedAt: Date.now(), feePct: 0.1 }], history: [] })));
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-portfolio"]');
  await page.waitForFunction(() => parseFloat(document.querySelector('[data-testid="mk-equity"]').textContent.replace(/[$,]/g, "")) > 20000, { timeout: 25000 });
  const eq = await page.$eval('[data-testid="mk-equity"]', (e) => e.textContent);
  ok("paper portfolio card reflects open paper position", { equity: eq });

  /* --- shot: markets home --- */
  await page.evaluate(() => { localStorage.removeItem("tv.paper"); localStorage.removeItem("tv.watchlist"); localStorage.setItem("tv.mkTab", JSON.stringify("watch")); });
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-row"]');
  await waitPrices(page);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="mk-spark"][data-ready="true"]').length >= 8, { timeout: 25000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${OUT}/desktop-markets.png` });

  /* --- open chart from a row --- */
  await page.evaluate(() => document.querySelector('[data-testid="mk-row"][data-symbol="ETHUSDT"]').click());
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 30000 });
  assert(page.url().endsWith("#/chart/ETHUSDT") || page.url().includes("#/chart/ETHUSDT"), "hash route " + page.url());
  assert((await page.locator(".symbol-btn b").textContent()) === "ETH", "chart symbol");
  ok("row tap opens #/chart/ETHUSDT");

  /* --- chart watchlist panel: visible, collapsible, persisted --- */
  assert(await page.locator("aside.side").isVisible(), "side panel visible");
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${OUT}/desktop-chart-watchlist.png` });
  const w1 = await page.evaluate(() => document.querySelector('[data-testid="chart-wrap"]').getBoundingClientRect().width);
  await click(page, '[data-testid="side-collapse"]');
  await page.waitForTimeout(500);
  assert(!(await page.locator("aside.side").isVisible()), "panel hidden");
  const w2 = await page.evaluate(() => document.querySelector('[data-testid="chart-wrap"]').getBoundingClientRect().width);
  assert(w2 > w1 + 200, `chart widens when collapsed ${w1}->${w2}`);
  const cw = await page.evaluate(() => { const c = document.querySelector('[data-testid="chart-canvas"] canvas'); return c ? c.getBoundingClientRect().width : 0; });
  assert(cw > w1 + 150, `canvas resized ${cw}`);
  assert((await ls(page, "tv.sideCollapsed")) === true, "collapse persisted");
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 30000 });
  assert(!(await page.locator("aside.side").isVisible()), "collapse survives reload");
  await click(page, '[data-testid="side-collapse"]');
  await page.waitForTimeout(300);
  assert(await page.locator("aside.side").isVisible(), "panel re-opens");
  ok("chart watchlist panel collapses, chart resizes, state persists");

  /* --- switching symbol updates the hash; nav back to markets; browser back --- */
  await page.evaluate(() => document.querySelector('.wl-row:not(.active)').click());
  await page.waitForTimeout(500);
  assert(/#\/chart\/[A-Z0-9]+$/.test(page.url()) && !page.url().endsWith("ETHUSDT"), "hash follows symbol " + page.url());
  await page.evaluate(() => { const b = [...document.querySelectorAll('[data-testid="nav-markets"], [data-testid="nav-markets-icon"]')].find((e) => e.offsetParent); b.click(); });
  await page.waitForSelector('[data-testid="mk-root"]');
  assert(page.url().endsWith("#/markets"), "markets hash " + page.url());
  await page.goBack();
  await page.waitForSelector('[data-testid="chart-wrap"]', { timeout: 20000 });
  await page.goBack().catch(() => {});
  ok("nav switches Markets <-> Chart, browser back works");

  /* --- legacy URL keeps opening the chart --- */
  await page.goto(`${BASE}/?symbol=SOLUSDT&tf=15m`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 30000 });
  assert((await page.locator(".symbol-btn b").textContent()) === "SOL", "legacy symbol");
  await page.goto(`${BASE}/#/markets`, { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-root"]');
  ok("legacy ?symbol= links still open the chart; #/markets opens home");

  /* --- theme toggle on home --- */
  await click(page, '[data-testid="mk-theme"]');
  assert((await page.evaluate(() => document.documentElement.dataset.theme)) === "dark", "dark");
  assert((await ls(page, "tv.theme")) === "dark", "theme persisted");
  await click(page, '[data-testid="mk-theme"]');
  ok("theme toggle on Markets home");

  /* --- nav fits in the chart view with the new buttons --- */
  for (const w of [1024, 1280, 1366, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: 800 });
    await page.goto(`${BASE}/#/chart/BTCUSDT`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="chart-wrap"]', { timeout: 20000 });
    await page.waitForTimeout(300);
    const m = await page.evaluate(() => { const n = document.querySelector("header.nav"); const r = n.getBoundingClientRect(); return { sw: n.scrollWidth, cw: n.clientWidth, right: r.right, vw: window.innerWidth, h: r.height }; });
    assert(m.sw <= m.cw + 1 && m.right <= m.vw + 1, `chart nav fits at ${w}: ${JSON.stringify(m)}`);
    await page.goto(`${BASE}/#/markets`, { waitUntil: "domcontentloaded" });
    await page.waitForSelector('[data-testid="mk-root"]');
    const m2 = await page.evaluate(() => { const n = document.querySelector("header.nav"); return { sw: n.scrollWidth, cw: n.clientWidth }; });
    assert(m2.sw <= m2.cw + 1 && (await noHScroll(page)), `markets nav fits at ${w}`);
  }
  ok("nav fits at 1024/1280/1366/1440/1920 on both screens");
  await ctx.close();
}

async function phone(browser, name, viewport, shot) {
  const ctx = await browser.newContext({
    viewport,
    hasTouch: true,
    isMobile: true,
    deviceScaleFactor: 1,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
  });
  const page = await ctx.newPage();
  attachLogs(page, name);
  await gotoMarkets(page);
  await waitPrices(page);
  assert(await noHScroll(page), `${name}: no horizontal scroll`);
  assert(await page.locator('[data-testid="mk-bnav-watch"]').isVisible(), `${name}: bottom nav visible`);
  const bn = await page.$eval(".mk-bnav", (e) => { const r = e.getBoundingClientRect(); return { bottom: r.bottom, vh: window.innerHeight, w: r.width }; });
  assert(bn.bottom <= bn.vh + 1 && bn.bottom > bn.vh - 40, `${name}: bnav pinned ${JSON.stringify(bn)}`);
  const sizes = await page.evaluate(() => {
    const row = document.querySelector('[data-testid="mk-row"]').getBoundingClientRect();
    const btns = [...document.querySelectorAll(".mk-bnav button, .mk-row .mk-act, .mk-tools .pill-btn, .nav .icon-btn")].map((b) => { const r = b.getBoundingClientRect(); return Math.min(r.width, r.height); });
    return { rowH: row.height, minBtn: Math.min(...btns), rowW: row.width };
  });
  assert(sizes.rowH >= 56 && sizes.minBtn >= 40, `${name}: touch targets ${JSON.stringify(sizes)}`);
  ok(`${name}: bottom pill nav, big touch targets, no h-scroll`, sizes);
  // Tabs via bottom nav
  await page.tap('[data-testid="mk-bnav-movers"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="mk-list"]').getAttribute("data-tab") === "movers" && document.querySelectorAll('[data-testid="mk-row"]').length >= 10, { timeout: 25000 });
  await page.tap('[data-testid="mk-bnav-all"]');
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="mk-row"]').length >= 50, { timeout: 25000 });
  assert(await noHScroll(page), `${name}: no h-scroll on markets tab`);
  await page.tap('[data-testid="mk-bnav-watch"]');
  await page.waitForFunction(() => document.querySelector('[data-testid="mk-list"]').getAttribute("data-tab") === "watch");
  ok(`${name}: bottom nav switches sections`);
  // Edit mode fits
  await page.tap('[data-testid="mk-edit"]');
  assert(await noHScroll(page), `${name}: no h-scroll in edit mode`);
  const rowFit = await page.evaluate(() => { const r = document.querySelector('[data-testid="mk-row"]'); return r.scrollWidth <= r.clientWidth + 1; });
  assert(rowFit, `${name}: edit row fits`);
  await page.tap('[data-testid="mk-edit"]');
  await page.waitForTimeout(1200);
  if (shot) await page.screenshot({ path: `${OUT}/${shot}` });
  // Tap row -> chart, then back via top pill
  await page.tap('[data-testid="mk-row"][data-symbol="BTCUSDT"]');
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 30000 });
  assert(page.url().includes("#/chart/BTCUSDT"), `${name}: chart hash`);
  const vis = page.locator('[data-testid="nav-markets"]:visible, [data-testid="nav-markets-icon"]:visible').first();
  assert(await vis.isVisible(), `${name}: Markets switch visible in chart`);
  const chartHeader = await page.evaluate(() => { const n = document.querySelector("header.nav"); const r = n.getBoundingClientRect(); return { h: r.height, vh: window.innerHeight }; });
  assert(chartHeader.h < chartHeader.vh * 0.45, `${name}: chart nav not huge ${JSON.stringify(chartHeader)}`);
  assert(await noHScroll(page), `${name}: chart no h-scroll`);
  await vis.tap();
  await page.waitForSelector('[data-testid="mk-root"]');
  ok(`${name}: tap row opens chart, pill returns to Markets`);
  await ctx.close();
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await desktop(browser);
  await phone(browser, "portrait 412x915", { width: 412, height: 915 }, "mobile-portrait-watchlist.png");
  await phone(browser, "landscape 915x412", { width: 915, height: 412 }, "mobile-landscape-watchlist.png");
} finally {
  await browser.close();
}
const realErrors = errors.filter((e) => !e.includes("favicon") && !e.includes("net::ERR_") && !/Failed to load resource/.test(e) && !/WebSocket connection to .* failed: Ping received after close/.test(e));
console.log(JSON.stringify({ passes, errors: realErrors }, null, 2));
if (realErrors.length) process.exit(1);
console.log("ALL PASS");
