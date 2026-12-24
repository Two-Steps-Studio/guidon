#!/usr/bin/env node
/**
 * Captures the landing page's feature screenshots (public/landing/*.webp)
 * from a running Guidon instance, in light and dark mode.
 *
 *   1. node scripts/landing/seed-demo.mjs      (prints DEMO_PROJECT_ID / DEMO_TASK_ID)
 *   2. npm run build && npm run start
 *   3. BASE_URL=http://localhost:5803 DEMO_USER_EMAIL=... DEMO_USER_PASSWORD=... \
 *      DEMO_PROJECT_ID=... DEMO_TASK_ID=... node scripts/landing/capture.mjs
 *
 * window-*.webp are the views at the top of the page: the whole app window,
 * background and sidebar included, as a signed-in person sees it.
 *
 * gameReports needs tasks sent by the in-game report plugin (screenshot
 * and log attached) at the top of the first columns, and whiteboard a board someone has written on; the seed has
 * neither. Take those from a project that does, with its own ids and
 * LANDING_SHOTS=gameReports,whiteboard,window-gameReports,window-whiteboard
 * (window-gameReports opens DEMO_TASK_ID, so pass a reported task).
 * LANDING_SHOTS limits a run to the named shots.
 *
 * Re-run whenever a captured page's look changes noticeably - these are
 * real screenshots and don't follow UI changes on their own.
 *
 * Needs Playwright (not a project dependency - `npx playwright` or a global
 * install; set PLAYWRIGHT_MODULE / CHROMIUM_PATH if it isn't found) and uses
 * sharp (installed with Next) to write WebP.
 */

import { mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = process.env.LANDING_CAPTURE_OUTPUT ?? path.join(HERE, "..", "..", "public", "landing");

const env = process.env;
for (const key of ["DEMO_USER_EMAIL", "DEMO_USER_PASSWORD", "DEMO_PROJECT_ID", "DEMO_TASK_ID"]) {
  if (!env[key]) {
    console.error(`Missing ${key} - see the comment at the top of this file.`);
    process.exit(1);
  }
}
const BASE = env.BASE_URL ?? "http://localhost:5803";
const P = `${BASE}/projects/${env.DEMO_PROJECT_ID}`;

const { chromium } = await import(env.PLAYWRIGHT_MODULE ?? "playwright");
const sharp = (await import("sharp")).default;

/** `crop`: a detail of the target instead of its top, in CSS pixels from its corner. */
/** Feature key (matches FEATURE_SECTIONS in src/app/page.tsx) -> what to capture. */
const ALL_SHOTS = [
  { key: "board", url: `${P}/work`, target: "main" },
  { key: "gameReports", url: `${P}/work`, target: "main", crop: { x: 24, y: 188, width: 640 }, optional: true },
  { key: "whiteboard", url: `${P}/whiteboard`, target: "main", crop: { x: 170, y: 125, width: 520 }, optional: true },
  { key: "aiTaskApi", url: `${BASE}/plugins`, target: "main" },
  { key: "decisions", url: `${P}/decisions`, target: "main" },
  { key: "knowledgeBase", url: `${P}/knowledge`, target: "main" },
  { key: "memoryContext", url: `${P}/memory`, target: "main" },
  { key: "window-board", url: `${P}/work`, window: true },
  { key: "window-whiteboard", url: `${P}/whiteboard`, window: true, zoomIn: 1, optional: true },
  { key: "window-gameReports", url: `${P}/work?openTask=${env.DEMO_TASK_ID}`, window: true, optional: true },
  { key: "window-dashboard", url: `${BASE}/dashboard`, window: true },
  { key: "window-decisions", url: `${P}/decisions`, window: true },
  { key: "window-roadmap", url: `${P}/roadmap`, window: true },
];
const only = env.LANDING_SHOTS?.split(",");
const SHOTS = ALL_SHOTS.filter((shot) => (only ? only.includes(shot.key) : !shot.optional));
// Gido and the old chat button float over the content: noise in a still image.
const HIDE_FLOATING = ".fixed.bottom-6.right-6, .fixed.z-40.items-start { display: none !important; }";

await mkdir(OUT, { recursive: true });
const browser = await chromium.launch(env.CHROMIUM_PATH ? { executablePath: env.CHROMIUM_PATH } : {});

for (const theme of ["light", "dark"]) {
  const context = await browser.newContext({
    viewport: { width: 1280, height: 820 },
    deviceScaleFactor: 3, // crops stay sharp at 1600 px
    // Only the disposable loopback TLS fixture may use its generated certificate.
    ignoreHTTPSErrors: env.LANDING_CAPTURE_TEST_TLS === "1" && new URL(BASE).hostname === "127.0.0.1",
    colorScheme: theme,
  });
  const page = await context.newPage();
  await page.goto(`${BASE}/auth/login`, { waitUntil: "networkidle" });
  await page.fill("#email", env.DEMO_USER_EMAIL);
  await page.fill("#password", env.DEMO_USER_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard");
  await context.addCookies([{ name: "theme", value: theme, url: BASE }]);

  for (const shot of SHOTS) {
    await page.setViewportSize(shot.window ? { width: 1440, height: 900 } : { width: 1280, height: 820 });
    await page.goto(shot.url, { waitUntil: "networkidle" });
    await page.addStyleTag({ content: HIDE_FLOATING });
    for (let i = 0; i < (shot.zoomIn ?? 0); i++) await page.locator(".react-flow__controls-zoomin").click();
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
    await page.waitForTimeout(600); // fonts, images, entry transitions
    let clip;
    if (!shot.window) {
      // The page content only - the innermost <main> is the sidebar inset.
      const target = page.locator(shot.target).last();
      const box = await target.boundingBox();
      // Top of the page only, at a fixed aspect ratio - consistent tiles on the landing page.
      const { x, y, width } = shot.crop ?? { x: 0, y: 0, width: box.width };
      clip = { x: box.x + x, y: box.y + y, width, height: shot.crop ? width * 0.625 : Math.min(box.height, width * 0.625) };
    }
    const png = await page.screenshot({ clip });
    const file = path.join(OUT, `${shot.key}-${theme}.webp`);
    await sharp(png).resize({ width: shot.window ? 2400 : 1600, withoutEnlargement: true }).webp({ quality: 82 }).toFile(file);
    console.log(`  ${path.relative(process.cwd(), file)}`);
  }
  await context.close();
}

await browser.close();
