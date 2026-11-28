// A publication's branding as the brand kit's `publication` part draws it.
import { NEUTRAL_LOOK, seedFromIdentity, type PublicationLook } from '@manifest/brand';
import { parseBranding, resolveLook, type GroundName, type InertNode, type Layout, type Typeface } from '@manifest/content/reader';
import { decodeBase64Url } from '@manifest/protocol';
import { brandingOf, type LookChoice } from './start';

/**
 * The look of a stored or chosen branding, on its own ground. Takes the stored record's branding too,
 * whose values are typed as plain strings; one that does not parse draws as the neutral sheet.
 */
export function lookOf(stored: { palette: string; typeface: string; layout: string; accent: string }): PublicationLook {
  const parsed = parseBranding({ version: 1, publisherMark: true, ...stored });
  return parsed.ok ? resolveLook(parsed.branding) : NEUTRAL_LOOK;
}

export const lookOfChoice = (choice: LookChoice): PublicationLook => resolveLook(brandingOf(choice));

/**
 * The seed of a publication's mark, from its publication id, as the publication's page seeds it
 * (`publicationMark` in @manifest/reader), so each publication of one publisher has its own hills.
 */
export const publicationSeed = (publicationId: string) => seedFromIdentity(decodeBase64Url(publicationId));

/**
 * What the look chooser shows when the writer has no text to show a look with: a title, a paragraph,
 * a heading and a second paragraph, enough for a layout's own marks (a drop cap, a margin heading, a rule).
 */
const sampleText = (tag: 'p' | 'h2', value: string): InertNode => ({ type: 'element', tag, attrs: {}, children: [{ type: 'text', value }] });
export const SAMPLE_ENTRY: { readonly title: string; readonly nodes: readonly InertNode[] } = {
  title: 'Notes from the river path',
  nodes: [
    sampleText('p', 'We walked to the river and back. The water was high after the rain, and someone had left a red chair on the bank, facing the far side.'),
    sampleText('h2', 'What we took'),
    sampleText('p', 'A flask of tea and the small camera.'),
  ],
};

export const PALETTE_NAMES = { paper: 'Paper', newsprint: 'Newsprint', wheat: 'Wheat', sage: 'Sage', mist: 'Mist', clay: 'Clay', night: 'Night', dusk: 'Dusk', deep: 'Deep', ember: 'Ember' } as const satisfies Record<GroundName, string>;
export const TYPEFACE_NAMES = { serif: 'Serif', sans: 'Sans', mono: 'Mono', display: 'Display', book: 'Book', gazette: 'Gazette' } as const satisfies Record<Typeface, string>;
export const LAYOUT_NAMES = { column: 'Column', folio: 'Folio', broadsheet: 'Broadsheet', margin: 'Margin', cover: 'Cover', chapbook: 'Chapbook', card: 'Card', letter: 'Letter' } as const satisfies Record<Layout, string>;
