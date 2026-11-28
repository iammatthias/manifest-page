/**
 * The lockup study's variants (owner, 2026-11-28: "i want to iterate on this lockup"; the wordmark, the
 * STUDIO label, and spacing and balance; the mark stays). Each variant is three one-line rules and the
 * CSS that draws them over the brand's own CSS. The CSS is scoped to `:root[data-variant="key"]`, which
 * outranks every brand rule it touches (`.mp-shell-header .mp-lockup` and the rest are two classes).
 * The first column, "now", has no CSS: it is the product as it is.
 *
 * The arch's geometry, from ARCH_PATH (viewBox 0 0 100 100, stroke 5): drawn from x 17.5 to 82.5 and
 * y 7.5 to 90.5. So at 24 px its box has 4.2 px empty at each side and 2.28 px under the foot, and the
 * drawn arch's middle is 49% down the box.
 */

/** Where a lockup stands: Studio (labelled), the reader (no label), the docs (how a label would read there). */
export const CONTEXTS = [
  { key: 'studio', name: 'Studio', surface: 'Studio' },
  { key: 'reader', name: 'Reader', surface: undefined },
  { key: 'docs', name: 'Docs', surface: 'Docs' },
] as const;

export type Key = 'now' | 'step' | 'weight' | 'light' | 'named' | 'serif' | 'serif-plain' | 'serif-dot' | 'serif-rule' | 'none' | 'room' | 'serif-named';

export interface Variant {
  key: Key;
  name: string;
  wordmark: string;
  label: string;
  spacing: string;
  /** What breaks a row of the README's language, if anything. */
  breaks?: string;
  css: string;
}

const SERIF = 'var(--mp-font-display)';
const BODY = 'var(--mp-font-body)';

/** One spacing step: the arch's empty sides trimmed, so the drawn arch starts where the column's text does and both gaps are 8 px as seen. */
const STEP = `
.mp-lockup { gap: var(--mp-space-2); }
.mp-lockup > .mp-mark { margin-inline: calc(-0.175 * var(--mp-mark)); }
.mp-surface { margin-inline-start: var(--mp-space-2); }`;

/*
 * The arch on the wordmark's baseline. A flex item's baseline, for the mark, is its box's foot (a margin
 * does not move it), so the box sits on the baseline and is moved down from there.
 */
/** The drawn foot on the baseline: 2.28 px under the box's foot. */
const FOOT = `
.mp-lockup { align-items: baseline; }
.mp-lockup > .mp-mark { translate: 0 calc(0.095 * var(--mp-mark)); }`;

/**
 * The drawn arch's middle at half the wordmark's cap height. The mark takes the wordmark's font so `cap`
 * is the wordmark's; the top margin gives back what the move takes, so the row is still centred on the words.
 */
const CAP = (family: string) => `
.mp-lockup { align-items: baseline; }
.mp-lockup > .mp-mark { font-family: ${family}; font-size: var(--mp-text-heading); translate: 0 calc(0.51 * var(--mp-mark) - 0.5cap); margin-block-start: calc(0.5cap - 0.51 * var(--mp-mark)); }`;

/** On a phone the label stays (today it is hidden under 480 px). Only where it fits: build.ts checks. */
const PHONE = `
.mp-shell-header .mp-surface { display: inline; }`;

const scope = (key: Key, css: string) =>
  css
    .trim()
    .split('\n')
    .map((line) => (/^[.@]/.test(line) ? `:root[data-variant="${key}"] ${line}` : line))
    .join('\n');

const RAW: Variant[] = [
  {
    key: 'now',
    name: 'Now',
    wordmark: 'System UI 500 at 20, tracked −0.02em; “.page” in muted ink.',
    label: 'STUDIO in 13 px caps, tracked 0.1em, muted, 8 px after; hidden under 480 px.',
    spacing: '12 px from the mark’s box to the word (16 px as seen, the arch’s sides are empty); the mark centred on the line.',
    css: '',
  },
  {
    key: 'step',
    name: 'Now, on one step',
    wordmark: 'As now.',
    label: 'As now, and kept on a phone.',
    spacing: 'One step, 8 px as seen, mark to word and word to label; the drawn arch starts at the column’s text; its foot on the baseline.',
    css: STEP + FOOT + PHONE,
  },
  {
    key: 'weight',
    name: 'Weight, not colour',
    wordmark: 'System UI: “manifest” at 650, “.page” at 400, both in ink.',
    label: 'As now (13 px caps, muted), kept on a phone.',
    spacing: 'One step; foot on the baseline.',
    css:
      STEP +
      FOOT +
      PHONE +
      `
.mp-wordmark { font-weight: 650; }
.mp-wordmark-tld { font-weight: 400; color: inherit; }`,
  },
  {
    key: 'light',
    name: 'Light and tight',
    wordmark: 'System UI 400, one ink, tracked −0.035em.',
    label: 'A dot, then “Studio” at 15 px 500 in muted ink.',
    spacing: 'One step; foot on the baseline.',
    breaks: 'Tracking −0.035em is new (the wordmark was −0.02em).',
    css:
      STEP +
      FOOT +
      PHONE +
      `
.mp-wordmark { font-weight: 400; letter-spacing: -0.035em; }
.mp-wordmark-tld { color: inherit; }
.mp-surface { font-size: var(--mp-text-small); font-weight: 500; text-transform: none; letter-spacing: 0; }
.mp-surface::before { content: '·'; margin-inline-end: var(--mp-space-2); }`,
  },
  {
    key: 'named',
    name: 'manifest.page Studio',
    wordmark: 'System UI 650; “.page” in muted ink.',
    label: '“Studio” at the wordmark’s size, 400, in ink: the second weight names the surface.',
    spacing: 'One step (8 px, a word space); foot on the baseline.',
    css:
      STEP +
      FOOT +
      PHONE +
      `
.mp-wordmark { font-weight: 650; }
.mp-surface { font-size: inherit; font-weight: 400; text-transform: none; letter-spacing: -0.02em; color: var(--mp-ink); }`,
  },
  {
    key: 'serif',
    name: 'Fraunces, weight split',
    wordmark: 'Fraunces: “manifest” at 650, “.page” at 400, both in ink, tracked −0.01em.',
    label: 'As now (13 px caps in System UI, muted), kept on a phone.',
    spacing: 'One step; foot on the baseline.',
    css:
      STEP +
      FOOT +
      PHONE +
      `
.mp-wordmark { font-family: ${SERIF}; font-weight: 650; letter-spacing: -0.01em; }
.mp-wordmark-tld { font-weight: 400; color: inherit; }
.mp-surface { font-family: ${BODY}; }`,
  },
  {
    key: 'serif-plain',
    name: 'Fraunces 500, today’s colours',
    wordmark: 'Fraunces 500, tracked −0.01em; “.page” in muted ink.',
    label: '“Studio” in Fraunces at the wordmark’s size, 400, muted; hidden under 480 px, as now (it does not fit beside the end bar).',
    spacing: 'One step; foot on the baseline.',
    css:
      STEP +
      FOOT +
      `
.mp-wordmark { font-family: ${SERIF}; font-weight: 500; letter-spacing: -0.01em; }
.mp-surface { font-family: ${SERIF}; font-size: inherit; font-weight: 400; text-transform: none; letter-spacing: -0.01em; }`,
  },
  {
    key: 'serif-dot',
    name: 'Fraunces bold, a dot',
    wordmark: 'Fraunces 650, one ink, tracked −0.02em.',
    label: 'A dot, then “Studio” in System UI at 15 px 500, muted; hidden under 480 px, as now (it does not fit beside the end bar).',
    spacing: 'One step; the arch’s middle on half the cap height.',
    css:
      STEP +
      CAP(SERIF) +
      `
.mp-wordmark { font-family: ${SERIF}; font-weight: 650; letter-spacing: -0.02em; }
.mp-wordmark-tld { color: inherit; }
.mp-surface { font-family: ${BODY}; font-size: var(--mp-text-small); font-weight: 500; text-transform: none; letter-spacing: 0; }
.mp-surface::before { content: '·'; margin-inline-end: var(--mp-space-2); }`,
  },
  {
    key: 'serif-rule',
    name: 'Fraunces 400, a rule',
    wordmark: 'Fraunces 400, one ink.',
    label: 'A 1 px rule as tall as the capitals, in the edge colour, then STUDIO in 13 px caps, muted; hidden under 480 px, as now (it does not fit beside the end bar).',
    spacing: '12 px as seen either side of the rule; the arch’s middle on half the cap height.',
    breaks: 'A line in the chrome (the README allows only a field’s edge): it needs a new row.',
    css:
      STEP +
      CAP(SERIF) +
      `
.mp-wordmark { font-family: ${SERIF}; font-weight: 400; letter-spacing: -0.01em; }
.mp-wordmark-tld { color: inherit; }
.mp-surface { font-family: ${BODY}; margin-inline-start: var(--mp-space-3); }
.mp-surface::before { content: ''; display: inline-block; width: 1px; height: 1cap; font-family: ${SERIF}; font-size: var(--mp-text-heading); background: var(--mp-edge); margin-inline-end: var(--mp-space-3); }`,
  },
  {
    key: 'none',
    name: 'No label',
    wordmark: 'As now.',
    label: 'None on any surface: Studio’s tab title, its controls and its pages say where you are.',
    spacing: 'One step; foot on the baseline.',
    css:
      STEP +
      FOOT +
      `
.mp-surface { display: none; }`,
  },
  {
    key: 'room',
    name: 'Even room',
    wordmark: 'As now.',
    label: '“Studio” at the wordmark’s size, 400, muted; hidden under 480 px, as now (it does not fit beside the end bar).',
    spacing: 'One step between the parts; 16 px (space-4) from the bar’s ends to the drawn arch and to the last letter, as much as above and below the arch.',
    breaks: 'The arch starts 6 px inside the column’s text, not on it.',
    css:
      STEP +
      FOOT +
      `
.mp-shell-header .mp-shell-start { padding-inline: calc(var(--mp-space-4) - 1px); }
.mp-surface { font-size: inherit; font-weight: 400; text-transform: none; letter-spacing: -0.02em; }`,
  },
  {
    key: 'serif-named',
    name: 'Fraunces name, body surface',
    wordmark: 'Fraunces 650, “.page” in muted ink, tracked −0.01em.',
    label: '“Studio” in System UI at the wordmark’s size, 400, muted; hidden under 480 px, as now (it does not fit beside the end bar).',
    spacing: 'One step; foot on the baseline.',
    css:
      STEP +
      FOOT +
      `
.mp-wordmark { font-family: ${SERIF}; font-weight: 650; letter-spacing: -0.01em; }
.mp-surface { font-family: ${BODY}; font-size: inherit; font-weight: 400; text-transform: none; letter-spacing: -0.02em; }`,
  },
];

export const VARIANTS: Variant[] = RAW.map((v) => ({ ...v, css: v.css ? scope(v.key, v.css) : '' }));

/** Every option the brief names, and the variants that show it. build.ts fails if one is empty. */
export const COVERAGE: Array<[string, Key[]]> = [
  ['Wordmark: today’s', ['now', 'step', 'none', 'room']],
  ['Wordmark: Fraunces at one weight', ['serif-plain', 'serif-dot', 'serif-rule', 'serif-named']],
  ['Wordmark: Fraunces at two weights', ['serif']],
  ['Wordmark: the body face at a lighter weight', ['light']],
  ['Wordmark: “.page” by weight, not colour', ['weight', 'serif']],
  ['Wordmark: “.page” in the same ink', ['weight', 'light', 'serif', 'serif-dot', 'serif-rule']],
  ['Wordmark: tighter tracking', ['light', 'serif-dot']],
  ['Label: today’s small caps after', ['now', 'step', 'weight', 'serif']],
  ['Label: the wordmark’s size, second weight', ['named', 'serif-plain', 'room', 'serif-named']],
  ['Label: a divider (dot or rule) first', ['light', 'serif-dot', 'serif-rule']],
  ['Label: in muted ink', ['now', 'step', 'light', 'serif-plain', 'serif-dot', 'room', 'serif-named']],
  ['Label: dropped', ['none']],
  ['Spacing: both gaps one step', ['step', 'weight', 'light', 'named', 'serif', 'serif-plain', 'serif-dot', 'none', 'room', 'serif-named']],
  ['Spacing: the arch aligned to the type (foot on baseline, or middle on the cap height)', ['step', 'serif-dot', 'serif-rule']],
  ['Spacing: the lockup’s padding in its bar', ['step', 'room']],
];
