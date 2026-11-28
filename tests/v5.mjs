// v5: paper portfolio card visibility + dedicated #/portfolio view.
import pkg from "/home/box/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js";
const { chromium } = pkg;
import fs from "node:fs";

const OUT = process.env.HALO_OUT || "/tmp/halo-v5-shots";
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
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(`[${label} console] ${m.text()}`);
  });
};
const noHScroll = (page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 && document.body.scrollWidth <= window.innerWidth + 1);
const click = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error("missing " + s);
    el.click();
  }, sel);

const SEED = {
  account: { balance: 10093.7, riskPct: 1, feePct: 0.1, slippagePct: 0 },
  open: [
    {
      id: "p1",
      symbol: "BTCUSDT",
      side: "long",
      entry: 50000,
      qty: 0.1,
      sl: 10000,
      tp: 200000,
      openedAt: Date.now() - 86400000,
      feePct: 0.1,
    },
  ],
  history: [
    {
      id: "h2",
      symbol: "SOLUSDT",
      side: "short",
      entry: 100,
      exit: 110,
      qty: 10,
      pnl: -102.1,
      gross: -100,
      fees: 2.1,
      pnlPct: -10.21,
      reason: "sl",
      openedAt: Date.now() - 3 * 86400000,
      closedAt: Date.now() - 2 * 86400000,
      sl: 110,
      riskUsd: 102.1,
    },
    {
      id: "h1",
      symbol: "ETHUSDT",
      side: "long",
      entry: 2000,
      exit: 2200,
      qty: 1,
      pnl: 195.8,
      gross: 200,
      fees: 4.2,
      pnlPct: 9.79,
      reason: "tp",
      openedAt: Date.now() - 5 * 86400000,
      closedAt: Date.now() - 4 * 86400000,
      sl: 1900,
      riskUsd: 103.9,
    },
  ],
};

const android = (viewport) => ({
  viewport,
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 1,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
});

async function cardInfo(page) {
  return page.evaluate(() => {
    const el = document.querySelector('[data-testid="mk-portfolio"]');
    if (!el) return { present: false };
    const r = el.getBoundingClientRect();
    const title = el.querySelector(".mk-card-title");
    const tr = title ? title.getBoundingClientRect() : null;
    const ts = title ? getComputedStyle(title) : null;
    return {
      present: true,
      inView: r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.left < innerWidth,
      w: Math.round(r.width),
      h: Math.round(r.height),
      titleShown: !!(ts && ts.display !== "none" && tr && tr.height > 0 && tr.width > 0),
      titleText: (title?.textContent || "").replace(/\s+/g, " ").trim(),
      text: (el.innerText || "").replace(/\s+/g, " ").trim(),
    };
  });
}

async function checkCard(browser, name, opts, shot) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  attachLogs(page, name);
  await page.goto(BASE + "/", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-root"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="mk-portfolio"]', { timeout: 10000 });
  await page.waitForSelector('[data-testid="mk-view-portfolio"]', { state: 'attached', timeout: 10000 });
  const info = await cardInfo(page);
  assert(info.present && info.inView, `${name}: card missing or off-screen ${JSON.stringify(info)}`);
  assert(info.titleShown && /Paper portfolio/i.test(info.titleText), `${name}: title hidden or unlabeled ${JSON.stringify(info)}`);
  assert(/Equity/i.test(info.text) && /\$/.test(info.text), `${name}: no equity ${info.text}`);
  assert(await page.locator('[data-testid="mk-view-portfolio"]').isVisible(), `${name}: View portfolio hidden`);
  assert(await noHScroll(page), `${name}: horizontal scroll`);
  if (shot) await page.screenshot({ path: `${OUT}/${shot}` });
  ok(`${name}: paper portfolio card visible and labeled`, { h: info.h, w: info.w });
  await ctx.close();
  return info;
}

async function desktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  attachLogs(page, "desktop");

  /* empty state */
  await page.goto(BASE + "/#/portfolio", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="pf-root"]', { timeout: 20000 });
  assert(page.url().includes("#/portfolio"), "hash " + page.url());
  await page.waitForSelector('[data-testid="pf-empty"]');
  const empty = await page.$eval('[data-testid="pf-empty"]', (e) => e.innerText);
  assert(/Open paper long|Positions/i.test(empty) && /chart/i.test(empty), "empty copy " + empty.slice(0, 160));
  assert((await page.locator('[data-testid="pf-equity"]').textContent()) === "$10,000.00", "default equity");
  ok("empty portfolio explains how to open a paper trade");

  /* seed a sample account */
  await page.evaluate((seed) => localStorage.setItem("tv.paper", JSON.stringify(seed)), SEED);
  await page.reload({ waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="pf-open-row"]', { timeout: 15000 });
  await page.waitForFunction(() => {
    const m = document.querySelector('[data-testid="pf-mark"]');
    return m && /\d/.test(m.textContent || "") && m.textContent !== "50,000.00";
  }, { timeout: 25000 }).catch(() => {}); // mark may equal entry briefly; still OK if live hasn't arrived
  await page.waitForTimeout(1200);

  const cash = await page.$eval('[data-testid="pf-cash"]', (e) => e.textContent);
  assert(cash === "$10,093.70", "cash " + cash);
  const eq = await page.$eval('[data-testid="pf-equity"]', (e) => e.textContent);
  assert(eq !== "$10,000.00" && eq !== cash, "equity should include open P/L: " + eq);
  const realized = await page.$eval('[data-testid="pf-realized"]', (e) => e.textContent);
  assert(realized === "+$93.70", "realized " + realized);

  const row = await page.$eval('[data-testid="pf-open-row"]', (r) => ({
    symbol: r.getAttribute("data-symbol"),
    text: r.innerText.replace(/\s+/g, " "),
    upnl: r.querySelector('[data-testid="pf-row-upnl"]')?.textContent,
    r: r.querySelector('[data-testid="pf-row-r"]')?.textContent,
    mark: r.querySelector('[data-testid="pf-mark"]')?.textContent,
  }));
  assert(row.symbol === "BTCUSDT" && /long/i.test(row.text) && /0\.1/.test(row.text) && /50,000/.test(row.text), "open row " + row.text);
  assert(row.upnl && /\$/.test(row.upnl), "upnl " + row.upnl);
  assert(row.r && /R$/.test(row.r) && row.r !== "—", "R " + row.r);
  assert(await page.locator('[data-testid="pf-donut"]').isVisible(), "donut missing");
  assert((await page.locator('[data-testid="pf-curve"]').getAttribute("data-ready")) === "true", "curve");
  assert((await page.locator('[data-testid="pf-winrate"]').textContent()) === "50.0%", "win rate");
  assert((await page.locator('[data-testid="pf-pf"]').textContent()) === "1.92×", "profit factor");
  assert((await page.locator('[data-testid="pf-expectancy"]').textContent()) === "+$46.85", "expectancy");
  assert((await page.locator('[data-testid="pf-avgr"]').textContent()) === "+0.44R", "avg R");
  const dd = await page.$eval('[data-testid="pf-dd"]', (e) => e.textContent);
  assert(/\$102\.10/.test(dd) && /1\.0%/.test(dd), "drawdown " + dd);
  assert((await page.locator('[data-testid="pf-fees"]').textContent()) === "$6.30", "fees");
  const hist = await page.$$eval('[data-testid="pf-history-row"]', (els) =>
    els.map((e) => ({ symbol: e.getAttribute("data-symbol"), fees: e.querySelector('[data-testid="pf-hist-fees"]')?.textContent, text: e.innerText.replace(/\s+/g, " ") })),
  );
  assert(hist.length === 2, "history count " + hist.length);
  assert(hist.some((h) => h.symbol === "ETHUSDT" && h.fees === "$4.20"), "eth fees " + JSON.stringify(hist));
  assert(hist.some((h) => h.symbol === "SOLUSDT" && h.fees === "$2.10"), "sol fees");
  ok("seeded portfolio shows equity, cash, position, donut, curve, stats and history", { equity: eq, r: row.r, dd });

  await page.screenshot({ path: `${OUT}/desktop-portfolio.png` });

  /* tap row opens the chart */
  await click(page, '[data-testid="pf-open-row"][data-symbol="BTCUSDT"]');
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 30000 });
  assert(page.url().includes("#/chart/BTCUSDT"), "chart hash " + page.url());
  assert(await page.locator('[data-testid="nav-portfolio-icon"]:visible, [data-testid="nav-portfolio"]:visible').count() > 0, "portfolio reachable from chart nav");
  await page.goBack();
  await page.waitForSelector('[data-testid="pf-root"]');
  ok("position row opens #/chart/BTCUSDT; back returns to portfolio");

  /* close button */
  const beforeCash = await page.$eval('[data-testid="pf-cash"]', (e) => e.textContent);
  await click(page, '[data-testid="pf-close"]');
  await page.waitForFunction(() => !document.querySelector('[data-testid="pf-open-row"]'), { timeout: 8000 });
  const histN = await page.locator('[data-testid="pf-history-row"]').count();
  assert(histN === 3, "history after close " + histN);
  const cash2 = await page.$eval('[data-testid="pf-cash"]', (e) => e.textContent);
  assert(cash2 !== beforeCash, `cash should move on close ${beforeCash} -> ${cash2}`);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem("tv.paper") || "null"));
  assert(stored.open.length === 0 && stored.history.length === 3, "persisted close");
  ok("close button realizes the position into history", { cash: cash2 });

  /* reset with confirm */
  await click(page, '[data-testid="pf-reset"]');
  await page.waitForSelector('[data-testid="pf-reset-modal"]');
  await click(page, '[data-testid="pf-reset-cancel"]');
  assert((await page.locator('[data-testid="pf-history-row"]').count()) === 3, "cancel kept history");
  await click(page, '[data-testid="pf-reset"]');
  await click(page, '[data-testid="pf-reset-confirm"]');
  await page.waitForSelector('[data-testid="pf-empty"]');
  assert((await page.locator('[data-testid="pf-equity"]').textContent()) === "$10,000.00", "reset equity");
  const cleared = await page.evaluate(() => JSON.parse(localStorage.getItem("tv.paper") || "null"));
  assert(cleared.open.length === 0 && cleared.history.length === 0 && cleared.account.balance === 10000, "reset persisted");
  ok("reset requires confirm and restores $10,000");

  /* card on markets opens portfolio */
  await page.goto(BASE + "/#/markets", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-portfolio"]');
  await click(page, '[data-testid="mk-view-portfolio"]');
  await page.waitForSelector('[data-testid="pf-root"]');
  assert(page.url().includes("#/portfolio"), "from view button");
  await page.goto(BASE + "/#/markets", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="mk-portfolio"]');
  await click(page, '[data-testid="mk-portfolio"]');
  await page.waitForSelector('[data-testid="pf-root"]');
  ok("Markets card and View portfolio open #/portfolio");

  /* top nav + widths */
  for (const w of [1024, 1280, 1366, 1440, 1920]) {
    await page.setViewportSize({ width: w, height: 800 });
    for (const hash of ["/#/markets", "/#/portfolio", "/#/chart/BTCUSDT"]) {
      await page.goto(BASE + hash, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(400);
      const m = await page.evaluate(() => {
        const n = document.querySelector("header.nav");
        return { sw: n.scrollWidth, cw: n.clientWidth };
      });
      assert(m.sw <= m.cw + 1 && (await noHScroll(page)), `nav overflow at ${w} ${hash}: ${JSON.stringify(m)}`);
    }
  }
  ok("nav fits at 1024/1280/1366/1440/1920 on Markets, Portfolio and Chart");
  await ctx.close();
}

async function mobilePortfolio(browser, name, viewport, shot) {
  const ctx = await browser.newContext(android(viewport));
  const page = await ctx.newPage();
  attachLogs(page, name);
  await page.addInitScript((seed) => localStorage.setItem("tv.paper", JSON.stringify(seed)), SEED);
  await page.goto(BASE + "/#/portfolio", { waitUntil: "domcontentloaded" });
  await page.waitForSelector('[data-testid="pf-root"]', { timeout: 20000 });
  await page.waitForSelector('[data-testid="pf-open-row"]');
  assert(await noHScroll(page), `${name}: h-scroll`);
  assert(await page.locator('[data-testid="mk-bnav-portfolio"]').isVisible(), `${name}: bottom nav`);
  const bn = await page.$eval(".mk-bnav", (e) => {
    const r = e.getBoundingClientRect();
    return { bottom: r.bottom, vh: window.innerHeight, w: r.width, sw: e.scrollWidth, cw: e.clientWidth };
  });
  assert(bn.bottom <= bn.vh + 1 && bn.sw <= bn.cw + 1, `${name}: bnav ${JSON.stringify(bn)}`);
  const sizes = await page.evaluate(() => {
    const btns = [...document.querySelectorAll(".mk-bnav button, [data-testid='pf-close']")].map((b) => {
      const r = b.getBoundingClientRect();
      return { w: r.width, h: r.height, label: b.innerText.trim() };
    });
    return { min: Math.min(...btns.map((b) => Math.min(b.w, b.h))), btns };
  });
  assert(sizes.min >= 36, `${name}: touch ${JSON.stringify(sizes)}`);
  assert(await page.locator('[data-testid="pf-donut"]').isVisible(), `${name}: donut`);
  assert(await page.locator('[data-testid="pf-equity"]').isVisible(), `${name}: equity`);
  assert((await page.locator('[data-testid="pf-open-row"]').count()) === 1, `${name}: position`);
  await page.waitForTimeout(800);
  if (shot) await page.screenshot({ path: `${OUT}/${shot}` });
  await page.tap('[data-testid="mk-bnav-watch"]');
  await page.waitForSelector('[data-testid="mk-root"]');
  assert((await page.locator('[data-testid="mk-list"]').getAttribute("data-tab")) === "watch", `${name}: watch tab`);
  ok(`${name}: portfolio layout, bottom nav, no h-scroll`, { minTouch: sizes.min, bnav: bn.w });
  await ctx.close();
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await checkCard(browser, "desktop 1440x900", { viewport: { width: 1440, height: 900 } });
  await checkCard(browser, "android portrait 412x915", android({ width: 412, height: 915 }));
  await checkCard(browser, "android landscape 915x412", android({ width: 915, height: 412 }));
  await desktop(browser);
  await mobilePortfolio(browser, "android landscape 915x412 portfolio", { width: 915, height: 412 }, "mobile-landscape-portfolio.png");
  await mobilePortfolio(browser, "android portrait 412x915 portfolio", { width: 412, height: 915 }, "mobile-portrait-portfolio.png");
} finally {
  await browser.close();
}
const realErrors = errors.filter((e) => !e.includes("favicon") && !e.includes("net::ERR_") && !/Failed to load resource/.test(e) && !/WebSocket connection to .* failed: Ping received after close/.test(e));
console.log(JSON.stringify({ passes, errors: realErrors }, null, 2));
if (realErrors.length) process.exit(1);
console.log("ALL PASS");
