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
 * gameReports needs tasks sent by the in-game report plugin (screenshot
 * and log attached) at the top of the first columns, and whiteboard a board someone has written on; the seed has
 * neither. Take those from a project that does, with its own ids and
 * LANDING_SHOTS=gameReports,whiteboard. LANDING_SHOTS limits a run to the
 * named shots ("hero" is the dashboard).
 *
 * Also captures the dashboard for the hero's laptop mockup
 * (hero-dashboard-*.webp); the greeting uses the demo account's own name.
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
  { key: "taskBoard", url: `${P}/work?openTask=${env.DEMO_TASK_ID}`, target: '[role="dialog"]', preview: true },
  { key: "board", url: `${P}/work`, target: "main" },
  { key: "gameReports", url: `${P}/work`, target: "main", crop: { x: 24, y: 188, width: 640 }, optional: true },
  { key: "whiteboard", url: `${P}/whiteboard`, target: "main", crop: { x: 170, y: 125, width: 520 }, optional: true },
  { key: "aiTaskApi", url: `${BASE}/plugins`, target: "main" },
  { key: "decisions", url: `${P}/decisions`, target: "main" },
  { key: "knowledgeBase", url: `${P}/knowledge`, target: "main" },
  { key: "memoryContext", url: `${P}/memory`, target: "main" },
  { key: "roadmap", url: `${P}/roadmap`, target: "main" },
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
  await context.addInitScript(() => localStorage.setItem("guidon-background-style", "solid"));
  const page = await context.newPage();
  await page.goto(`${BASE}/auth/login`, { waitUntil: "networkidle" });
  await page.fill("#email", env.DEMO_USER_EMAIL);
  await page.fill("#password", env.DEMO_USER_PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL("**/dashboard");
  await context.addCookies([{ name: "theme", value: theme, url: BASE }]);

  for (const shot of SHOTS) {
    await page.goto(shot.url, { waitUntil: "networkidle" });
    // The page content only - the innermost <main> is the sidebar inset
    // (the app shell has an outer <main> around the sidebar too, which
    // would put the demo account's name/email in the picture).
    const target = page.locator(shot.target).last();
    await target.waitFor();
    await page.addStyleTag({ content: HIDE_FLOATING });
    if (shot.preview && await page.getByRole("button", { name: "Preview", exact: true }).isVisible()) await page.getByRole("button", { name: "Preview", exact: true }).click();
    await page.evaluate(() => (document.activeElement instanceof HTMLElement ? document.activeElement.blur() : null));
    await page.waitForTimeout(600); // fonts, images, entry transitions
    const box = await target.boundingBox();
    // Top of the page only, at a fixed aspect ratio - consistent tiles on the landing page.
    const clip = { x: box.x, y: box.y, width: box.width, height: Math.min(box.height, box.width * 0.625) };
    if (shot.crop) {
      Object.assign(clip, { x: box.x + shot.crop.x, y: box.y + shot.crop.y, width: shot.crop.width, height: shot.crop.width * 0.625 });
    }
    if (shot.preview) {
      // Focus this real UI excerpt on the task and its context, rather than
      // the dialog's administrative controls. Keep the shared 8:5 framing.
      const title = await page.locator("#task-title").boundingBox();
      if (title) clip.y = Math.min(Math.max(box.y, title.y - 32), 820 - clip.height);
    }
    const png = await page.screenshot({ clip });
    const file = path.join(OUT, `${shot.key}-${theme}.webp`);
    await sharp(png).resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 82 }).toFile(file);
    console.log(`  ${path.relative(process.cwd(), file)}`);
  }
  if (only && !only.includes("hero")) {
    await context.close();
    continue;
  }
  // Hero: the whole app window (sidebar included) on the dashboard, shown
  // inside the laptop frame at the top of the landing page.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${BASE}/dashboard`, { waitUntil: "networkidle" });
  await page.addStyleTag({ content: HIDE_FLOATING });
  await page.waitForTimeout(600);
  const hero = path.join(OUT, `hero-dashboard-${theme}.webp`);
  await sharp(await page.screenshot()).resize({ width: 2000 }).webp({ quality: 82 }).toFile(hero);
  console.log(`  ${path.relative(process.cwd(), hero)}`);

  await context.close();
}

await browser.close();
