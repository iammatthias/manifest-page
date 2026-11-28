/**
 * Builds page.html from page.src.html: inlines catalog.json, the product's treatment and contrast
 * code with the study's colour rules and sample entry (treat.entry.ts), Fraunces (the file the site
 * already serves) and three sample photos.
 * Run: bun factory/experiments/themes/build.ts   (needs sips, which macOS ships)
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const here = import.meta.dir;
const root = join(here, '../../..');
const tmp = mkdtempSync(join(tmpdir(), 'themes-'));
try {
  const built = await Bun.build({ entrypoints: [join(here, 'treat.entry.ts')], format: 'iife', minify: true, target: 'browser' });
  if (!built.success) throw new AggregateError(built.logs, 'bundle failed');
  const bundle = await built.outputs[0]!.text();

  // Three public-domain photos (sources in ../image-treatments/samples/sources.json), 256 px wide.
  const tones: string[] = [];
  for (const name of ['landscape', 'people', 'drawing']) {
    const out = join(tmp, `${name}.jpg`);
    const sips = Bun.spawnSync(['sips', '-Z', '256', '-s', 'format', 'jpeg', '-s', 'formatOptions', '70', join(here, `../image-treatments/samples/${name}.jpg`), '--out', out]);
    if (sips.exitCode !== 0) throw new Error(sips.stderr.toString());
    tones.push(`data:image/jpeg;base64,${Buffer.from(await Bun.file(out).arrayBuffer()).toString('base64')}`);
  }

  const b64 = async (path: string) => Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64');
  const fraunces = await b64(join(root, 'apps/web/node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2'));
  const catalog = JSON.stringify(await Bun.file(join(here, 'catalog.json')).json());
  if (bundle.includes('</script')) throw new Error('bundle would close its script element');

  const page = (await Bun.file(join(here, 'page.src.html')).text())
    .replace('__FRAUNCES__', () => fraunces)
    .replace('__TONES__', () => JSON.stringify(tones))
    .replace('__CATALOG__', () => catalog)
    .replace('__BUNDLE__', () => bundle);
  if (/__[A-Z]+__/.test(page)) throw new Error('a placeholder was not filled');
  // THEMES_OUT writes a trial build somewhere else; the committed page.html is what the owner is served.
  await Bun.write(process.env['THEMES_OUT'] ?? join(here, 'page.html'), page);
  console.log('page.html', page.length, 'bytes; bundle', bundle.length, 'font', fraunces.length);
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
