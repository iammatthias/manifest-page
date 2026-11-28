/**
 * The ten screens, as the product writes them, for one language. The markup is the product's own (the
 * Astro and Svelte templates it names) with its copy; the screens are drawings in a phone frame, so a
 * dialog is drawn open with a scrim and a menu is drawn open under its control. The few places where a
 * language changes markup as well as style are `MARKUP` below; everything else is the same markup.
 */
import { ARCH_PATH, BRAND_SEED, hillPath, iconMarkup, type IconName } from '../../../packages/brand/src/index';
import { resolveLook } from '../../../packages/content/src/look';
import { PRESETS, type Preset } from '../../../packages/content/src/presets';

export type Lang = 'now' | '1' | '2' | '3';

/** Where a language's markup differs from the product's. Each is a repair every language makes. */
export const MARKUP = {
  /** Studio's Menu control: the publisher's arch at 28 px today, the Menu icon in every language. */
  accountArch: (lang: Lang) => lang === 'now',
  /** "Published with manifest.page": a 14 px arch and the words today, the words alone in every language. */
  publishedWithMark: (lang: Lang) => lang === 'now',
  /** The ten preset samples: each repeats the publication's arch at 16 px today; none does in a language. */
  miniMark: (lang: Lang) => lang === 'now',
} as const;

const PUBLICATION_SEED = 4242;
const PUBLISHER_SEED = 99;

const icon = (name: IconName) => iconMarkup(name);

export const mark = (seed: number, size: number) =>
  `<svg class="mp-mark" width="${size}" height="${size}" viewBox="0 0 100 100" fill="none" aria-hidden="true"><path class="mp-mark-frame" d="${ARCH_PATH}" stroke-width="5"></path><path class="mp-mark-hills" d="${hillPath(seed)}"></path><circle class="mp-mark-sun" cx="50" cy="46" r="10"></circle></svg>`;

const esc = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

// ---------- a publication's face: the product's publication.css, its look applied as applyPublicationLook does ----------

const FIELD_NOTES = PRESETS[0]!; // Paper: paper ground, serif, column, #8C3B2E

/** The attributes applyPublicationLook() sets, written into the markup (the study page allows a style attribute). */
function lookAttributes(preset: Preset): string {
  const look = resolveLook({ palette: preset.palette, typeface: preset.typeface, layout: preset.layout, accent: preset.accent });
  const vars: Record<string, string> = {
    '--look-bg': look.ground.background,
    '--look-fg': look.ground.foreground,
    '--look-muted': look.ground.muted,
    '--look-border': look.ground.border,
    '--look-accent': look.accent.text,
    '--look-mark': look.accent.mark,
    '--look-fill': look.accent.fill,
    '--look-on-fill': look.accent.onFill,
  };
  const style = Object.entries(vars).map(([k, v]) => `${k}:${v}`).join(';');
  return `data-palette="${look.ground.name ?? 'own'}" data-theme="${look.ground.scheme}" data-typeface="${look.typeface}" data-layout="${look.layout}" style="${style}"`;
}

const SAMPLE = {
  title: 'Notes from the river path',
  body: '<p>We walked to the river and back. The water was high after the rain, and someone had left a red chair on the bank, facing the far side.</p><h2>What we took</h2><p>A flask of tea and the small camera.</p>',
};
const LAST_BOAT = {
  title: 'Last boat',
  body: '<p>The last boat left at six. We watched it go from the wall.</p>',
};

/** EditionCard.svelte: the card after publishing, and a sample in the look chooser (mini). */
function editionCard(preset: Preset, { title, body }: { title: string; body: string }, options: { mini?: boolean; number?: number; date?: string; withMark: boolean }) {
  const dateline =
    !options.mini && options.number !== undefined
      ? `<p class="mp-pub-dateline"><span class="mp-pub-number"><span>No.</span> <span>${options.number}</span></span><span class="mp-pub-dot" aria-hidden="true">·</span><time>${options.date}</time></p>`
      : '';
  return `<article class="mp-pub" data-size="card"${options.mini ? ' data-mini aria-hidden="true"' : ` aria-label="${esc(title)}, in Field Notes"`} ${lookAttributes(preset)} data-short>
  <div class="mp-pub-page"><header class="mp-pub-head"><div class="mp-pub-masthead">${options.withMark ? mark(PUBLICATION_SEED, options.mini ? 16 : 28) : ''}<p class="mp-pub-name">Field Notes</p></div>${dateline}<h2 class="mp-pub-title">${esc(title)}</h2></header><div class="mp-pub-body" inert>${body}</div></div>
</article>`;
}

// ---------- the shared header and footer (shell.css) ----------

const lockup = (surface?: string) =>
  `<a class="mp-lockup" href="#" aria-label="manifest.page">${mark(BRAND_SEED, 36)}<span class="mp-wordmark">manifest<span class="mp-wordmark-tld">.page</span>${surface ? `<span class="mp-surface">${surface}</span>` : ''}</span></a>`;

const siteHeader = () => `<header class="mp-shell-header"><div class="mp-shell-inner">
  <div class="mp-shell-start">${lockup()}</div>
  <div class="mp-shell-end"><nav class="mp-shell-nav" aria-label="Primary"><a href="#">Docs</a><a href="#">Studio</a></nav></div>
</div></header>`;

const footer = () =>
  `<footer class="mp-shell-footer"><div class="mp-shell-inner"><nav class="mp-shell-links" aria-label="Site"><a href="#">Docs</a><a href="#">About</a><a href="#">Privacy</a><a href="#">Contact</a></nav></div></footer>`;

/** StudioHeader.svelte with Home.svelte's controls: New draft, and the Menu control. */
const studioHeader = (lang: Lang, controls: boolean) => `<header class="mp-shell-header"><div class="mp-shell-inner">
  <div class="mp-shell-start">${lockup('Studio')}</div>
  <div class="mp-shell-end mp-corner-end">${
    controls
      ? `<button type="button" class="mp-corner-control mp-corner-primary" aria-label="New draft">${icon('write')}<span class="mp-wide-only">New draft</span></button><button type="button" class="mp-corner-button" aria-label="Menu" data-tip="Menu">${MARKUP.accountArch(lang) ? mark(PUBLISHER_SEED, 28) : icon('menu')}</button>`
      : ''
  }</div>
</div></header>`;

// ---------- 1. public home (DocPage.astro, home.md) ----------

const publicHome = () => `<div class="screen mp-app mp-shell-page" data-site>
${siteHeader()}
<main class="mp-shell-inner mp-shell-main"><article class="doc home">
  <h1>Publish a zine as a single link</h1>
  <p class="doc-lead">Write in your browser. Sign with a passkey. Share one link.</p>
  <ul class="doc-actions"><li><a class="mp-button mp-button-primary" href="#">Open Studio</a></li></ul>
  <div class="prose"></div>
</article></main>
${footer()}
</div>`;

// ---------- 2. a docs page (DocPage.astro, publish.md) ----------

const docsPage = () => `<div class="screen mp-app mp-shell-page" data-site>
${siteHeader()}
<main class="mp-shell-inner mp-shell-main"><div class="doc-layout">
  <details class="doc-menu"><summary>All docs</summary><nav aria-label="All documentation"><ul class="doc-groups"><li><a href="#">Publish an entry</a></li><li><a href="#">Passkeys</a></li></ul></nav></details>
  <article class="doc">
    <p class="doc-crumb"><a href="#">Docs</a><span aria-hidden="true">/</span><a href="#">Guides</a></p>
    <h1>Publish an entry</h1>
    <p class="doc-lead">Make a passkey, write a draft, publish it, share the link, and correct or delete it later.</p>
    <ul class="doc-actions"><li><a class="mp-button mp-button-primary" href="#">Open Studio</a></li></ul>
    <div class="prose">
      <p>You need a device that can make a passkey: a phone, a computer with a fingerprint reader or a PIN, or a password manager.</p>
      <h2>Start</h2>
      <ol><li>Open Studio at <code>studio.manifest.page</code>.</li><li>Select <strong>Create a passkey</strong>, then confirm on your device.</li><li>Enter a name for your publication, then select <strong>Continue</strong>. Studio opens your first draft.</li></ol>
      <p>To choose the look before you publish, select <strong>Writing</strong>, then <strong>Look</strong>. To change the name, see <a href="#">Change or delete a publication</a>.</p>
    </div>
  </article>
</div></main>
${footer()}
</div>`;

// ---------- 3. Studio's first visit: name the publication (NamePublication.svelte) ----------

const naming = (lang: Lang) => `<div class="screen mp-app mp-shell-page">
${studioHeader(lang, false)}
<main class="mp-page mp-gate"><form class="mp-gate-name" novalidate>
  <h1 class="mp-step-title"><label for="name-${lang}">Name your publication</label></h1>
  <div class="mp-field"><div class="mp-inline-form"><input class="mp-input" id="name-${lang}" placeholder="Field Notes" autocomplete="off" enterkeyhint="go"><button type="submit" class="mp-button mp-button-primary">Continue</button></div></div>
</form></main>
${footer()}
</div>`;

// ---------- 4. Studio home with a draft and a publication (Home.svelte, DraftRow, EditionRow) ----------

const studioHomeMain = (lang: Lang) => `<main class="mp-page mp-shelf">
  <h1 class="mp-visually-hidden">Studio</h1>
  <section class="mp-shelf-group" aria-labelledby="drafts-${lang}">
    <h2 class="mp-section-label" id="drafts-${lang}">Drafts</h2>
    <ul class="mp-list"><li class="mp-list-item"><a class="mp-list-row" href="#"><span class="mp-list-title">Untitled</span><span class="mp-list-meta">Nov 24, 2026</span></a><button type="button" class="mp-icon-button" aria-label="More for Untitled" data-tip="More">${icon('more')}</button></li></ul>
  </section>
  <section class="mp-shelf-group" aria-labelledby="pub-${lang}">
    <div class="mp-list-item">
      <h2 class="mp-pub" data-size="strip" id="pub-${lang}" ${lookAttributes(FIELD_NOTES)}><span class="mp-pub-masthead">${mark(PUBLICATION_SEED, 28)}<span class="mp-pub-name">Field Notes</span></span></h2>
      <button type="button" class="mp-icon-button" aria-label="Settings for Field Notes" data-tip="Settings">${icon('settings')}</button>
    </div>
    <ul class="mp-list mp-shelf-entries"><li class="mp-list-item"><span class="mp-list-row" role="presentation"><span class="mp-list-title">No. 1 · Last boat</span><span class="mp-list-meta"><span class="mp-chip">Just published</span> Today, 9:31 PM</span></span><button type="button" class="mp-icon-button" aria-label="Copy link to Last boat" data-tip="Copy link">${icon('copy')}</button><button type="button" class="mp-icon-button" aria-label="More for Last boat" data-tip="More">${icon('more')}</button></li></ul>
  </section>
  <p class="mp-shelf-end"><button type="button" class="mp-button mp-button-text">New publication</button></p>
</main>`;

const studioHome = (lang: Lang) => `<div class="screen mp-app mp-shell-page">
${studioHeader(lang, true)}
${studioHomeMain(lang)}
${footer()}
</div>`;

// ---------- 5 and 6. the writing page, its tool pill, and its mode menu ----------

const tool = (name: IconName, label: string, pressed = false) =>
  `<button type="button" class="mp-tool" aria-label="${label}" data-tip="${label}"${pressed ? ' aria-pressed="true"' : ' aria-pressed="false"'}>${icon(name)}</button>`;

const writing = (lang: Lang, menuOpen: boolean) => `<div class="screen mp-app">
<header class="mp-shell-header" data-bare data-back><div class="mp-shell-inner">
  <div class="mp-shell-start mp-corner-start"><button type="button" class="mp-corner-button" aria-label="Home" data-tip="Home">${icon('home')}</button></div>
  <div class="mp-shell-end mp-corner-end"><button type="button" class="mp-corner-control s-anchor-mode" aria-label="Mode: Writing" aria-haspopup="menu" aria-expanded="${menuOpen}">${icon('write')}<span>Writing</span>${icon('caret')}</button><button type="button" class="mp-corner-control mp-corner-primary">Publish</button></div>
</div></header>
${
  menuOpen
    ? `<div class="mp-menu s-menu-mode" role="menu" aria-label="Mode">
  <button type="button" class="mp-menu-item" role="menuitemradio" aria-checked="true">${icon('check')}Writing</button>
  <button type="button" class="mp-menu-item" role="menuitemradio" aria-checked="false">${icon('check')}Preview</button>
  <button type="button" class="mp-menu-item" role="menuitemradio" aria-checked="false">${icon('check')}Markdown</button>
  <hr class="mp-menu-separator">
  <button type="button" class="mp-menu-item" role="menuitem">${icon('settings')}Look</button>
</div>`
    : ''
}
<main class="mp-page" data-save>
  <textarea class="mp-title-field" rows="1" aria-label="Title">Last boat</textarea>
  <p class="mp-page-byline">Field Notes</p>
  <div class="mp-prose" contenteditable="true" aria-label="Writing"><p>The last boat left at six. We watched it go from the wall.</p><p>Nobody waved. The gulls followed it as far as the buoy and came back.</p></div>
</main>
<div class="mp-pill-dock"><div class="mp-pill" role="toolbar" aria-label="Formatting">
  ${tool('text-style', 'Text style')}<span class="mp-pill-divider" aria-hidden="true"></span>${tool('bold', 'Bold')}${tool('italic', 'Italic')}${tool('link', 'Link')}${tool('bullet-list', 'Bulleted list')}${tool('numbered-list', 'Numbered list')}${tool('image', 'Image')}<span class="mp-pill-divider" aria-hidden="true"></span>${tool('more', 'More')}
</div></div>
</div>`;

// ---------- 7. the Publish sheet (PublishDialog.svelte, ready) ----------

const expiry = (id: string) => `<div class="mp-field"><label class="mp-label" for="${id}">Expires</label><select class="mp-input" id="${id}"><option>Never</option><option>After 1 day</option><option>After 1 week</option><option>After 1 month</option><option>After 1 year</option></select></div>`;

const publishSheet = (lang: Lang) => `<div class="screen mp-app" data-sheet>
${writing(lang, false).replace(/^<div class="screen mp-app">|<\/div>$/g, '')}
<div class="s-scrim" aria-hidden="true"></div>
<dialog class="mp-dialog" open aria-labelledby="publish-${lang}">
  <button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close">${icon('close')}</button>
  <h2 class="mp-dialog-title" id="publish-${lang}">Publish</h2>
  <div class="mp-dialog-body">
    ${editionCard(FIELD_NOTES, LAST_BOAT, { number: 1, date: 'November 24, 2026', withMark: true })}
    <p><button type="button" class="mp-button mp-button-text">Change look</button></p>
    ${expiry(`publish-expires-${lang}`)}
    <p>It cannot be changed after it is signed.</p>
    <details class="mp-disclosure"><summary>${icon('caret')}Details</summary><p class="mp-hint">Field Notes · No. 1 · 1 KB</p></details>
  </div>
  <div class="mp-dialog-actions"><button type="button" class="mp-button">Cancel</button><button type="button" class="mp-button mp-button-primary">Sign and publish</button></div>
</dialog>
</div>`;

// ---------- 8. publication settings with the look chooser (SettingsDialog.svelte, LookChooser.svelte) ----------

const settingsSheet = (lang: Lang) => `<div class="screen mp-app mp-shell-page" data-sheet>
${studioHeader(lang, true)}
${studioHomeMain(lang).replace(/id="(drafts|pub)-/g, 'id="$1-behind-').replace(/aria-labelledby="(drafts|pub)-/g, 'aria-labelledby="$1-behind-')}
<div class="s-scrim" aria-hidden="true"></div>
<dialog class="mp-dialog" open aria-labelledby="settings-${lang}">
  <button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close">${icon('close')}</button>
  <form novalidate>
    <h2 class="mp-dialog-title" id="settings-${lang}">Field Notes</h2>
    <div class="mp-dialog-body">
      <div class="mp-field"><label class="mp-label" for="set-name-${lang}">Name</label><input class="mp-input" id="set-name-${lang}" value="Field Notes" autocomplete="off"></div>
      <div class="mp-field"><label class="mp-label" for="set-desc-${lang}">Description</label><textarea class="mp-input" id="set-desc-${lang}" rows="2"></textarea></div>
      ${expiry(`set-expires-${lang}`)}
      <div class="mp-stack s-look">
        <fieldset class="mp-choices presets"><legend>Preset</legend>
          ${PRESETS.map(
            (preset, index) =>
              `<label class="mp-choice"><input type="radio" name="preset-${lang}" value="${preset.palette}"${index === 0 ? ' checked' : ''}>${editionCard(preset, SAMPLE, { mini: true, withMark: MARKUP.miniMark(lang) })}<span class="mp-choice-label">${icon('check')}${preset.name}</span></label>`,
          ).join('\n          ')}
        </fieldset>
        <div class="preview">${editionCard(FIELD_NOTES, SAMPLE, { number: 2, date: 'November 25, 2026', withMark: true })}</div>
        <div class="fields">
          <div class="mp-field"><label class="mp-label" for="set-layout-${lang}">Layout</label><select class="mp-input" id="set-layout-${lang}"><option>Column</option><option>Folio</option><option>Broadsheet</option><option>Margin</option><option>Cover</option><option>Chapbook</option><option>Card</option><option>Letter</option></select></div>
          <div class="mp-field"><label class="mp-label" for="set-type-${lang}">Type</label><select class="mp-input" id="set-type-${lang}"><option>Serif</option><option>Sans</option><option>Mono</option><option>Display</option><option>Book</option><option>Gazette</option></select></div>
          <div class="mp-field"><label class="mp-label" for="set-accent-${lang}">Accent</label><div class="mp-inline-form colour"><input type="color" aria-label="Accent color" value="#8c3b2e"><input class="mp-input mp-mono" id="set-accent-${lang}" value="#8C3B2E" maxlength="7" autocomplete="off" spellcheck="false"></div></div>
        </div>
      </div>
      <p><button type="button" class="mp-button mp-button-text mp-button-danger">Delete publication</button></p>
    </div>
    <div class="mp-dialog-actions"><button type="button" class="mp-button">Cancel</button><button type="submit" class="mp-button mp-button-primary">Save</button></div>
  </form>
</dialog>
</div>`;

// ---------- 9. Passkeys (PasskeysDialog.svelte) ----------

const passkeys = (lang: Lang) => `<div class="screen mp-app mp-shell-page" data-sheet>
${studioHeader(lang, true)}
${studioHomeMain(lang).replace(/id="(drafts|pub)-/g, 'id="$1-keys-').replace(/aria-labelledby="(drafts|pub)-/g, 'aria-labelledby="$1-keys-')}
<div class="s-scrim" aria-hidden="true"></div>
<dialog class="mp-dialog" open aria-labelledby="keys-${lang}">
  <button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close">${icon('close')}</button>
  <h2 class="mp-dialog-title" id="keys-${lang}">Passkeys</h2>
  <div class="mp-dialog-body">
    <ul class="mp-list"><li class="mp-list-item"><span class="mp-list-row" role="presentation"><span class="mp-list-title mp-list-title-whole">This browser</span><span class="mp-list-meta">Added Nov 24, 2026</span></span></li></ul>
    <p class="mp-hint">Add a second passkey as a spare.</p>
  </div>
  <div class="mp-dialog-actions"><button type="button" class="mp-button mp-button-primary">Add a passkey</button></div>
</dialog>
</div>`;

// ---------- 10. a reader's entry page with its More menu (packages/reader page/edition.ts, actions.ts) ----------

const readerEntry = (lang: Lang) => `<div class="screen mp-app mr-page">
<div data-reader data-reader-state="entry"><div class="mr-frame"><div class="mr-main">
<article class="mp-pub mr-sheet" aria-labelledby="entry-${lang}" ${lookAttributes(FIELD_NOTES)} data-short>
  <div class="mp-pub-page">
    <header class="mp-pub-head"><div class="mp-pub-masthead mr-masthead"><a class="mp-pub-home" href="#" aria-label="manifest.page home">${mark(PUBLICATION_SEED, 24)}</a><p class="mp-pub-name">Field Notes</p></div><p class="mp-pub-dateline"><span class="mp-pub-number"><span>No.</span> <span>1</span></span><span class="mp-pub-dot" aria-hidden="true">·</span><time>November 24, 2026</time></p><h1 class="mp-pub-title mr-title" id="entry-${lang}">Last boat</h1></header>
    <div class="mp-pub-body mr-body"><p>The last boat left at six. We watched it go from the wall.</p><p>Nobody waved. The gulls followed it as far as the buoy and came back, one by one, to the posts of the old pier.</p></div>
    <footer class="mp-pub-closing"><span class="mp-pub-signature mr-verdict">${icon('check')}<span>Signature valid</span><span aria-hidden="true">·</span><button type="button" class="mr-fingerprint" aria-haspopup="dialog">f22a 8d45 2071</button></span></footer>
  </div>
  <footer class="mp-pub-footer"><p class="mp-published-with">${MARKUP.publishedWithMark(lang) ? mark(BRAND_SEED, 14) : ''}Published with <a href="#">manifest.page</a></p></footer>
</article>
</div>
<div class="mp-corner-end mr-actions"><button type="button" class="mp-corner-button s-anchor-more" aria-label="More" aria-expanded="true">${icon('more')}</button></div>
</div></div>
<div class="mp-menu s-menu-more" role="menu" aria-label="More">
  <button type="button" class="mp-menu-item" role="menuitem">${icon('link')}Copy link</button>
  <button type="button" class="mp-menu-item" role="menuitem">${icon('download')}Download file</button>
  <a class="mp-menu-item" role="menuitem" href="#">${icon('print')}Print</a>
  <button type="button" class="mp-menu-item" role="menuitem">${icon('settings')}Display</button>
</div>
</div>`;

export const SCREENS: Array<{ key: string; name: string; draw: (lang: Lang) => string }> = [
  { key: 'home', name: 'Home', draw: publicHome },
  { key: 'docs', name: 'A docs page', draw: docsPage },
  { key: 'naming', name: 'Studio, first visit', draw: naming },
  { key: 'studio', name: 'Studio home', draw: studioHome },
  { key: 'writing', name: 'Writing', draw: (lang) => writing(lang, false) },
  { key: 'mode', name: 'Writing menu', draw: (lang) => writing(lang, true) },
  { key: 'publish', name: 'Publish', draw: publishSheet },
  { key: 'settings', name: 'Publication settings', draw: settingsSheet },
  { key: 'passkeys', name: 'Passkeys', draw: passkeys },
  { key: 'reader', name: 'An entry, More open', draw: readerEntry },
];
