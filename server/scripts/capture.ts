import { checkCapture, type PageCapture, pageAddress, type Rect } from "../src/social/capture.ts";

// Captures a hemiscope.fr page with a headless Chromium driven by
// playwright-core (a devDependency, loaded only here: never by the server,
// never by the tests). Window of 1 280 px at density 2; the capture starts a
// little above the answering block (`anchor`, a CSS selector) and is cropped
// there. No card when the page answers anything but 200 or the anchor is
// missing, or when a redirect left hemiscope.fr. The browser itself is downloaded once, outside npm:
//   npx playwright-core install chromium-headless-shell

const WIDTH = 1280;
const DENSITY = 2;
// CSS pixels kept above the block, so the page's own title shows.
const ABOVE = 220;
const HEIGHT = 1600;

export async function capturePage(url: string, anchor: string): Promise<PageCapture> {
  // Never open a page off hemiscope.fr, not even once.
  pageAddress(url);
  const { chromium } = await import("playwright-core");
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: WIDTH, height: 900 }, deviceScaleFactor: DENSITY });
    const response = await page.goto(url, { waitUntil: "networkidle" });
    const block: Rect | null = await page.evaluate((selector) => {
      const element = document.querySelector(selector);
      if (!element) return null;
      const box = element.getBoundingClientRect();
      return { x: box.left + window.scrollX, y: box.top + window.scrollY, width: box.width, height: box.height };
    }, anchor);
    checkCapture(response?.status() ?? 0, block, page.url());
    const pageHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    const top = Math.max(0, Math.round(block!.y - ABOVE));
    const height = Math.min(HEIGHT, pageHeight - top);
    const png = await page.screenshot({ clip: { x: 0, y: top, width: WIDTH, height }, fullPage: true, type: "png" });
    return {
      png,
      width: WIDTH * DENSITY,
      height: height * DENSITY,
      focus: { x: block!.x * DENSITY, y: (block!.y - top) * DENSITY, width: block!.width * DENSITY, height: block!.height * DENSITY },
    };
  } finally {
    await browser.close();
  }
}
