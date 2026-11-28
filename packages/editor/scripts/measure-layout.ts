// Measures how much of a phone screen the writer's page gets, in headless Chromium.
//
//   bun run build:harness && bun run preview:harness &
//   bun scripts/measure-layout.ts [width] [height]
import { launch, openHarness } from './cdp';

const BASE = process.env['HARNESS_URL'] ?? 'http://localhost:5198/';
const width = Number(process.argv[2] ?? 390);
const height = Number(process.argv[3] ?? 844);
const page = await launch(9347);

/** Runs in the page: where the title starts, how much of the screen is page, and what scrolls. */
export const MEASURE = `(() => {
  const field = document.querySelector('.title-input, .title-text');
  const title = { top: field.getBoundingClientRect().top + parseFloat(getComputedStyle(field).paddingTop) };
  let page = 0, samples = 0;
  for (let y = 2; y < innerHeight; y += 4) for (let x = 2; x < innerWidth; x += 4) {
    samples++;
    const hit = document.elementFromPoint(x, y);
    if (hit && hit.closest('.sheet') && !hit.closest('.pill, .action-pill, .top, .bottom')) page++;
  }
  const scrollers = [...document.querySelectorAll('*')].filter(e => {
    const s = getComputedStyle(e);
    return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 1;
  }).map(e => e.className || e.tagName);
  const root = document.scrollingElement;
  if (root.scrollHeight > root.clientHeight + 1) scrollers.unshift('document');
  return { titleTop: Math.round(title.top), pageFraction: +(page / samples).toFixed(3), scrollers };
})()`;

await openHarness(page, BASE, 'draft=draft-1', width, height);
console.log(JSON.stringify(await page.evaluate(MEASURE)));
page.close();
process.exit(0);
