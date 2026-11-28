/**
 * Builds page.html, the design language study served at /language: the same ten screens in the product
 * as it is ("Now") and in three languages. It inlines the product's own CSS (product.ts), each language's
 * CSS (lang-*.css, in @layer language, scoped to its screens), Fraunces, the real press.ts and the
 * screens' markup (screens.ts). The page carries no product code change.
 * Run: bun factory/experiments/language/build.ts
 */
import { join } from 'node:path';
import { COMMON, LANGUAGES, ROWS } from './languages';
import { productCss } from './product';
import { SCREENS, type Lang } from './screens';

const here = import.meta.dir;
const root = join(here, '../../..');
const b64 = async (path: string) => Buffer.from(await Bun.file(path).arrayBuffer()).toString('base64');
const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** depth.css's eight shadows, so a part a language raises or carves draws exactly what a control does. */
async function depthRecipe(): Promise<string> {
  const depth = await Bun.file(join(root, 'packages/brand/src/depth.css')).text();
  const match = depth.match(/\.mp-inline-form \{\n(\s*--mp-lift: [\s\S]*?var\(--mp-shade\);)\n\}/);
  if (!match) throw new Error('depth.css recipe not found');
  return match[1]!;
}

const recipe = await depthRecipe();
const common = await Bun.file(join(here, 'lang-common.css')).text();
let languageCss = '';
for (const language of LANGUAGES) {
  const own = await Bun.file(join(here, `lang-${language.key}.css`)).text();
  const parts = [common, own].map((css) => css.split('/* ---- face ---- */'));
  if (parts.some((p) => p.length > 2)) throw new Error('a face marker appears twice in one file');
  const inside = parts.map((p) => p[0]).join('\n');
  const face = parts.map((p) => p[1] ?? '').join('\n');
  // Everything but a publication's face, and then the face's frame: the face itself, its mark, never its words.
  const scoped = (css: string) => css.replace(/\/\* RECIPE \*\//g, recipe);
  languageCss += `@layer language {\n@scope ([data-lang="${language.key}"]) to (.mp-pub > *) {\n${scoped(inside)}\n}\n@scope ([data-lang="${language.key}"]) {\n${scoped(face)}\n}\n}\n`;
}
if (/\/\* RECIPE \*\//.test(languageCss)) throw new Error('a recipe placeholder is left');

const fraunces = await b64(join(root, 'apps/web/node_modules/@fontsource-variable/fraunces/files/fraunces-latin-opsz-normal.woff2'));
const built = await Bun.build({ entrypoints: [join(here, 'language.entry.ts')], format: 'iife', minify: true, target: 'browser' });
if (!built.success) throw new AggregateError(built.logs, 'bundle failed');
const script = await built.outputs[0]!.text();
if (script.includes('</script')) throw new Error('the script would close its element');

const ALL: Array<{ key: Lang; name: string; idea: string }> = [{ key: 'now', name: 'The product today', idea: 'What staging draws now, from the product’s own CSS.' }, ...LANGUAGES];

const switcher = ALL.map(({ key }) => `        <label><input type="radio" name="lang" value="${key}"${key === 'now' ? ' checked' : ''}>${key === 'now' ? 'Now' : key}</label>`).join('\n');

const table = (key: Lang) => {
  const language = LANGUAGES.find((l) => l.key === key);
  if (!language) return '';
  return `<details class="rules"><summary>Rules for ${key}</summary><div class="table"><table><tbody>${ROWS.map((row) => `<tr><th scope="row">${row.label}</th><td>${esc(language.rules[row.key])}</td></tr>`).join('')}</tbody></table></div></details>`;
};

const langs = ALL.map(
  ({ key, name, idea }) => `  <section class="lang" data-for="${key}"${key === 'now' ? '' : ' hidden'} aria-label="${key === 'now' ? 'Now' : `Number ${key}`}">
    <div class="about">
      <h2><span class="key">${key === 'now' ? 'Now' : key}</span> ${esc(name)}</h2>
      <p class="idea">${esc(idea)}</p>
      <p class="counts" data-counts>Counting…</p>
      ${table(key)}
    </div>
    <div class="screens" data-lang="${key}">
${SCREENS.map(({ key: screen, name: screenName, draw }, index) => `      <figure class="frame" data-screen="${screen}"><figcaption><span class="n">${index + 1}</span>${screenName}</figcaption>\n${draw(key)}\n      </figure>`).join('\n')}
    </div>
  </section>`,
).join('\n');

const commonBlock = `  <details class="common"><summary>What all three numbers share</summary><ul>${COMMON.map((line) => `<li>${esc(line)}</li>`).join('')}</ul></details>`;

const productCssText = await productCss();
const studyCss = await Bun.file(join(here, 'study.css')).text();
const page = (await Bun.file(join(here, 'page.src.html')).text())
  .replace('__FRAUNCES__', () => fraunces)
  .replace('__PRODUCT_CSS__', () => productCssText)
  .replace('__LANGUAGE_CSS__', () => languageCss)
  .replace('__STUDY_CSS__', () => studyCss)
  .replace('__SWITCH__', () => switcher)
  .replace('__LANGS__', () => langs)
  .replace('__COMMON__', () => commonBlock)
  .replace('__SCRIPT__', () => script);
if (/__[A-Z_]+__/.test(page)) throw new Error('a placeholder was not filled');
await Bun.write(process.env['LANGUAGE_OUT'] ?? join(here, 'page.html'), page);

// The brand guide rewritten to the recommended number (3), in the guide's own structure: its font and the product's icons written in.
const { ICONS } = await import('../../../packages/brand/src/icons');
const guide = (await Bun.file(join(here, 'brand-guide-draft.src.html')).text())
  .replace('__FRAUNCES__', () => fraunces)
  .replace('__ICONS__', () => JSON.stringify(ICONS));
if (/__[A-Z_]+__/.test(guide)) throw new Error('a placeholder was not filled in the guide');
await Bun.write(join(here, 'brand-guide-draft.html'), guide);
console.log('page.html', page.length, 'bytes; product css', productCssText.length, 'languages css', languageCss.length, 'script', script.length);
