/**
 * Local reader preferences (MP-RDR-005, CONTENT.md MP-CNT-006). They change attributes and
 * CSSOM custom properties on the reader's own wrappers, never the rendered content nodes and
 * never the signed records, so verification and export are unaffected.
 */
import type { Branding as SignedBranding } from '@manifest/protocol';
import { applyPublicationLook } from '@manifest/brand';
import { parseBranding, READER_SIZE_PERCENT, resolveLook, type Branding, type ResolvedLook } from '@manifest/content/reader';

/** The reader's display choices: the only state the reading side keeps between visits. */
export type ReaderPreferences = { textScale: number; colorMode: 'publication' | 'light' | 'dark'; contrast: 'normal' | 'high' };

export const DEFAULT_READER_PREFERENCES: ReaderPreferences = { textScale: 100, colorMode: 'publication', contrast: 'normal' };

const DEFAULT_LOOK = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#1C1B18', publisherMark: true } as unknown as Branding;

/** Where the host keeps preferences between visits (apps/web uses localStorage). */
export type PreferencesStore = { load(): ReaderPreferences | null; save(preferences: ReaderPreferences): void };

/** Preferences from stored text, or null when the text is not exactly that shape. */
export function parsePreferences(text: string | null): ReaderPreferences | null {
  if (text === null) return null;
  try {
    const value = JSON.parse(text) as Partial<ReaderPreferences>;
    if (typeof value !== 'object' || value === null) return null;
    if (!['publication', 'light', 'dark'].includes(value.colorMode as string) || !['normal', 'high'].includes(value.contrast as string)) return null;
    if (typeof value.textScale !== 'number') return null;
    return { textScale: clampScale(value.textScale), colorMode: value.colorMode!, contrast: value.contrast! };
  } catch {
    return null;
  }
}

const PREFERENCES_KEY = 'manifest.display';

/** A store over Web Storage. Reads and writes that throw (private windows, blocked storage) keep the defaults. */
export function localPreferences(storage: Pick<Storage, 'getItem' | 'setItem'> | undefined): PreferencesStore {
  return {
    load() {
      try {
        return parsePreferences(storage?.getItem(PREFERENCES_KEY) ?? null);
      } catch {
        return null;
      }
    },
    save(preferences) {
      try {
        storage?.setItem(PREFERENCES_KEY, JSON.stringify(preferences));
      } catch {
        // The choice still applies to this page.
      }
    },
  };
}

export function clampScale(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_READER_PREFERENCES.textScale;
  return Math.min(READER_SIZE_PERCENT.max, Math.max(READER_SIZE_PERCENT.min, Math.round(value)));
}

/**
 * How an entry's branding is shown under the reader's preferences: on the publication's own ground,
 * or on its counterpart when the reader asked for the other scheme, with the accent in the shades
 * that read there. More contrast is a rule in the stylesheet, not a colour worked out here.
 */
export function presentation(branding: Pick<Branding, 'palette' | 'typeface' | 'layout' | 'accent'>, preferences: Pick<ReaderPreferences, 'colorMode'>): ResolvedLook {
  return resolveLook(branding, preferences.colorMode);
}

/**
 * Applies preferences to the reader root and to a publication sheet, if any. The look goes through the
 * brand's `applyPublicationLook` with the ground shown and the accent's shades on it; size and contrast
 * go through the CSSOM and an attribute on the sheet's wrapper, never the rendered content nodes.
 */
export function applyPreferences(root: HTMLElement, sheet: HTMLElement | null, branding: SignedBranding | null, preferences: ReaderPreferences) {
  root.setAttribute('data-color-mode', preferences.colorMode);
  root.setAttribute('data-contrast', preferences.contrast);
  if (sheet === null) return;
  sheet.style.setProperty('--pub-scale', String(clampScale(preferences.textScale) / 100));
  if (preferences.contrast === 'high') sheet.setAttribute('data-contrast', 'high');
  else sheet.removeAttribute('data-contrast');
  const parsed = branding === null ? null : parseBranding(branding);
  // A sheet whose branding does not parse keeps a plain default look rather than none.
  const look = parsed?.ok ? parsed.branding : DEFAULT_LOOK;
  applyPublicationLook(sheet, presentation(look, preferences));
}
