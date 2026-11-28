// Wires the kit page's parts with the kit's own helpers. The page is local-only (surfaces.ts).
import { applyPublicationLook, arrangeSheet, followKeyboard, menu, openDialog, showPress, stepBack, toolbar, type MenuPlacement } from '@manifest/brand';
import { LAYOUTS, parseBranding, resolveLook } from '@manifest/content/reader';

followKeyboard(window);
showPress(document);

// Token values as the browser resolves them, so the list never drifts from tokens.css.
const rootStyle = getComputedStyle(document.documentElement);
for (const cell of document.querySelectorAll<HTMLElement>('[data-token-value]')) {
  cell.textContent = rootStyle.getPropertyValue(`--${cell.dataset['tokenValue']}`).trim();
}

for (const sheet of document.querySelectorAll<HTMLElement>('[data-branding]')) {
  const parsed = parseBranding(JSON.parse(sheet.dataset['branding'] ?? 'null'));
  if (!parsed.ok) continue;
  applyPublicationLook(sheet, resolveLook(parsed.branding));
  arrangeSheet(sheet, sheet.querySelector<HTMLElement>('.mp-pub-body'), { title: sheet.querySelector('.mp-pub-title')?.textContent ?? '', runs: LAYOUTS[parsed.branding.layout].structure === 'runs' });
}

for (const button of document.querySelectorAll<HTMLElement>('[data-menu]')) {
  const popover = document.getElementById(button.dataset['menu']!);
  const placement: MenuPlacement = { side: button.dataset['side'] === 'above' ? 'above' : 'below', align: (button.dataset['align'] as MenuPlacement['align']) ?? 'start' };
  if (popover) menu(popover, button, placement);
}

// A radio choice in a menu checks that item; a mode choice also renames its control.
document.addEventListener('click', (event) => {
  const item = (event.target as Element).closest<HTMLElement>('[role="menuitemradio"]');
  if (!item) return;
  for (const other of item.parentElement!.querySelectorAll('[role="menuitemradio"]')) other.setAttribute('aria-checked', String(other === item));
  const mode = item.dataset['mode'];
  const label = mode && document.querySelector(`[data-menu="${item.parentElement!.id}"] [data-mode-label]`);
  if (label) label.textContent = mode;
});

for (const button of document.querySelectorAll<HTMLElement>('[data-toggle]')) {
  button.addEventListener('click', () => button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true')));
}

for (const bar of document.querySelectorAll<HTMLElement>('[role="toolbar"]')) toolbar(bar);

for (const button of document.querySelectorAll<HTMLElement>('[data-dialog]')) {
  const dialog = document.getElementById(button.dataset['dialog']!);
  if (dialog instanceof HTMLDialogElement) button.addEventListener('click', () => void openDialog(dialog, { opener: button }));
}

const writing = document.querySelector<HTMLElement>('[data-writing]');
if (writing) stepBack(writing);
