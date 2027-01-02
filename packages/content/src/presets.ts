/**
 * Presets: one named look per named ground, and Plain, black on white with the browser's own link blue. A preset is a shortcut in Studio that fills in
 * the ground, accent, type and layout; it is not signed and costs nothing in a link. Each accent is
 * 4.5:1 or more on its ground (test/colour.test.ts).
 */
import type { Accent, Layout, Palette, Typeface } from './branding';

export type Preset = { readonly name: string; readonly palette: Palette; readonly accent: Accent; readonly typeface: Typeface; readonly layout: Layout };

export const PRESETS: readonly Preset[] = [
  { name: 'Paper', palette: 'paper', accent: '#8C3B2E', typeface: 'serif', layout: 'column' },
  { name: 'Plain', palette: '#FFFFFF', accent: '#0000EE', typeface: 'sans', layout: 'column' },
  { name: 'Newsprint', palette: 'newsprint', accent: '#1F5FA8', typeface: 'gazette', layout: 'broadsheet' },
  { name: 'Almanac', palette: 'wheat', accent: '#75560A', typeface: 'book', layout: 'chapbook' },
  { name: 'Field notes', palette: 'sage', accent: '#2F5D3F', typeface: 'mono', layout: 'card' },
  { name: 'Bulletin', palette: 'mist', accent: '#1F5FA8', typeface: 'sans', layout: 'margin' },
  { name: 'Letter', palette: 'clay', accent: '#753A66', typeface: 'display', layout: 'letter' },
  { name: 'Night', palette: 'night', accent: '#D4A012', typeface: 'serif', layout: 'column' },
  { name: 'Dusk', palette: 'dusk', accent: '#D4A012', typeface: 'display', layout: 'cover' },
  { name: 'Deep', palette: 'deep', accent: '#8FBAEA', typeface: 'mono', layout: 'column' },
  { name: 'Ember', palette: 'ember', accent: '#EDA089', typeface: 'book', layout: 'folio' },
];
