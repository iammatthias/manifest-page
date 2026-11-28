// A draft whose body shows nothing (only `&#32;`) is not blank to Studio's own check, so core refuses
// it. Publish shows core's sentence once, with a button to the text, and the button lands in the text.
//
//   BASE_PORT=8811 CDP_PORT_OFFSET=811 CHROME_PATH=... SHOTS=dir bun tests/e2e/empty-edition.ts
import { launch } from './cdp';
import * as S from './studio';

const { check, q, byText, textOf } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const tab = await launch(9611);
try {
  await S.withPasskey(tab);
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  check((await S.openStudio(tab, '/', { publication: 'Empty zine' })) === 'writing', 'the passkey and the first publication');
  await S.chooseMode(tab, 'Markdown');
  await S.typeTitle(tab, 'Nothing to see');
  await S.appendText(tab, '&#32;');
  await S.waitSaved(tab);
  await S.pressPublish(tab);
  await tab.until(q('[data-part="blockers"]'), 'the blockers');
  const blockers = await textOf(tab, '[data-part="blockers"]');
  check(blockers.includes('Add some text before publishing.'), `core's sentence is shown: ${blockers}`);
  check(blockers.split('Add some text').length === 2, 'it is shown once');
  check(!(await tab.evaluate<boolean>(`!!${byText(PUBLISH, 'Sign and publish')}`)), 'the problem replaces the sign button');
  for (const width of [390, 1280]) for (const scheme of ['light', 'dark']) {
    if (!process.env['SHOTS']) continue;
    await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 2, mobile: width < 600 });
    await tab.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
    await Bun.sleep(300);
    await tab.screenshot(`${process.env['SHOTS']}/empty-edition-${width}-${scheme}.png`);
  }
  await tab.send('Emulation.setEmulatedMedia', { features: [] });
  await S.pointerClick(tab, byText(PUBLISH, 'Go to the text'));
  await tab.until(`!${q(PUBLISH)}.open`, 'the dialog to close');
  await tab.until(`document.activeElement === ${q('#mp-source')}`, 'focus in the text', 3000).catch(() => {});
  check(await tab.evaluate<boolean>(`document.activeElement === ${q('#mp-source')}`), 'Go to the text puts the caret in the text');
  if (tab.problems.length > 0) throw new Error(`FAIL console errors or CSP violations:\n${tab.problems.join('\n')}`);
  check(true, 'no console errors or CSP violations');
} finally {
  tab.close();
}
