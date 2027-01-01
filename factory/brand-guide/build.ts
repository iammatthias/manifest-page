/**
 * Builds the brand guide at the repository root, "manifest.page Brand Guide.html", from guide.src.html:
 * Fraunces and the product's own icons written in, so the file stands alone. The guide describes design
 * language 4 as packages/brand ships it (README.md holds the rule table).
 * Run: bun factory/brand-guide/build.ts
 */
import { join } from 'node:path';
import { ICONS } from '../../packages/brand/src/icons';

const root = join(import.meta.dir, '../..');
const fraunces = Buffer.from(await Bun.file(join(root, 'packages/brand/node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2')).arrayBuffer()).toString('base64');
const guide = (await Bun.file(join(import.meta.dir, 'guide.src.html')).text()).replace('__FRAUNCES__', () => fraunces).replace('__ICONS__', () => JSON.stringify(ICONS));
if (/__[A-Z_]+__/.test(guide)) throw new Error('a placeholder was not filled');
await Bun.write(join(root, 'manifest.page Brand Guide.html'), guide);
console.log('manifest.page Brand Guide.html', guide.length, 'bytes');
