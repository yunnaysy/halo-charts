// v3 foundation checks: unified indicators, history sync, replay isolation, paper fees, drawing hardening.
import pkg from "/home/box/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js";
const { chromium } = pkg;
import fs from "node:fs";

const OUT = process.env.HALO_OUT || "/tmp/halo-v3-shots";
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.HALO_BASE || "http://127.0.0.1:3000";
const errors = [];
const results = [];
const ok = (name, extra = {}) => {
  results.push({ name, ...extra });
  console.log("PASS", name, JSON.stringify(extra));
};
const attachLogs = (page, label) => {
  page.on("pageerror", (e) => errors.push(`[${label} pageerror] ${e.message}`));
  page.on("console", (m) => { if (m.type() === "error") errors.push(`[${label} console] ${m.text()}`); if (m.type() === "warning") console.log("WARN", m.text()); });
};
const waitReady = async (page) => {
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 30000 });
  await page.waitForTimeout(600);
};
const evClick = (page, sel) =>
  page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error("missing " + s);
    el.click();
  }, sel);
const wrapAttr = (page, name) => page.locator('[data-testid="chart-wrap"]').first().getAttribute(name);
const ls = (page, key) => page.evaluate((k) => JSON.parse(localStorage.getItem(k) || "null"), key);

async function openChartMenu(page) {
  const open = await page.evaluate(() => !!document.querySelector("[data-testid='chart-menu-panel']"));
  if (!open) {
    await page.evaluate(() => document.querySelector("[data-testid='chart-menu']").click());
    await page.waitForSelector("[data-testid='chart-menu-panel']", { timeout: 4000 });
  }
}

async function plotBox(page) {
  return page.evaluate(() => {
    const r = document.querySelector('[data-testid="chart-canvas"]').getBoundingClientRect();
    return { left: r.left + 70, right: r.right - 90, top: r.top + 90, bottom: r.bottom - 60 };
  });
}
async function pointerDrag(page, sel, from, to, pointerType = "mouse", steps = 10) {
  await page.evaluate(
    ({ sel, from, to, pointerType, steps }) => {
      const el = document.querySelector(sel);
      if (!el) throw new Error("no " + sel);
      const fire = (type, x, y, buttons) =>
        el.dispatchEvent(
          new PointerEvent(type, { bubbles: true, cancelable: true, composed: true, pointerId: 7, pointerType, isPrimary: true, clientX: x, clientY: y, buttons, button: 0, pressure: buttons ? 0.5 : 0 }),
        );
      fire("pointerdown", from.x, from.y, 1);
      for (let i = 1; i <= steps; i++) fire("pointermove", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, 1);
      fire("pointerup", to.x, to.y, 0);
    },
    { sel, from, to, pointerType, steps },
  );
  await page.waitForTimeout(250);
}
async function clickTool(page, id) {
  if (["fibext", "channel", "rect", "arrow", "text", "measure", "brush", "ray"].includes(id)) await evClick(page, "[data-testid='tool-more']");
  await evClick(page, `[data-testid='tool-${id}']`);
  await page.waitForSelector('[data-testid="draw-layer"]', { timeout: 4000 });
}
async function openIndMenu(page) {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((el) => (el.textContent || "").includes("Indicators"));
    b.click();
  });
  await page.waitForSelector("[data-testid='ind-panel']", { timeout: 4000 });
}
const closeMenus = (page) => page.evaluate(() => document.querySelector(".menu-scrim")?.click());

async function desktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  attachLogs(page, "desktop");
  // Legacy storage from v2: toggles + a duplicate SMA 20 in the catalog list.
  await page.addInitScript(() => {
    if (sessionStorage.getItem("v3-init")) return;
    sessionStorage.setItem("v3-init", "1");
    for (const k of ["tv.ind2", "tv.drawings", "tv.paper", "tv.layouts"]) localStorage.removeItem(k);
    localStorage.setItem("tv.indicators", JSON.stringify({ volume: true, ma: true, ema: false, rsi: true, macd: false, maPeriod: 20, emaPeriod: 50 }));
    localStorage.setItem("tv.extras", JSON.stringify([{ id: "x1", type: "sma", visible: true, params: { period: 20 }, color: "#2563EB" }, { id: "x2", type: "bb", visible: true, params: { period: 20, mult: 2 }, color: "#2563EB" }]));
  });
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);

  // ---- 1. unified indicator registry + migration ----
  const ind2 = await ls(page, "tv.ind2");
  const types = ind2.map((i) => i.type).sort();
  if (types.filter((t) => t === "sma").length !== 1) throw new Error("migration kept duplicate SMA: " + types);
  if (!types.includes("rsi") || !types.includes("volume") || !types.includes("bb")) throw new Error("migration lost items: " + types);
  ok("migration dedupes legacy + catalog", { types });
  const navH = await page.evaluate(() => Math.round(document.querySelector("header.nav").getBoundingClientRect().height));
  if (navH > 70) throw new Error("toolbar too tall: " + navH);
  const navFit = await page.evaluate(() => {
    const n = document.querySelector("header.nav");
    const off = [...n.querySelectorAll("button")].filter((b) => b.getBoundingClientRect().right > window.innerWidth + 1).map((b) => b.getAttribute("aria-label") || b.title);
    return { sw: n.scrollWidth, cw: n.clientWidth, off };
  });
  if (navFit.off.length) throw new Error("toolbar buttons off-screen: " + JSON.stringify(navFit));
  ok("toolbar height + fits 1440px", { navH, ...navFit });
  const panes0 = Number(await wrapAttr(page, "data-panes"));
  await openIndMenu(page);
  await evClick(page, "[data-testid='ind-add-ema']");
  await page.waitForTimeout(300);
  await evClick(page, "[data-testid='ind-add-ema']"); // duplicate → refused
  await page.waitForTimeout(300);
  let list = await ls(page, "tv.ind2");
  if (list.filter((i) => i.type === "ema").length !== 1) throw new Error("duplicate EMA added");
  const toast = await page.evaluate(() => document.body.innerText.includes("Already on chart"));
  if (!toast) throw new Error("no duplicate toast");
  await evClick(page, "[data-testid='ind-add-macd']");
  await page.waitForTimeout(500);
  const panes1 = Number(await wrapAttr(page, "data-panes"));
  if (panes1 !== panes0 + 1) throw new Error(`MACD pane not added ${panes0} -> ${panes1}`);
  const macdLegend = await page.locator("[data-testid='pane-legend-macd']").count();
  if (!macdLegend) throw new Error("MACD pane legend missing");
  // param change on EMA (commit on blur)
  const emaInput = page.locator("[data-testid='ind-row-ema'] input.period").first();
  await emaInput.fill("21");
  await emaInput.press("Enter");
  await page.waitForTimeout(300);
  list = await ls(page, "tv.ind2");
  if (list.find((i) => i.type === "ema").params.period !== 21) throw new Error("EMA param not applied");
  await page.screenshot({ path: `${OUT}/ind-menu.png` });
  await evClick(page, "[data-testid='ind-remove-macd']");
  await page.waitForTimeout(500);
  const panes2 = Number(await wrapAttr(page, "data-panes"));
  if (panes2 !== panes0) throw new Error(`MACD pane not cleaned up ${panes2} vs ${panes0}`);
  if (await page.locator("[data-testid='pane-legend-macd']").count()) throw new Error("MACD legend left behind");
  await closeMenus(page);
  ok("indicator add / dedupe / params / cleanup", { panes0, panes1, panes2 });

  // ---- 2. historical overlay sync: pan left until older bars load ----
  await openChartMenu(page);
  await evClick(page, "[data-testid='toggle-sr']");
  await openChartMenu(page);
  await evClick(page, "[data-testid='toggle-patterns']");
  const v0 = Number(await wrapAttr(page, "data-version"));
  const box = await plotBox(page);
  for (let i = 0; i < 16; i++) {
    if (Number(await wrapAttr(page, "data-version")) > v0) break;
    await page.mouse.move(box.left + 40, (box.top + box.bottom) / 2);
    await page.mouse.down();
    await page.mouse.move(box.right - 10, (box.top + box.bottom) / 2, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(250);
  }
  await page.screenshot({ path: `${OUT}/after-pan.png` });
  console.log("DBG", await page.evaluate(({ x, y }) => { const e = document.elementFromPoint(x, y); return [e.tagName, e.className, document.activeElement?.tagName, document.querySelectorAll(".menu-scrim").length]; }, { x: box.left + 40, y: (box.top + box.bottom) / 2 }));
  await page.waitForFunction((v) => Number(document.querySelector('[data-testid="chart-wrap"]').dataset.version) > v, v0, { timeout: 15000 });
  const v1 = Number(await wrapAttr(page, "data-version"));
  ok("older history loaded → single re-render pipeline ran", { v0, v1 });
  await openChartMenu(page);
  await evClick(page, "[data-testid='toggle-sr']");
  await openChartMenu(page);
  await evClick(page, "[data-testid='toggle-patterns']");

  // ---- 3. replay isolation ----
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1m`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  await openChartMenu(page);
  await evClick(page, "[data-testid='toggle-replay']");
  await page.waitForSelector("[data-testid='replay-bar']");
  if ((await wrapAttr(page, "data-replay")) !== "true") throw new Error("replay flag not set");
  const legendC = () => page.evaluate(() => document.querySelector(".legend-ohlc")?.textContent || "");
  const pos0 = await page.locator("[data-testid='replay-pos']").textContent();
  const c0 = await legendC();
  await page.waitForTimeout(5000); // live 1m ticks arrive several times per second
  const c1 = await legendC();
  if (c0 !== c1) throw new Error(`replay chart moved with live feed: ${c0} vs ${c1}`);
  await evClick(page, "[data-testid='replay-step']");
  await page.waitForTimeout(300);
  const pos1 = await page.locator("[data-testid='replay-pos']").textContent();
  if (pos0 === pos1) throw new Error("replay step did nothing");
  await page.screenshot({ path: `${OUT}/replay.png` });
  await evClick(page, "[data-testid='replay-exit']");
  await page.waitForTimeout(500);
  if ((await wrapAttr(page, "data-replay")) !== "false") throw new Error("replay did not exit");
  ok("replay frozen against live feed", { pos0, pos1, frozen: c0 });

  // ---- 5. drawing hardening ----
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  const b2 = await plotBox(page);
  // Stay inside the main price pane (volume / RSI panes sit below it).
  const A = { x: b2.left + (b2.right - b2.left) * 0.3, y: b2.top + 200 };
  const B = { x: b2.left + (b2.right - b2.left) * 0.65, y: b2.top + 30 };
  await clickTool(page, "fib");
  await pointerDrag(page, '[data-testid="draw-layer"]', A, B);
  const fc = Number(await wrapAttr(page, "data-fib-count"));
  if (fc !== 1) { await page.screenshot({ path: `${OUT}/fib-fail.png` }); throw new Error("fib not drawn " + fc + " " + (await wrapAttr(page, "data-drawing-count"))); }
  // select by clicking the 0% / 100% level line
  await page.mouse.click((A.x + B.x) / 2, B.y);
  await page.waitForSelector("[data-testid='fib-editor']", { timeout: 4000 });
  await page.locator("[data-testid='fib-levels-input']").fill("0, 0.5, 0.618, 1, 1.618");
  await evClick(page, "[data-testid='fib-levels-apply']");
  await page.waitForTimeout(300);
  let dr = await ls(page, "tv.drawings");
  const lv = dr.BTCUSDT.fibs[0].levels;
  if (JSON.stringify(lv) !== JSON.stringify([0, 0.5, 0.618, 1, 1.618])) throw new Error("fib levels not saved: " + JSON.stringify(lv));
  await page.screenshot({ path: `${OUT}/fib-levels.png` });
  // drag a handle with many moves → exactly one undo step
  const before = JSON.stringify(dr.BTCUSDT.fibs[0]);
  const h = await page.locator("[data-testid='draw-handle-p2']").boundingBox();
  await pointerDrag(page, "[data-testid='draw-handle-p2']", { x: h.x + h.width / 2, y: h.y + h.height / 2 }, { x: h.x + h.width / 2 + 60, y: h.y + h.height / 2 + 50 }, "touch", 20);
  dr = await ls(page, "tv.drawings");
  const moved = JSON.stringify(dr.BTCUSDT.fibs[0]);
  if (moved === before) throw new Error("handle drag did not move the fib");
  await evClick(page, "[data-testid='tool-undo']");
  await page.waitForTimeout(300);
  dr = await ls(page, "tv.drawings");
  if (JSON.stringify(dr.BTCUSDT.fibs[0]) !== before) throw new Error("one undo did not restore pre-drag state");
  ok("handle drag = one undo step", {});
  // persistence of custom levels across reload
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitReady(page);
  dr = await ls(page, "tv.drawings");
  if (!dr.BTCUSDT.fibs[0].levels) throw new Error("levels lost after reload");
  // per-symbol undo: switching symbol must not apply BTC history
  await page.goto(`${BASE}/?symbol=ETHUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  const undoDisabled = await page.evaluate(() => document.querySelector("[data-testid='tool-undo']").disabled);
  if (!undoDisabled) throw new Error("undo enabled on a symbol with no history");
  ok("fib levels editable + persisted; per-symbol undo", { levels: lv });

  // ---- 4. paper trading accuracy ----
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  await evClick(page, "[data-testid='tab-positions']");
  await page.waitForSelector("[data-testid='paper-fee']");
  const fee = await page.locator("[data-testid='paper-fee']").inputValue();
  if (fee !== "0.1") throw new Error("default fee is not 0.1: " + fee);
  await evClick(page, "[data-testid='paper-rules-toggle']");
  const rules = await page.locator("[data-testid='paper-rules']").textContent();
  if (!/stop is assumed to fill first/i.test(rules) || !/tick/i.test(rules)) throw new Error("fill rules missing: " + rules);
  const last = await page.evaluate(() => parseFloat((document.querySelector("[data-testid='paper-entry']").placeholder || "").replace(/[^0-9.]/g, "")));
  await page.locator("[data-testid='paper-sl']").fill(String(Math.round(last * 0.98)));
  await page.waitForTimeout(200);
  const preview = await page.locator("[data-testid='paper-preview']").textContent();
  if (!/entry fee/.test(preview) || !/tick 0\.01/.test(preview)) throw new Error("preview missing fee/tick: " + preview);
  await evClick(page, "[data-testid='paper-open']");
  await page.waitForTimeout(400);
  const paper = await ls(page, "tv.paper");
  const p = paper.open[0];
  const stepOk = Math.abs(p.qty / 0.00001 - Math.round(p.qty / 0.00001)) < 1e-6;
  if (!stepOk) throw new Error("qty not floored to lot step: " + p.qty);
  if (p.feePct !== 0.1) throw new Error("fee not locked on position");
  await page.screenshot({ path: `${OUT}/paper.png` });
  await evClick(page, "[data-testid='paper-close']");
  await page.waitForTimeout(400);
  const paper2 = await ls(page, "tv.paper");
  const t = paper2.history[0];
  if (!(t.fees > 0) || Math.abs(t.gross - t.fees - t.pnl) > 1e-9) throw new Error("trade fees not applied: " + JSON.stringify(t));
  ok("paper fees + lot step + rules", { qty: p.qty, fees: t.fees, gross: t.gross, net: t.pnl });
  await ctx.close();
}

async function mobile(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 844, height: 390 },
    hasTouch: true,
    deviceScaleFactor: 1,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
  });
  const page = await ctx.newPage();
  attachLogs(page, "mobile");
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  await page.waitForSelector('[data-testid="fs-fab"]', { timeout: 8000 });
  await evClick(page, "[data-testid='fs-fab']");
  await page.waitForFunction(() => document.documentElement.classList.contains("phone-fs"), { timeout: 5000 });
  await page.waitForTimeout(400);
  await evClick(page, "[data-testid='fs-indicators']");
  await page.waitForSelector(".fs-sheet [data-testid='ind-panel']", { timeout: 4000 });
  ok("fullscreen sheet uses the same indicator panel");
  await ctx.close();
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await desktop(browser);
  await mobile(browser);
} finally {
  await browser.close();
}
const realErrors = errors.filter((e) => !e.includes("favicon") && !e.includes("net::ERR_") && !/Failed to load resource/.test(e));
console.log(JSON.stringify({ results: results.length, errors: realErrors }, null, 2));
if (realErrors.length) process.exit(1);
console.log("ALL PASS");
