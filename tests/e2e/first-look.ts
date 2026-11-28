// A writer sets the look of a first publication before publishing anything, from the writing page,
// in headless Chromium against the owner's preview (BASE_PORT, default 8787):
//
//   1. First run: a passkey (1 prompt), the name, the writing page. The mode menu holds "Look".
//      An untouched publication previews in the default look.
//   2. "Look" opens the look, titled with the publication's name, with the writer's own draft in the preview and no text field
//      focused. A layout, a ground and an accent are chosen and saved with no prompt. Preview then
//      shows the whole draft in that look.
//   3. Publish shows the entry in the look. "Change look" opens the chooser and returns to Publish;
//      a typeface is chosen there. "Sign and publish" is the second prompt.
//   4. The reader verifies the link and renders the signed layout, ground, typeface and accent.
//   5. After the first entry the rule stands: "Save" reads the passkey (1 prompt), "Sign" signs (1).
//      A new draft that has no publication opens the look of the one Publish would send it to.
//
// Evidence class: Chromium's virtual authenticator, with the SYNTHETIC large blob of large-blob.ts.
// Not evidence about Safari, a real device or a real passkey provider.
//
//   CHROME_PATH=... CDP_PORT_OFFSET=1583 bun tests/e2e/first-look.ts
//   OUT (default tests/e2e/out/first-look) holds the screenshots.
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { resolveLook } from '../../packages/content/src/look';
import { launch, type Tab } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import { countPrompts, prompts } from './prompts';
import { openLink, signatureLine } from './reader';
import * as S from './studio';

const { q, byText, pointerClick, check } = S;
const OUT = resolve(process.env['OUT'] ?? 'tests/e2e/out/first-look');
mkdirSync(OUT, { recursive: true });
const WIDTHS = [320, 390, 768, 1280] as const;
const LOOK = 'dialog[aria-labelledby="mp-settings-title"]';
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const PREVIEW = 'dialog[aria-label="Preview"]';
const SHEET = 'article.mr-sheet';
const DEFAULT = { palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8C3B2E' } as const;
const CHOSEN = { palette: 'night', typeface: 'sans', layout: 'folio', accent: '#2E6F8C' } as const;

const size = (tab: Tab, width: number) => tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 700 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 700 });
/** Screenshots at each width; fails on sideways overflow of the page or of an open dialog. */
async function shots(tab: Tab, name: string) {
  for (const width of WIDTHS) {
    await size(tab, width);
    await Bun.sleep(350);
    await tab.screenshot(`${OUT}/${name}-${width}.png`);
    const wide = await tab.evaluate<{ doc: number; client: number; dialogs: [number, number][] }>(
      `({ doc: document.documentElement.scrollWidth, client: document.documentElement.clientWidth, dialogs: [...document.querySelectorAll('dialog[open]')].map((d) => [d.scrollWidth, d.clientWidth]) })`,
    );
    check(wide.doc <= wide.client && wide.dialogs.every(([scroll, client]) => scroll <= client), `${name} at ${width}px: no sideways overflow`);
  }
  await size(tab, 390);
  await Bun.sleep(200);
}

/** What a sheet wears: its layout, type and named ground, and the colours it holds. */
const worn = (tab: Tab, selector: string) =>
  tab.evaluate<{ layout: string | null; typeface: string | null; palette: string | null; ground: string; accent: string } | null>(
    `(() => { const e = ${q(selector)}; if (!e) return null; const s = getComputedStyle(e); return { layout: e.dataset.layout ?? null, typeface: e.dataset.typeface ?? null, palette: e.dataset.palette ?? null, ground: s.getPropertyValue('--look-bg').trim().toUpperCase(), accent: s.getPropertyValue('--look-accent').trim().toUpperCase() }; })()`,
  );
const wears = (got: Awaited<ReturnType<typeof worn>>, look: { palette: string; typeface: string; layout: string; accent: string }) => {
  const want = resolveLook(look as Parameters<typeof resolveLook>[0]);
  return !!got && got.layout === look.layout && got.typeface === look.typeface && got.ground === want.ground.background && got.accent === want.accent.text.toUpperCase();
};

async function setSelect(tab: Tab, selector: string, to: string) {
  await tab.evaluate(`(() => { const s = ${q(selector)}; s.value = ${JSON.stringify(to)}; s.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await Bun.sleep(150);
}

const lookOpen = `${q(LOOK)}?.open && ${q(`${LOOK} .mp-look-preview .mp-pub`)}`;
const save = q(`${LOOK} [data-part="settings-save"]`);
const count = async (tab: Tab) => (await prompts(tab)).length;

const tab = await launch(9471);
try {
  await size(tab, 390);
  await S.withPasskey(tab);
  await syntheticLargeBlob(tab);
  await countPrompts(tab);

  // ---- 1. First run
  check((await S.openStudio(tab, '/', { publication: 'Field Notes' })) === 'writing', 'a first run lands on the writing page');
  check((await count(tab)) === 1, 'creating the passkey and naming the publication is 1 prompt');
  await S.writeDraft(tab, { title: 'A first entry', body: 'Some words to see in the look.' });
  await S.click(tab, '.mp-corner-end .mp-corner-control:not(.mp-corner-primary)');
  await tab.until(`${q('#mp-mode-menu')}?.matches(':popover-open')`, 'the mode menu');
  check(await tab.evaluate<boolean>(`!!${byText('#mp-mode-menu', 'Look')}`), 'the mode menu holds "Look" before anything is published');
  await shots(tab, 'menu');
  await tab.press('Escape');
  await S.chooseMode(tab, 'Preview');
  check(wears(await worn(tab, `${PREVIEW} .mp-pub`), DEFAULT), 'an untouched first publication previews in the default look (Paper, Serif, Column)');
  await tab.press('Escape');
  await tab.until(`!${q(PREVIEW)}`, 'Preview to close');

  // ---- 2. The look, from the writing page
  await S.openLook(tab);
  check((await S.textOf(tab, '#mp-settings-title')) === 'Field Notes', 'the dialog is titled with the publication it changes (fix review 3, R3-1)');
  check(await tab.evaluate<boolean>(`!${q(`${LOOK} [data-part="name"]`)} && !${q(`${LOOK} [data-part="delete-publication"]`)}`), 'it shows the look alone: no name field, no delete');
  check(await tab.evaluate<boolean>(`!document.activeElement.matches('input:not([type="radio"]):not([type="color"]), textarea')`), 'no text field has focus, so a phone keyboard stays closed');
  check((await S.textOf(tab, `${LOOK} .mp-look-preview .mp-pub-title`)) === 'A first entry' && (await S.textOf(tab, `${LOOK} .mp-look-preview .mp-pub-body`)).includes('Some words to see'), 'the preview shows the writer\'s own draft');
  const reach = await tab.evaluate<{ preview: number; presets: number; height: number }>(`({ preview: ${q(`${LOOK} .mp-look-preview`)}.getBoundingClientRect().top, presets: ${q(`${LOOK} .mp-look-presets`)}.getBoundingClientRect().bottom, height: innerHeight })`);
  check(reach.presets < reach.height && reach.preview < reach.height, 'at 390 the presets and the preview are on the first screen');
  await shots(tab, 'look');
  await setSelect(tab, `${LOOK} [data-part="layout"]`, CHOSEN.layout);
  await setSelect(tab, `${LOOK} [data-part="ground"]`, CHOSEN.palette);
  await tab.evaluate(`(() => { const f = ${q(`${LOOK} [data-part="accent"]`)}; f.focus(); f.select(); })()`);
  await tab.type(CHOSEN.accent);
  await tab.press('Tab');
  await Bun.sleep(200);
  check(wears(await worn(tab, `${LOOK} .mp-look-preview .mp-pub`), { ...CHOSEN, typeface: DEFAULT.typeface }), 'the preview wears the chosen layout, ground and accent');
  await tab.evaluate(`${q(`${LOOK} .mp-look-fields`)}.scrollIntoView({ block: 'end' })`);
  await shots(tab, 'look-fields');
  await pointerClick(tab, save);
  await tab.until(`!${q(LOOK)}.open`, 'the look to save and close', 15_000);
  check((await count(tab)) === 1, 'saving the look of a publication with no entry makes no prompt');

  await S.chooseMode(tab, 'Preview');
  await tab.until(`${q(`${PREVIEW} .mp-pub`)}?.dataset.layout === ${JSON.stringify(CHOSEN.layout)}`, 'Preview in the chosen look');
  await tab.until(`${q(`${PREVIEW} .mp-pub-body`)}?.textContent.includes('Some words to see')`, 'the draft drawn in Preview');
  const previewed = await worn(tab, `${PREVIEW} .mp-pub`);
  check(wears(previewed, { ...CHOSEN, typeface: DEFAULT.typeface }) && (await S.textOf(tab, `${PREVIEW} .mp-pub-body`)).includes('Some words to see'), `Preview shows the whole draft in the chosen look: ${JSON.stringify(previewed)}`);
  await shots(tab, 'preview');
  await tab.press('Escape');
  await tab.until(`!${q(PREVIEW)}`, 'Preview to close');

  // ---- 3. Publish
  check((await S.pressPublish(tab)) === 'publish', 'Publish opens the publish dialog');
  check(wears(await worn(tab, `${PUBLISH} .mp-pub`), { ...CHOSEN, typeface: DEFAULT.typeface }), 'the publish card wears the chosen look');
  await shots(tab, 'publish');
  await pointerClick(tab, q(`${PUBLISH} [data-part="change-look"]`));
  await tab.until(lookOpen, '"Change look" to open the look');
  check(!(await S.publishOpen(tab)), 'the publish dialog steps aside for the look');
  await setSelect(tab, `${LOOK} [data-part="type"]`, CHOSEN.typeface);
  await pointerClick(tab, save);
  await tab.until(`${q(PUBLISH)}?.open && ${q(`${PUBLISH} .mp-pub`)}?.dataset.typeface === ${JSON.stringify(CHOSEN.typeface)}`, 'Publish to come back in the new look', 20_000);
  check(wears(await worn(tab, `${PUBLISH} .mp-pub`), CHOSEN), 'Publish comes back with the card in the new look');
  check((await count(tab)) === 1, 'still 1 prompt before "Sign and publish"');
  const link = await S.publish(tab);
  const made = await prompts(tab);
  check(made.length === 2 && made[0]!.kind === 'create' && made[1]!.kind === 'get', 'a first entry with its own look is 2 prompts: the create, then "Sign and publish"');
  await S.closePublish(tab);

  // ---- 4. The reader
  const opened = await openLink(tab, link);
  check(opened.state === 'verified' && /Signature valid/.test(await signatureLine(tab)), 'the link verifies: "Signature valid"');
  const read = await worn(tab, SHEET);
  check(wears(read, CHOSEN) && read?.palette === CHOSEN.palette, `the reader renders the signed look: ${JSON.stringify(read)}`);
  await shots(tab, 'reader');

  // ---- 5. After the first entry: Save, then Sign
  check((await S.openStudio(tab, '/')) === 'home', 'Studio opens on home once there is an entry');
  await S.newDraft(tab);
  await S.writeDraft(tab, { title: 'A second entry', body: 'More words.' });
  await S.openLook(tab);
  await tab.until(`${save} && !${save}.disabled`, '"Save" with its read prepared', 20_000);
  check((await S.textOf(tab, `${LOOK} .mp-hint`)) === 'Applies to new issues.', 'a published publication says the look applies to new entries');
  await pointerClick(tab, q(`${LOOK} input[value="wheat"]`));
  const before = await count(tab);
  await pointerClick(tab, save);
  const sign = q(`${LOOK} [data-part="settings-sign"]`);
  await tab.until(`${sign} && !${sign}.disabled`, '"Sign" after the read', 20_000);
  check((await count(tab)) === before + 1, '"Save" on a published publication is 1 prompt');
  await pointerClick(tab, sign);
  await tab.until(`!${q(LOOK)}.open`, 'the look to close after signing', 20_000);
  check((await count(tab)) === before + 2, '"Sign" is 1 prompt');

  check(tab.problems.length === 0, `no console errors, exceptions or CSP violations: ${JSON.stringify(tab.problems.slice(0, 4))}`);
  console.log(`first-look: passed (virtual authenticator in headless Chromium, synthetic large blob). Screenshots in ${OUT}`);
} finally {
  tab.close();
}
