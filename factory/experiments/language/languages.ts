/**
 * The three languages: a name, the one idea, and the rules, in the same rows for each. Every one keeps
 * every ruling in factory/trail.md (100 px pills, borderless controls raised at rest and pushed in when
 * pressed, light from the top left, B's hover and press, one weight with a bolder primary label, no ring
 * on a field, bars). They differ in what the rulings leave open. lang-common.css holds what all three
 * share; lang-<key>.css holds each one's own rules, and these tables say what those files draw.
 */
export const ROWS = [
  { key: 'surfaces', label: 'Surfaces' },
  { key: 'shape', label: 'Shape' },
  { key: 'depth', label: 'Depth' },
  { key: 'lines', label: 'Lines' },
  { key: 'type', label: 'Type' },
  { key: 'icons', label: 'Icons' },
  { key: 'marks', label: 'Marks' },
  { key: 'colour', label: 'Colour' },
  { key: 'spacing', label: 'Spacing' },
  { key: 'motion', label: 'Motion' },
  { key: 'states', label: 'States' },
  { key: 'face', label: 'A publication' },
] as const;

type Row = (typeof ROWS)[number]['key'];

export interface Language {
  key: '1' | '2' | '3';
  name: string;
  idea: string;
  rules: Record<Row, string>;
}

/** What every number does the same way: the rulings, and the repairs that follow from them. */
export const COMMON = [
  'Your rulings, unchanged: 100 px pills; no line on a control; light from the top left; raised at rest, settling toward flat under the pointer, pushed in when pressed, the shadow moving with it; a primary differs only by a bolder label; no ring on a field; the header one raised bar, the footer one carved bar, a field and its button one carved bar, and the writing page’s Home, mode and Publish one floating bar.',
  'A sheet, a menu and the tool pill are the page’s own colour, lit as a bar is, never white. On white the light cannot show, so every field and button on a white sheet draws only its dark half: the grey smudges in the settings sheet.',
  'One shadow recipe for everything: the eight shadows a button already uses. Today a sheet, a dialog and the tool pill each draw their own.',
  'No line in the chrome. A menu’s separators, the tool pill’s dividers, the colour swatch’s ring and the border round a publication are gone; space does that work.',
  'A publication’s face is never framed by a card of ours: no border, no card inside a card.',
  'One arch size on a screen. The Menu control is an icon, not your arch; “Published with” is words; the ten preset samples carry no arch, since it is the same in each and its hills do not read at 16 px.',
  'One icon set at one stroke, at one size per kind of place.',
  'Three weights: 400, 500 for labels, 650 for a primary label and a heading.',
  'In the dark scheme a sheet’s scrim is black at half strength. Today’s scrim is the dark ground’s own colour and dims nothing.',
];

export const LANGUAGES: Language[] = [
  {
    key: '1',
    name: 'Grouped by space alone',
    idea: 'Depth only where you ruled it. Everything else is flat ground, grouped by space: the fewest colours, corners and sizes.',
    rules: {
      surfaces: 'One: the ground, for the page, the bars, a sheet, a menu and the tool pill. A scrim dims what lies behind a sheet.',
      shape: 'The pill for anything one line tall: controls, bars, fields, selects, menu items, a publication’s strip. 24 px for anything taller: a sheet’s top, a menu, a textarea, a preset, a publication’s card. A box set inside another takes the outer corner less the gap (16 px for a preset’s sample, 8 px in).',
      depth: 'Only where ruled, at +1 and -1, with the ruled hover (0.4) and focus (-2). A sheet, a menu and the tool pill are raised bars. A list, a group, a chip and a publication have none.',
      lines: 'None. Rows and groups are set apart by space; a menu’s separator is a gap.',
      type: 'Six sizes: 13 for labels and dates, 15 for controls and a sheet’s text, 17 for writing and a doc’s text, 20 for the wordmark, 22 for a sheet’s or step’s title, 32 for a page’s title (Fraunces). Weights 400, 500, 650.',
      icons: 'One size: 20 px at a 1.5 stroke, in a 44 px target, the check, the caret and a notice’s icon included.',
      marks: 'One size, 28 px: the lockup and a publication’s strip and card.',
      colour: 'Ground and ink, ink-muted for dates and hints, gold only in the sun, danger and success always with an icon.',
      spacing: 'The kit’s eight steps (4, 8, 12, 16, 24, 32, 48, 64) and no other value; groups 32 apart.',
      motion: 'The ruled depth transition, 120 ms; a sheet or menu opens over 240 ms; none with reduced motion.',
      states: 'As ruled. A chosen preset is pushed in and shows its check. A row’s title and a menu item’s words are underlined under the pointer: no fill. Keyboard focus is one ring outside a control, never on a field.',
      face: 'Its own ground, unframed, with the language’s corners. In the preset row the sample fills its raised choice, 8 px in, its name under it.',
    },
  },
  {
    key: '2',
    name: 'Grouped in carved wells',
    idea: 'Bars hold everything, all the way: what acts or floats stands up, every group is carved into the page, and nothing else draws a box or a line.',
    rules: {
      surfaces: 'One: the ground. Every part is raised out of it or carved into it.',
      shape: 'The pill for anything one line tall: controls, bars, fields, selects, chips, menu items, a publication’s strip. 20 px for anything taller: a well, a sheet’s top, a menu, a textarea, a preset, a publication’s card (12 px for a sample set 8 px inside a preset).',
      depth: 'The ruled places, plus a carved well (-1) under every group: the drafts, an entry list, the passkeys, the preset row. What a well holds is flat; a control in it stands, as a button stands in a field’s bar. A chip is a small carved pill. A sheet, a menu and the tool pill are raised bars.',
      lines: 'None. Wells divide; inside a well, rows are set apart by space.',
      type: 'Six sizes: 12 for labels in spaced capitals (a group’s, a field’s) and for dates, 15 for controls and text, 17 for writing and a doc’s text, 20 for the wordmark, 22 for titles, 30 for a page’s title (Fraunces). Weights 400, 500, 650.',
      icons: 'Two sizes: 18 px in a control, 16 px beside a line of text (a notice, a menu item, a choice’s check, the caret); both at a 1.5 stroke.',
      marks: 'One size, 24 px: the lockup and a publication’s strip and card.',
      colour: 'Ground and ink, ink-muted for labels and dates, gold only in the sun, danger and success with an icon.',
      spacing: 'The kit’s eight steps and no other value; a well pads its rows by 12, groups are 24 apart.',
      motion: 'The ruled depth transition, 120 ms; a sheet or menu opens over 240 ms; none with reduced motion.',
      states: 'As ruled. A chosen preset is pushed into its well. A row’s title and a menu item’s words are underlined under the pointer. Keyboard focus is one ring, never on a field.',
      face: 'Its own ground, unframed, 20 px corners, beside its well (the strip) or inside the sheet (the card). In the preset row each sample fills its raised choice.',
    },
  },
  {
    key: '3',
    name: 'Grouped on tinted panels',
    idea: 'Depth only where you ruled it. Groups sit on flat panels of a second, darker ground; the pill is for what you press, 12 px for every other box.',
    rules: {
      surfaces: 'Two: the ground, and the sunken ground as a flat panel under each group (the drafts, an entry list, the passkeys, the preset row). A sheet, a menu and the tool pill are the ground. A control on a panel takes the panel’s colour, so its light still shows.',
      shape: 'The pill for what you press (and the ruled bars and menu items). 12 px for every other box: a field, a panel, a sheet’s top, a menu, a textarea, a preset, a publication (4 px for a sample set 8 px inside a preset).',
      depth: 'Only where ruled, at +1 and -1, with the ruled hover and focus. A sheet, a menu and the tool pill are raised bars. Panels, lists, chips and publications are flat: the tint groups them.',
      lines: 'None. Panels divide; inside a panel, rows are set apart by space.',
      type: 'Five sizes: 13 for labels and dates, 15 for controls and text, 17 for writing and a doc’s text, 20 for titles and the wordmark, 28 for a page’s title (Fraunces). Weights 400, 500, 650.',
      icons: 'One size: 20 px at a 1.5 stroke, everywhere.',
      marks: 'One size, 24 px: the lockup and a publication’s strip and card.',
      colour: 'Ground, the sunken panel, ink, ink-muted, gold only in the sun, danger and success with an icon.',
      spacing: 'The kit’s eight steps and no other value; a panel pads its rows by 16, groups are 32 apart.',
      motion: 'The ruled depth transition, 120 ms; a sheet or menu opens over 240 ms; none with reduced motion.',
      states: 'As ruled. A chosen preset is pushed in. A row’s title is underlined under the pointer; a menu item takes the panel’s ground. Keyboard focus is one ring, never on a field.',
      face: 'Its own ground, unframed, 12 px corners. In the preset row each sample fills its raised choice.',
    },
  },
];
