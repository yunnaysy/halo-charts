import pkg from "/home/box/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js";
const { chromium } = pkg;
import fs from "node:fs";

const OUT = "/tmp/halo-v2-shots";
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.HALO_BASE || "http://127.0.0.1:3000";

const errors = [];
function attachLogs(page, label) {
  page.on("pageerror", (e) => errors.push(`[${label} pageerror] ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`[${label} console] ${msg.text()}`);
  });
}

async function openChartMenu(page) {
  const open = await page.evaluate(() => !!document.querySelector("[data-testid='chart-menu-panel']"));
  if (!open) {
    await page.evaluate(() => document.querySelector("[data-testid='chart-menu']").click());
    await page.waitForSelector("[data-testid='chart-menu-panel']", { timeout: 4000 });
  }
}

async function waitReady(page) {
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 30000 });
  await page.waitForTimeout(500);
}

async function plotPoints(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('[data-testid="chart-canvas"]');
    if (!canvas) throw new Error("no chart canvas");
    const r = canvas.getBoundingClientRect();
    const left = r.left + 70;
    const right = r.right - 90;
    const top = r.top + 90;
    const bot = r.bottom - 56;
    return {
      a: { x: left + (right - left) * 0.28, y: bot - (bot - top) * 0.22 },
      b: { x: left + (right - left) * 0.72, y: top + (bot - top) * 0.22 },
    };
  });
}

async function pointerDrag(page, from, to, pointerType = "touch") {
  await page.waitForSelector('[data-testid="draw-layer"]', { timeout: 5000 });
  await page.evaluate(
    ({ from, to, pointerType }) => {
      const el = document.querySelector('[data-testid="draw-layer"]');
      if (!el) throw new Error("no draw layer");
      const fire = (type, x, y, buttons) => {
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 1,
            pointerType,
            isPrimary: true,
            clientX: x,
            clientY: y,
            buttons,
            button: 0,
            pressure: buttons ? 0.5 : 0,
          }),
        );
      };
      fire("pointerdown", from.x, from.y, 1);
      const steps = 8;
      for (let i = 1; i <= steps; i++) {
        fire("pointermove", from.x + ((to.x - from.x) * i) / steps, from.y + ((to.y - from.y) * i) / steps, 1);
      }
      fire("pointerup", to.x, to.y, 0);
    },
    { from, to, pointerType },
  );
  await page.waitForTimeout(250);
}

async function counts(page) {
  const wrap = page.locator('[data-testid="chart-wrap"]').first();
  const attr = async (name) => Number(await wrap.getAttribute(name));
  return {
    drawing: await attr("data-drawing-count"),
    trend: await attr("data-trend-count"),
    fib: await attr("data-fib-count"),
    position: await attr("data-position-count"),
    rect: await attr("data-rect-count"),
    measure: await attr("data-measure-count"),
  };
}

async function clickTool(page, id, fullscreen) {
  const testid = fullscreen ? `fs-tool-${id}` : `tool-${id}`;
  if (fullscreen) {
    const collapsed = await page.evaluate(() =>
      document.querySelector("[data-testid='fs-tools']")?.classList.contains("collapsed"),
    );
    if (collapsed) {
      await page.evaluate(() => document.querySelector("[data-testid='fs-tools-toggle']")?.click());
      await page.waitForTimeout(200);
    }
  } else if (["ray", "fibext", "channel", "rect", "arrow", "text", "measure", "brush"].includes(id)) {
    await page.evaluate(() => {
      const plus = document.querySelector('[data-testid="tools-more"], [title="More drawing tools"]');
      // try the + button next to tools
      const btns = [...document.querySelectorAll("button")];
      const more = document.querySelector('[data-testid="tools-more"]') || btns.find((b) => b.textContent?.trim() === "+");
      if (more) more.click();
    });
    await page.waitForTimeout(150);
  }
  await page.evaluate((tid) => {
    const el = document.querySelector(`[data-testid='${tid}']`);
    if (!el) throw new Error("missing tool " + tid);
    el.click();
  }, testid);
  await page.waitForSelector('[data-testid="draw-layer"]', { timeout: 4000 });
}

async function enterFs(page) {
  await page.waitForSelector('[data-testid="fs-fab"]', { timeout: 8000 });
  await page.evaluate(() => document.querySelector("[data-testid='fs-fab']")?.click());
  await page.waitForFunction(() => document.documentElement.classList.contains("phone-fs"), { timeout: 5000 });
  await page.waitForSelector("[data-testid='fs-tools']", { timeout: 5000 });
  await page.waitForTimeout(400);
}

async function evClick(page, sel) {
  await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) throw new Error("missing " + s);
    el.click();
  }, sel);
}

async function shot(page, name) {
  const file = `${OUT}/${name}.png`;
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

async function openPositions(page, mobile) {
  if (mobile) {
    await evClick(page, "[data-testid='side-toggle']");
    await page.waitForTimeout(200);
  }
  await evClick(page, "[data-testid='tab-positions']");
  await page.waitForSelector("[data-testid='positions-panel']", { timeout: 4000 });
}

async function openPaperLong(page) {
  // use last price from paper-entry placeholder if entry empty — fill explicit numbers
  const lastText = await page.locator(".price").first().textContent();
  const last = parseFloat((lastText || "0").replace(/,/g, ""));
  if (!(last > 0)) throw new Error("no last price for paper form: " + lastText);
  const entry = last;
  const sl = last * 0.99;
  const tp = last * 1.02;
  await page.locator("[data-testid='paper-side-long']").click();
  await page.locator("[data-testid='paper-entry']").fill(String(entry));
  await page.locator("[data-testid='paper-sl']").fill(String(sl));
  await page.locator("[data-testid='paper-tp']").fill(String(tp));
  await evClick(page, "[data-testid='paper-open']");
  await page.waitForSelector("[data-testid='paper-open-row']", { timeout: 4000 });
}

async function closePaper(page) {
  await evClick(page, "[data-testid='paper-close']");
  await page.waitForFunction(() => !document.querySelector("[data-testid='paper-open-row']"), { timeout: 4000 });
  const hist = await page.locator("[data-testid='paper-history']").textContent();
  if (!hist || hist.includes("Closed paper trades will show up here")) {
    throw new Error("history empty after close");
  }
}

const results = [];

async function runDesktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  attachLogs(page, "desktop");
  await page.addInitScript(() => {
    if (sessionStorage.getItem("halo-inited")) return;
    sessionStorage.setItem("halo-inited", "1");
    localStorage.removeItem("tv.drawings");
    localStorage.removeItem("tv.paper");
    localStorage.removeItem("tv.layouts");
  });
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);

  const pts = await plotPoints(page);
  // Long: entry higher (b-ish but mid-right high) -> stop lower (a)
  const entry = { x: pts.a.x + 40, y: pts.b.y + 40 };
  const stop = { x: pts.b.x - 20, y: pts.a.y - 20 };
  await clickTool(page, "long", false);
  await pointerDrag(page, entry, stop, "mouse");
  let c = await counts(page);
  if (c.position < 1) throw new Error(`desktop long position failed: ${JSON.stringify(c)}`);
  results.push({ name: "desktop long drawing", ...c });
  await shot(page, "desktop-long-position");
  await page.waitForFunction(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("tv.drawings") || "{}");
      const d = raw.BTCUSDT || raw.btcusdt;
      return d && Array.isArray(d.positions) && d.positions.length > 0;
    } catch { return false; }
  }, { timeout: 5000 });

  // persist drawings
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitReady(page);
  c = await counts(page);
  if (c.position < 1) throw new Error(`position persist failed: ${JSON.stringify(c)}`);
  results.push({ name: "desktop position persist", ...c });
  await shot(page, "desktop-long-position-persist");

  // Positions panel: open long + close + history
  await openPositions(page, false);
  await openPaperLong(page);
  await shot(page, "desktop-positions-panel");
  await closePaper(page);
  // persist paper
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitReady(page);
  await openPositions(page, false);
  const hist = await page.locator("[data-testid='paper-history']").textContent();
  if (!hist || hist.includes("Closed paper trades will show up here")) throw new Error("paper history did not persist");
  results.push({ name: "desktop paper open/close/persist" });

  // chart type heikin
  await openChartMenu(page);
  await evClick(page, "[data-testid='chart-type']");
  await page.waitForSelector("[data-testid='chart-type-menu']", { timeout: 4000 });
  const heikin = await page.evaluate(() => {
    const b = [...document.querySelectorAll("[data-testid='chart-type-menu'] button")].find((el) => (el.textContent || "").trim() === "Heikin Ashi");
    if (b) {
      b.click();
      return true;
    }
    return false;
  });
  if (!heikin) throw new Error("Heikin Ashi menu item missing");
  await page.waitForTimeout(400);
  results.push({ name: "desktop heikin ashi" });

  // layout 2
  await openChartMenu(page);
  await evClick(page, "[data-testid='layout-toggle']");
  await page.waitForSelector("[data-testid='chart-grid']", { timeout: 4000 });
  const cells = await page.locator(".chart-cell").count();
  if (cells < 2) throw new Error("multi-chart grid missing cells: " + cells);
  results.push({ name: "desktop multi-chart 2", cells });
  await openChartMenu(page);
  await evClick(page, "[data-testid='layout-toggle']"); // 4
  await page.waitForTimeout(300);
  await openChartMenu(page);
  await evClick(page, "[data-testid='layout-toggle']"); // back to 1
  await page.waitForTimeout(300);

  // save layout
  await openChartMenu(page);
  await evClick(page, "[data-testid='layouts-menu']");
  await evClick(page, "[data-testid='save-layout']");
  await openChartMenu(page);
  await evClick(page, "[data-testid='layouts-menu']");
  const saved = await page.locator("[data-testid='load-layout']").count();
  if (saved < 1) throw new Error("layout was not saved");
  results.push({ name: "desktop save layout", saved });

  // indicators catalog
  await page.evaluate(() => {
    const b = [...document.querySelectorAll("button")].find((el) => (el.textContent || "").includes("Indicators"));
    if (!b) throw new Error("Indicators button missing");
    b.click();
  });
  await page.waitForSelector("[data-testid='ind-search']", { timeout: 4000 });
  await page.locator("[data-testid='ind-search']").fill("super");
  const cat = await page.locator("[data-testid='ind-catalog']").textContent();
  if (!/SuperTrend/i.test(cat || "")) throw new Error("indicator search missed SuperTrend: " + cat);
  results.push({ name: "desktop indicator search" });

  await ctx.close();
}

async function runMobile(browser, { width, height, label, fullscreen }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    hasTouch: true,
    isMobile: false,
    deviceScaleFactor: 1,
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Mobile Safari/537.36",
  });
  const page = await ctx.newPage();
  attachLogs(page, label);
  await page.addInitScript(() => {
    if (sessionStorage.getItem("halo-inited")) return;
    sessionStorage.setItem("halo-inited", "1");
    localStorage.removeItem("tv.drawings");
    localStorage.removeItem("tv.paper");
    localStorage.removeItem("tv.layouts");
  });
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  if (fullscreen) await enterFs(page);

  const pts = await plotPoints(page);
  const entry = { x: pts.a.x + 30, y: pts.b.y + 30 };
  const stop = { x: pts.b.x - 20, y: pts.a.y - 10 };
  await clickTool(page, "long", fullscreen);
  await pointerDrag(page, entry, stop, "touch");
  let c = await counts(page);
  if (c.position < 1) throw new Error(`${label} long position failed: ${JSON.stringify(c)}`);
  await shot(page, `${label}-long`);
  results.push({ name: `${label} long drawing`, ...c });

  if (fullscreen) {
    // exit fs to use sidebar / or use sheet
    await page.evaluate(() => document.querySelector("[data-testid='fs-fab']")?.click());
    await page.waitForTimeout(300);
  }
  await openPositions(page, true);
  await openPaperLong(page);
  await shot(page, `${label}-positions`);
  await closePaper(page);
  results.push({ name: `${label} paper panel` });

  await ctx.close();
}

const browser = await chromium.launch({ channel: "chrome", headless: true });
try {
  await runDesktop(browser);
  await runMobile(browser, { width: 390, height: 844, label: "mobile-portrait-normal", fullscreen: false });
  await runMobile(browser, { width: 390, height: 844, label: "mobile-portrait-fs", fullscreen: true });
  await runMobile(browser, { width: 844, height: 390, label: "mobile-landscape-fs", fullscreen: true });
} finally {
  await browser.close();
}

const realErrors = errors.filter(
  (e) => !e.includes("favicon") && !e.includes("net::ERR_") && !/Failed to load resource/.test(e),
);
console.log(JSON.stringify({ results, errors: realErrors, allErrors: errors }, null, 2));
if (!results.length) {
  console.error("no results");
  process.exit(1);
}
if (realErrors.length) {
  console.error("console errors", realErrors);
  process.exit(1);
}
console.log("ALL PASS");
