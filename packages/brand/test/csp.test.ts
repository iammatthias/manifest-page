// The strict CSP forbids style attributes and injected style elements. Dynamic values go through CSSOM
// setProperty, which the CSP allows. This scans the kit and its page for every other way to set a style,
// and checks what the helpers render.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Window } from 'happy-dom';
import { createIcon, createLockup, createPublishedWith, ICON_NAMES, iconMarkup } from '../src';

const ROOT = join(import.meta.dir, '..', '..', '..');
const files = (dir: string) => readdirSync(join(ROOT, dir)).map((name) => join(dir, name));
const SOURCES = [...files('packages/brand/src'), ...files('apps/web/src/brand-page'), 'apps/web/src/pages/brand.astro'].filter((path) => /\.(ts|astro|css)$/.test(path));

const FORBIDDEN: Array<[string, RegExp]> = [
  ['a style attribute in markup', /\sstyle=/],
  ['setAttribute("style")', /setAttribute\(\s*['"]style['"]/],
  ['cssText', /cssText/],
  ['a style property other than setProperty/removeProperty', /\.style\.(?!setProperty\b|removeProperty\b|getPropertyValue\b)\w+/],
  ['a created <style> element', /createElement\(\s*['"]style['"]|<style[\s>]/],
  ['define:vars, which Astro turns into a style attribute', /define:vars/],
  ['an inline script', /<script(?![^>]*\ssrc=)[^>]*>/],
  ['insertRule or adoptedStyleSheets', /insertRule|adoptedStyleSheets/],
];

for (const path of SOURCES) {
  test(`${path} sets no inline style`, () => {
    const text = readFileSync(join(ROOT, path), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const [what, pattern] of FORBIDDEN) expect({ path, what, found: pattern.test(text) }).toEqual({ path, what, found: false });
  });
}

test('what the helpers render carries no style attribute', () => {
  const doc = new Window().document as unknown as Document;
  const host = doc.createElement('div');
  host.append(createLockup(doc, { surface: 'Studio', href: '/' }), createPublishedWith(doc, '/'));
  for (const name of ICON_NAMES) host.append(createIcon(doc, name));
  host.insertAdjacentHTML('beforeend', ICON_NAMES.map((name) => iconMarkup(name, name)).join(''));
  expect(host.querySelectorAll('[style]')).toHaveLength(0);
  expect(host.querySelectorAll('style, script')).toHaveLength(0);
});
