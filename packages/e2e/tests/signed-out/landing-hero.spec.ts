import type { Page } from '@playwright/test';
import { expect, test } from '../../src/test';

// A band this wide all round the hero must be page and nothing else
const RING = 24;
// The turning cube swings through the middle of each edge but never reaches the corners, so a visible box shows up there first
const CORNER = 0.12;

type Region = { x: number; y: number; width: number; height: number };
type Mismatch = { count: number; worst: number };

// Decoded in the browser, so the suite needs no image library of its own
async function mismatchesAgainstPage(
  page: Page,
  clip: Region,
  regions: Region[],
): Promise<Mismatch> {
  const png = await page.screenshot({ clip });
  return page.evaluate(
    async ({ base64, regions }) => {
      const background = getComputedStyle(document.body).backgroundColor.match(/\d+/g)?.map(Number);
      if (!background || background.length < 3)
        throw new Error('the page has no background colour');

      const blob = await (await fetch(`data:image/png;base64,${base64}`)).blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
      const context = canvas.getContext('2d');
      if (!context) throw new Error('2d canvas is unavailable');
      context.drawImage(bitmap, 0, 0);
      const lastRow = Math.max(...regions.map((region) => region.y + region.height));
      if (bitmap.height < lastRow)
        throw new Error('the screenshot is shorter than the area it was asked for');

      let count = 0;
      let worst = 0;
      for (const region of regions) {
        const { data } = context.getImageData(region.x, region.y, region.width, region.height);
        for (let index = 0; index < data.length; index += 4) {
          const difference = Math.max(
            Math.abs((data[index] ?? 0) - (background[0] ?? 0)),
            Math.abs((data[index + 1] ?? 0) - (background[1] ?? 0)),
            Math.abs((data[index + 2] ?? 0) - (background[2] ?? 0)),
          );
          if (difference > 0) count++;
          worst = Math.max(worst, difference);
        }
      }
      return { count, worst };
    },
    { base64: png.toString('base64'), regions },
  );
}

test('the hero cube blends into the page with no visible box', async ({ page }) => {
  // the scene comes from Spline's servers and CI draws it without a GPU, so it can outlast the default 30s
  test.setTimeout(60_000);
  await page.goto('/');

  // Next's dev badge and Vercel's preview toolbar are not part of the page a visitor sees, and the toolbar's shadow reaches the ring
  await page.addStyleTag({
    content: 'nextjs-portal, vercel-live-feedback { display: none !important; }',
  });
  // at the top, where the hero is the whole first screen and the ring fits it exactly; scrolled, the sticky header lands in the ring
  await page.evaluate(() => window.scrollTo(0, 0));
  // Spline keeps its canvas hidden until the scene has loaded
  await expect(page.locator('main canvas')).toBeVisible({ timeout: 40_000 });

  const box = await page.locator('main [aria-hidden="true"]:has(canvas)').boundingBox();
  if (!box) throw new Error('the hero has no layout box');
  const clip = {
    x: Math.round(box.x) - RING,
    y: Math.round(box.y) - RING,
    width: Math.round(box.width) + 2 * RING,
    height: Math.round(box.height) + 2 * RING,
  };

  const corner = Math.floor(box.width * CORNER);
  const right = clip.width - RING - corner;
  const bottom = clip.height - RING - corner;
  const middle: Region = {
    x: RING + corner,
    y: RING + corner,
    width: right - RING - corner,
    height: bottom - RING - corner,
  };
  // an empty scene would blend in perfectly, so the cube has to be there before the edges mean anything
  await expect
    .poll(async () => (await mismatchesAgainstPage(page, clip, [middle])).count)
    .toBeGreaterThan(0);

  const regions: Region[] = [
    { x: 0, y: 0, width: clip.width, height: RING },
    { x: 0, y: clip.height - RING, width: clip.width, height: RING },
    { x: 0, y: RING, width: RING, height: clip.height - 2 * RING },
    { x: clip.width - RING, y: RING, width: RING, height: clip.height - 2 * RING },
    { x: RING, y: RING, width: corner, height: corner },
    { x: right, y: RING, width: corner, height: corner },
    { x: RING, y: bottom, width: corner, height: corner },
    { x: right, y: bottom, width: corner, height: corner },
  ];
  expect(await mismatchesAgainstPage(page, clip, regions)).toEqual({ count: 0, worst: 0 });
});
