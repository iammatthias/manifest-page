// The treatment strip under a selected image (DESIGN.md section 25), loaded the first time an image is selected.
import type { AssetResolver, ImageChoices } from '../services';
import { CHOICE_GROUP } from './choices-words';

/**
 * Fills the strip: a row of small tiles, each the writer's own image in one treatment with its
 * label and cost, smallest first; the steps of the chosen one; and the entry's numbers. A tile that
 * passes a limit names it; one that cannot be used is disabled with its size still shown.
 */
export function fillChoices(strip: HTMLElement, { choices, boundaries }: ImageChoices, assets: AssetResolver, choose: (src: string) => void) {
  strip.setAttribute('role', 'group');
  strip.setAttribute('aria-label', CHOICE_GROUP);
  const row = (name: string) => strip.appendChild(Object.assign(document.createElement('span'), { className: name }));
  const tile = (parent: HTMLElement, label: string, item: { src: string; size: string; selected: boolean; over: string | null; disabled: boolean }, preview: boolean) => {
    const b = parent.appendChild(document.createElement('button'));
    b.type = 'button';
    b.className = preview ? 'mp-choice mp-treat-tile' : 'mp-choice mp-treat-step';
    b.setAttribute('aria-pressed', String(item.selected));
    b.disabled = item.disabled;
    if (item.over) b.dataset['over'] = '';
    if (preview) {
      const thumb = b.appendChild(document.createElement('span'));
      thumb.className = 'mp-treat-thumb';
      const drawn = assets.draw?.(item.src, '');
      const url = drawn ? undefined : assets.resolve(item.src);
      if (drawn) thumb.append(drawn);
      else if (url?.startsWith('blob:')) thumb.append(Object.assign(document.createElement('img'), { src: url, alt: '' }));
    }
    const text = b.appendChild(document.createElement('span'));
    text.className = 'mp-treat-text';
    text.textContent = preview ? label : `${label} · ${item.size}`;
    if (preview) {
      const size = b.appendChild(document.createElement('span'));
      size.className = 'mp-treat-size';
      size.textContent = item.size;
    }
    if (item.over) {
      const over = b.appendChild(document.createElement('span'));
      over.className = 'mp-treat-over';
      over.textContent = item.over;
    }
    b.addEventListener('mousedown', (event) => event.preventDefault());
    b.addEventListener('click', () => choose(item.src));
  };
  const tiles = row('mp-treat-row');
  for (const choice of choices) tile(tiles, choice.label, choice, true);
  const chosen = choices.find((c) => c.selected);
  if (chosen && chosen.steps.length > 1) {
    const steps = row('mp-treat-steps');
    for (const step of chosen.steps) tile(steps, step.label, step, false);
  }
  const bounds = row('mp-treat-bounds');
  for (const line of boundaries) {
    const item = bounds.appendChild(document.createElement('span'));
    if (line.over) item.dataset['over'] = '';
    item.textContent = `${line.label} ${line.value}`;
  }
  strip.querySelector<HTMLElement>('.mp-treat-tile[aria-pressed="true"]')?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' });
  // The steps and the entry's numbers sit under the tiles: bring them clear of the tool pill (the page's scroll-padding-bottom keeps the room).
  bounds.scrollIntoView?.({ block: 'nearest' });
}

