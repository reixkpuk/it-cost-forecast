/**
 * Renders the Power BI page backgrounds (navigation rail, cards, shadows, icons) from the SVG sources that
 * scripts/build-powerbi.ts generates, to 2560 x 1440 PNGs in powerbi/backgrounds/. Power BI scales them to the
 * 1280 x 720 page, so they stay sharp on high-resolution screens. Needs Playwright with Chromium (not a dependency
 * of the project: run it where Playwright is installed). Then run npm run build:powerbi.
 *
 *   npm run render:powerbi-backgrounds && npm run build:powerbi
 *
 * manifest.json keeps the SHA-256 of each SVG rendered, so the tests can tell when a PNG is out of date.
 */
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { BG_DIR, backgrounds } from "./build-powerbi";

const require = createRequire(import.meta.url);
// Playwright is not a dependency: a minimal shape of the part used here.
interface Page { setContent(html: string): Promise<void>; screenshot(o: { path: string; clip: { x: number; y: number; width: number; height: number } }): Promise<unknown> }
interface Browser { newPage(o: { viewport: { width: number; height: number }; deviceScaleFactor: number }): Promise<Page>; close(): Promise<void> }
const { chromium } = require("playwright") as { chromium: { launch(): Promise<Browser> } };

const svgs = backgrounds();
mkdirSync(BG_DIR, { recursive: true });
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 2 });
const manifest: Record<string, string> = {};
for (const [id, svg] of Object.entries(svgs)) {
  writeFileSync(join(BG_DIR, `${id}.svg`), svg);
  await page.setContent(`<!DOCTYPE html><html><body style="margin:0">${svg}</body></html>`);
  await page.screenshot({ path: join(BG_DIR, `${id}.png`), clip: { x: 0, y: 0, width: 1280, height: 720 } });
  manifest[id] = createHash("sha256").update(svg).digest("hex");
}
await browser.close();
writeFileSync(join(BG_DIR, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
console.log(`Rendered ${Object.keys(svgs).length} backgrounds to powerbi/backgrounds/.`);
