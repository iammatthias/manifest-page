/**
 * The study's markup: the button states (part one) and the three screens drawn in the current look and
 * in three directions (part two). Copy is the product's own (home.md, NamePublication.svelte,
 * Workspace.svelte, ToolPill.svelte, site-links.ts).
 */
import { ARCH_PATH, BRAND_SEED, hillPath, iconMarkup } from '../../../packages/brand/src/index';

const mark = `<svg class="mp-mark" width="36" height="36" viewBox="0 0 100 100" fill="none" aria-hidden="true"><path class="mp-mark-frame" d="${ARCH_PATH}" stroke-width="5"></path><path class="mp-mark-hills" d="${hillPath(BRAND_SEED)}"></path><circle class="mp-mark-sun" cx="50" cy="46" r="10"></circle></svg>`;

// ---------- part one: states ----------

interface Variant {
  key: string;
  name: string;
}

const VARIANTS: Variant[] = [
  { key: 'Now', name: 'Lifts on hover, grain on press' },
  { key: 'A', name: 'Mirror, nothing else' },
  { key: 'B', name: 'Hover settles, press sinks' },
  { key: 'C', name: 'Snaps in, rises slowly' },
];

const frozen = (show: 'rest' | 'hover' | 'pressed') =>
  `<figure><span class="mp-button mp-button-primary" data-show="${show}">Publish</span><figcaption>${show}</figcaption></figure>`;

export const states = VARIANTS.map(
  ({ key, name }) => `<article class="card" data-v="${key}" aria-labelledby="v-${key}">
  <h3 class="name" id="v-${key}"><span class="key">${key}</span> ${name}</h3>
  <div class="live">
    <button type="button" class="mp-button mp-button-primary">Continue</button>
    <button type="button" class="mp-button">Sign in</button>
  </div>
  <input class="mp-input" placeholder="Field Notes" aria-label="Field Notes" autocomplete="off">
  <div class="frozen" aria-hidden="true">${frozen('rest')}${frozen('hover')}${frozen('pressed')}</div>
</article>`,
).join('\n');

// ---------- part two: one rule for every screen ----------

type Look = 'now' | 'd1' | 'd2' | 'd3';
const DIRECTIONS: Array<{ look: Look; key: string; name: string }> = [
  { look: 'now', key: 'Now', name: 'Pill, text links, hairlines' },
  { look: 'd1', key: '1', name: 'Everything that acts stands up' },
  { look: 'd2', key: '2', name: 'One raised button, the rest is text' },
  { look: 'd3', key: '3', name: 'Bars hold everything' },
];

const LINKS = ['Docs', 'About', 'Privacy', 'Contact'];

/** A link that acts: a raised pill in direction 1, words everywhere else. */
const link = (look: Look, label: string) => (look === 'd1' ? `<a class="mp-button s-compact" href="#">${label}</a>` : `<a href="#">${label}</a>`);

const header = (look: Look, surface: string, nav: string[]) => `<header class="mp-shell-header"><div class="mp-shell-inner">
  <div class="mp-shell-start"><a class="mp-lockup" href="#" aria-label="manifest.page">${mark}<span class="mp-wordmark">manifest<span class="mp-wordmark-tld">.page</span>${surface ? `<span class="mp-surface">${surface}</span>` : ''}</span></a></div>
  <div class="mp-shell-end">${nav.length ? `<nav class="mp-shell-nav" aria-label="Primary">${nav.map((label) => link(look, label)).join('')}</nav>` : ''}</div>
</div></header>`;

const footer = (look: Look) =>
  `<footer class="mp-shell-footer"><div class="mp-shell-inner"><nav class="mp-shell-links" aria-label="Site">${LINKS.map((label) => link(look, label)).join('')}</nav></div></footer>`;

const home = (look: Look) => `<div class="screen mp-app s-home">
${header(look, '', ['Docs', 'Studio'])}
<main class="s-main">
  <h1 class="s-h1">Publish a zine as a single link</h1>
  <p class="s-lead">Write in your browser. Sign with a passkey. Share one link.</p>
  <p class="s-actions"><a class="mp-button mp-button-primary" href="#">Open Studio</a></p>
</main>
${footer(look)}
</div>`;

const gate = (look: Look) => `<div class="screen mp-app s-gate">
${header(look, 'Studio', [])}
<main class="s-main">
  <form class="mp-gate-name" novalidate>
    <h1 class="mp-step-title"><label for="name-${look}">Name your publication</label></h1>
    ${
      look === 'd3'
        ? `<div class="s-well"><input class="mp-input" id="name-${look}" placeholder="Field Notes" autocomplete="off"><button type="submit" class="mp-button mp-button-primary">Continue</button></div>`
        : `<div class="mp-field"><input class="mp-input" id="name-${look}" placeholder="Field Notes" autocomplete="off"></div>
    <div class="mp-step-actions"><button type="submit" class="mp-button mp-button-primary">Continue</button></div>`
    }
  </form>
</main>
${footer(look)}
</div>`;

/** In directions 2 and 3 the editor's corners other than Publish are words and icons with no depth; in 3 Publish is too, inside the bar. */
const editor = (look: Look) => {
  const flat = look === 'd2' || look === 'd3' ? ' s-flat' : '';
  const publishFlat = look === 'd3' ? ' s-flat' : '';
  const tool = (icon: Parameters<typeof iconMarkup>[0], label: string) => `<button type="button" class="mp-tool" aria-label="${label}">${iconMarkup(icon)}</button>`;
  return `<div class="screen mp-app s-editor">
<header class="mp-shell-header" data-bare data-back><div class="mp-shell-inner">
  <div class="mp-shell-start mp-corner-start"><button type="button" class="mp-corner-button${flat}" aria-label="Home">${iconMarkup('home')}</button></div>
  <div class="mp-shell-end mp-corner-end"><button type="button" class="mp-corner-control${flat}" aria-label="Mode: Writing">${iconMarkup('write')}<span>Writing</span>${iconMarkup('caret')}</button><button type="button" class="mp-corner-control mp-corner-primary${publishFlat}">Publish</button></div>
</div></header>
<main class="s-write">
  <h1 class="mp-page-title">Last boat</h1>
  <p class="mp-page-byline">Field Notes</p>
  <div class="mp-prose"><p>The last boat left at six. We watched it go from the wall.</p></div>
</main>
<div class="mp-pill-dock"><div class="mp-pill" role="toolbar" aria-label="Formatting">
  ${tool('text-style', 'Text style')}<span class="mp-pill-divider" aria-hidden="true"></span>${tool('bold', 'Bold')}${tool('italic', 'Italic')}${tool('link', 'Link')}${tool('bullet-list', 'Bulleted list')}${tool('numbered-list', 'Numbered list')}${tool('image', 'Image')}<span class="mp-pill-divider" aria-hidden="true"></span>${tool('more', 'More')}
</div></div>
</div>`;
};

export const screens = DIRECTIONS.map(
  ({ look, key, name }) => `<section class="dir" data-look="${look}" aria-labelledby="d-${look}">
  <h3 class="name" id="d-${look}"><span class="key">${key}</span> ${name}</h3>
  ${home(look)}
  ${gate(look)}
  ${editor(look)}
</section>`,
).join('\n');
