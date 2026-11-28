// The stage build.ts photographs: the brand's own header (createShellHeader, so createLockup and the
// real mark) on Studio, the reader and the docs, and the lockup on its own for each. A variant is the
// data-variant attribute on <html>; its CSS is in the page.
import { createIcon, createLockup, createShellHeader, createShellNav } from '../../../packages/brand/src';
import { CONTEXTS } from './variants';

const nav = () => createShellNav(document, [
  { label: 'Docs', href: '#' },
  { label: 'Studio', href: '#' },
]);

/** Studio home's end bar: New draft (its word only on a wide window) and the menu. */
function studioEnd(): HTMLElement[] {
  const draft = document.createElement('button');
  draft.type = 'button';
  draft.className = 'mp-corner-control mp-corner-primary';
  draft.setAttribute('aria-label', 'New draft');
  const word = document.createElement('span');
  word.className = 'mp-wide-only';
  word.textContent = 'New draft';
  draft.append(createIcon(document, 'write'), word);
  const menu = document.createElement('button');
  menu.type = 'button';
  menu.className = 'mp-corner-button';
  menu.setAttribute('aria-label', 'Menu');
  menu.append(createIcon(document, 'menu'));
  return [draft, menu];
}

for (const { key, surface } of CONTEXTS) {
  const { header } = createShellHeader(document, { home: '#', ...(surface ? { surface } : {}), end: key === 'studio' ? studioEnd() : [nav()] });
  header.dataset['context'] = key;
  document.body.append(header);
}
for (const { key, surface } of CONTEXTS) {
  const solo = document.createElement('div');
  solo.className = 'solo';
  solo.dataset['context'] = key;
  solo.append(createLockup(document, { href: '#', ...(surface ? { surface } : {}) }));
  document.body.append(solo);
}
