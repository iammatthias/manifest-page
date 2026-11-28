/**
 * The public face of a publication (publication.css): Preview, the published card and the reader page.
 * The look is the publication's branding (CONTENT.md MP-CNT-006 as widened by DESIGN.md section 28).
 * Its colours are worked out by @manifest/content (resolveLook) for the ground in front of the
 * reader and passed in here; this helper only applies them.
 */
export const PALETTES = ['paper', 'night', 'newsprint', 'wheat', 'sage', 'mist', 'clay', 'dusk', 'deep', 'ember'] as const;
export const TYPEFACES = ['serif', 'sans', 'mono', 'display', 'book', 'gazette'] as const;
export const LAYOUTS = ['column', 'folio', 'broadsheet', 'margin', 'cover', 'chapbook', 'card', 'letter'] as const;

type Colour = string;

export type PublicationLook = {
  /** The ground shown. `name` is a catalog name, or null for a ground that is its own colour. */
  ground: { name: (typeof PALETTES)[number] | null; scheme: 'light' | 'dark'; background: Colour; foreground: Colour; muted: Colour; border: Colour };
  typeface: (typeof TYPEFACES)[number];
  layout: (typeof LAYOUTS)[number];
  /** The accent as each use shows it on this ground, or null for a sheet with no accent. */
  accent: { text: Colour; mark: Colour; fill: Colour; onFill: Colour } | null;
};

/** A sheet with no publication behind it: paper, serif, column, no accent. */
export const NEUTRAL_LOOK: PublicationLook = {
  ground: { name: 'paper', scheme: 'light', background: '#F4F0E6', foreground: '#1C1B18', muted: '#56534C', border: '#9D9789' },
  typeface: 'serif',
  layout: 'column',
  accent: null,
};

const COLOUR = /^#[0-9A-F]{6}$/;

/**
 * The scheme of each named ground. It goes on the sheet as data-theme, so kit parts inside a publication
 * (a focus ring, a Details disclosure in the signature slot) take colors that read on that ground.
 */
export const PALETTE_SCHEME = {
  paper: 'light', night: 'dark', newsprint: 'light', wheat: 'light', sage: 'light', mist: 'light', clay: 'light', dusk: 'dark', deep: 'dark', ember: 'dark',
} as const satisfies Record<(typeof PALETTES)[number], 'light' | 'dark'>;

/** Only the colours change: for a colour being dragged, when the sheet's attributes already stand. */
export function applyPublicationColours(element: HTMLElement, look: Pick<PublicationLook, 'ground' | 'accent'>): void {
  const set = (name: string, value: Colour | undefined) => {
    if (value !== undefined && COLOUR.test(value)) element.style.setProperty(name, value);
    else element.style.removeProperty(name);
  };
  set('--look-bg', look.ground.background);
  set('--look-fg', look.ground.foreground);
  set('--look-muted', look.ground.muted);
  set('--look-border', look.ground.border);
  set('--look-accent', look.accent?.text);
  set('--look-mark', look.accent?.mark);
  set('--look-fill', look.accent?.fill);
  set('--look-on-fill', look.accent?.onFill);
}

/** Applies a look to an element with class mp-pub. Colours enter through the CSSOM only. */
export function applyPublicationLook(element: HTMLElement, look: PublicationLook): void {
  element.setAttribute('data-palette', look.ground.name ?? 'own');
  element.setAttribute('data-theme', look.ground.scheme);
  element.setAttribute('data-typeface', look.typeface);
  element.setAttribute('data-layout', look.layout);
  applyPublicationColours(element, look);
}

/** A title longer than this is set smaller by the stylesheet (data-title="long"). */
const LONG_TITLE = 60;
/** An entry shorter than this never splits into two columns: two columns of three lines are two stubs. */
const SHORT_ENTRY_WORDS = 120;
/** A run of text longer than this stays in one column, so nobody scrolls down one column and back up the next. */
const LONG_RUN_WORDS = 350;

const words = (node: Node) => (node.textContent ?? '').split(/\s+/).filter(Boolean).length;

/**
 * What the stylesheet cannot count for itself, set on a sheet once its title and body are in place:
 * a long title, a short entry, and for a layout set in `runs` (broadsheet) the body's blocks grouped
 * between headings. Engines disagree about a block that spans columns, so nothing spans: each heading
 * stays where it was and the blocks between two headings move, in order, into one `div.mp-pub-run`,
 * which the stylesheet sets in columns of its own. Calling it again for another layout undoes the grouping.
 */
export function arrangeSheet(sheet: HTMLElement, body: HTMLElement | null, { title, runs }: { title: string; runs: boolean }): void {
  sheet.toggleAttribute('data-title', false);
  if (title.length > LONG_TITLE) sheet.setAttribute('data-title', 'long');
  sheet.toggleAttribute('data-short', body !== null && words(body) < SHORT_ENTRY_WORDS);
  if (body === null) return;
  for (const made of [...body.children]) {
    if (!made.classList.contains('mp-pub-run')) continue;
    made.replaceWith(...made.childNodes);
  }
  if (!runs) return;
  let run: HTMLElement | null = null;
  for (const block of [...body.childNodes]) {
    if (block.nodeType === 3 && !/\S/.test(block.textContent ?? '')) continue;
    if (block.nodeType === 1 && /^H[1-6]$/.test((block as Element).tagName)) {
      run = null;
      continue;
    }
    if (run === null) {
      run = body.ownerDocument.createElement('div');
      run.setAttribute('class', 'mp-pub-run');
      body.insertBefore(run, block);
    }
    run.appendChild(block);
    if (words(run) > LONG_RUN_WORDS) run.setAttribute('data-long', '');
  }
}
