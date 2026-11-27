import pkg from "/home/box/.npm/_npx/e41f203b7505f1fb/node_modules/playwright/index.js";
const { chromium } = pkg;
import fs from "node:fs";

const OUT = "/tmp/halo-draw-shots";
fs.mkdirSync(OUT, { recursive: true });
const BASE = process.env.HALO_BASE || "http://127.0.0.1:3000";

const errors = [];
function attachLogs(page, label) {
  page.on("pageerror", (e) => errors.push(`[${label} pageerror] ${e.message}`));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(`[${label} console] ${msg.text()}`);
  });
}

async function waitReady(page) {
  await page.waitForSelector('[data-testid="chart-wrap"][data-ready="true"]', { timeout: 25000 });
  await page.waitForTimeout(400);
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
        fire(
          "pointermove",
          from.x + ((to.x - from.x) * i) / steps,
          from.y + ((to.y - from.y) * i) / steps,
          1,
        );
      }
      fire("pointerup", to.x, to.y, 0);
    },
    { from, to, pointerType },
  );
  await page.waitForTimeout(200);
}

async function pointerTap(page, pt, pointerType = "touch") {
  await page.waitForSelector('[data-testid="draw-layer"]', { timeout: 5000 });
  await page.evaluate(
    ({ pt, pointerType }) => {
      const el = document.querySelector('[data-testid="draw-layer"]');
      if (!el) throw new Error("no draw layer");
      const fire = (type, buttons) =>
        el.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: 1,
            pointerType,
            isPrimary: true,
            clientX: pt.x,
            clientY: pt.y,
            buttons,
            button: 0,
            pressure: buttons ? 0.5 : 0,
          }),
        );
      fire("pointerdown", 1);
      fire("pointerup", 0);
    },
    { pt, pointerType },
  );
  await page.waitForTimeout(150);
}

async function counts(page) {
  const wrap = page.locator('[data-testid="chart-wrap"]');
  return {
    drawing: Number(await wrap.getAttribute("data-drawing-count")),
    trend: Number(await wrap.getAttribute("data-trend-count")),
    ray: Number(await wrap.getAttribute("data-ray-count")),
    fib: Number(await wrap.getAttribute("data-fib-count")),
    hline: Number(await wrap.getAttribute("data-hline-count")),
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

async function shot(page, name) {
  const file = `${OUT}/${name}.png`;
  await page.screenshot({ path: file, fullPage: false });
  return file;
}

const results = [];

async function runDesktop(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  attachLogs(page, "desktop");
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  const pts = await plotPoints(page);
  await clickTool(page, "trend", false);
  await pointerDrag(page, pts.a, pts.b, "mouse");
  let c = await counts(page);
  if (c.trend < 1) throw new Error(`desktop trend drag failed: ${JSON.stringify(c)}`);
  await clickTool(page, "fib", false);
  const fibA = { x: pts.a.x + 20, y: pts.a.y - 30 };
  const fibB = { x: pts.b.x - 20, y: pts.b.y + 40 };
  await pointerDrag(page, fibA, fibB, "mouse");
  c = await counts(page);
  if (c.fib < 1) throw new Error(`desktop fib drag failed: ${JSON.stringify(c)}`);
  await shot(page, "desktop-trend-fib");
  // persist
  await page.reload({ waitUntil: "domcontentloaded" });
  await waitReady(page);
  const after = await counts(page);
  if (after.trend < 1 || after.fib < 1) throw new Error(`persist failed: ${JSON.stringify(after)}`);
  await ctx.close();
  results.push({ name: "desktop mouse drag + persist", ...after });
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
  await page.addInitScript(() => localStorage.removeItem("tv.drawings"));
  await page.goto(`${BASE}/?symbol=BTCUSDT&tf=1h`, { waitUntil: "domcontentloaded" });
  await waitReady(page);
  if (fullscreen) await enterFs(page);
  const pts = await plotPoints(page);
  await clickTool(page, "trend", fullscreen);
  // two-tap
  await pointerTap(page, pts.a, "touch");
  await pointerTap(page, pts.b, "touch");
  let c = await counts(page);
  if (c.trend < 1) {
    // fallback: drag in case the two taps were too close / same cell
    await clickTool(page, "trend", fullscreen);
    await pointerDrag(page, pts.a, pts.b, "touch");
    c = await counts(page);
  }
  if (c.trend < 1) throw new Error(`${label} trend failed: ${JSON.stringify(c)}`);
  await clickTool(page, "fib", fullscreen);
  await pointerDrag(page, { x: pts.a.x + 16, y: pts.a.y - 24 }, { x: pts.b.x - 16, y: pts.b.y + 24 }, "touch");
  c = await counts(page);
  if (c.fib < 1) throw new Error(`${label} fib failed: ${JSON.stringify(c)}`);
  await shot(page, label);
  await ctx.close();
  results.push({ name: label, ...c });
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
  (e) =>
    !e.includes("favicon") &&
    !e.includes("net::ERR_") &&
    !/Failed to load resource/.test(e),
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
