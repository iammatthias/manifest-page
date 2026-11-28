/**
 * The three directions' rule sets, in the same rows for each, as the comparison page shows them. Each
 * row is what <key>.css draws. The owner's standing rulings hold in all three unless a row says
 * otherwise: bars fit what they hold; one treatment for every standing control; no focus ring on a
 * field (forced colors keep one); one icon size and stroke; type 13/15/17/20/28.
 */
import type { Column } from './overlay';

export const ROWS = [
  ['surfaces', 'Surfaces'],
  ['edges', 'Edges'],
  ['depth', 'Depth'],
  ['states', 'States'],
  ['bar', 'In a bar'],
  ['primary', 'Primary'],
  ['field', 'Field'],
  ['sheet', 'Sheet, menu'],
  ['schemes', 'Light, dark'],
  ['forced', 'Forced colors'],
  ['meaning', 'Edges with meaning'],
  ['reference', 'Looked at'],
  ['changes', 'Rulings changed'],
] as const;

type Row = (typeof ROWS)[number][0];

export interface Direction {
  key: Column;
  name: string;
  idea: string;
  rules?: Record<Row, string>;
}

export const DIRECTION_TEXT: Direction[] = [
  {
    key: 'now',
    name: 'Now',
    idea: 'Production today: a control the colour of the ground, drawn by a paired light and dark shadow. Raised parts nest in raised parts, so edges double (Publish under the pointer, below).',
  },
  {
    key: 'a',
    name: 'A · Crisp edges',
    idea: 'An edge is a 1px line drawn as a gradient, lit at the top and darker at the foot, round a fill one step lighter than the ground. Shadow only where chrome floats.',
    rules: {
      surfaces: 'Two fills: the ground, and a raised fill one step lighter (near white; in the dark scheme one step up from the ground). Panels keep the sunken ground.',
      edges: 'One 1px gradient edge on every part that stands: a button, a choice, every bar, every sheet. Top at 10% ink, foot at 30% (dark: top 20% white, foot 6%).',
      depth: 'No shadow on what sits on the page. One soft drop shadow (0 10 28, pulled in 10) on what floats: the writing page’s bars, the tool pill, sheets, menus, notes.',
      states: 'Hover: the fill turns white and the edge darkens. Press or open: the fill drops below the ground and the edge’s light moves to the foot. Focus: the kit’s ring. Disabled: no fill, dashed edge. Chosen: a 2px ink edge and the check.',
      bar: 'A bar (the header’s two, the footer’s, a segmented view, the tool pill, a field’s bar) owns the only edge. What it holds has no edge in any state: clear at rest, a 6% ink tint under the pointer, 11% pressed or open, ink when chosen or on. Disabled keeps its dashed edge, the one line a part in a bar draws. Weak point: a hovered control’s tint equals a resting primary’s.',
      primary: 'The same fill with its edge in ink and a 650 label. In a bar, where it can have no edge, it keeps a 6% ink tint at rest, 11% under the pointer, 16% pressed.',
      field: 'A near-white well (dark: below the ground) with a solid 3:1 edge. Hover darkens the edge, focus turns it ink. No ring.',
      sheet: 'A sheet and a menu are the raised fill, the gradient edge and the floating shadow. A menu item takes the panel fill under the pointer, as now.',
      schemes: 'Light: the edge’s foot carries it. Dark: the edge’s top carries it and the shadow is black at 72%.',
      forced: 'Gradients and shadows go; every transparent border becomes CanvasText, a chosen view takes a Highlight outline.',
      meaning: 'A field’s edge, a chosen card’s ink edge, a switch’s slot and knob. A button’s edge carries no meaning (its label does), so its 1.8:1 is reported, not required.',
      reference: 'Linear’s 2024 redesign and Vercel’s Geist (recalled, not fetched): surfaces one step off the ground held by a hairline brighter at the top, shadow kept for menus and dialogs. Taken: the lit hairline, and shadow only on what floats.',
      changes: 'A line is back: every standing part, bar and sheet has a 1px edge, and a field a solid one, against “no line on a control” and “Lines: none in the chrome” (2026-11-24, 2026-11-25). A primary is told apart by an ink edge as well as its label (2026-11-24 said label alone). A field no longer sinks, and hover no longer settles a control toward flat.',
    },
  },
  {
    key: 'b',
    name: 'B · Paper',
    idea: 'A part is a piece of paper: a gentle vertical gradient, a highlight along its top, one small shadow under it. The primary is ink. Inside a bar, nothing is paper.',
    rules: {
      surfaces: 'The ground, and paper: a gradient from near white at the top to a step under the ground at the foot (dark: from a step above the ground to just above it). Panels keep the sunken ground.',
      edges: 'No line. The edge is the paper’s own: a 1px inner highlight at the top, a hairline contact shadow, and a small soft shadow under the foot.',
      depth: 'One small ambient shadow on everything that stands; what floats adds a longer, softer fall. Pressed paper loses its highlight and takes a small inner shadow.',
      states: 'Hover: the paper brightens. Press or open: the gradient turns over, the highlight goes, a dent shows. Focus: the kit’s ring. Disabled: no paper, dashed edge. Chosen: pressed paper with a 2px ink edge and the check.',
      bar: 'Inside a bar (any of the five kinds) nothing is paper: what it holds is ink on the bar’s paper, clear at rest, a flat tint under the pointer and when pressed, ink when chosen or on. Disabled keeps its dashed edge. A sheet is not a bar: a button on a sheet is paper on paper, as on the page.',
      primary: 'Ink: a dark gradient with a faint top highlight and the same shadow (dark scheme: a light one). In a bar, flat ink with nothing of paper about it.',
      field: 'A sheet of white paper set into the page: a lighter fill, a soft inner shadow at the top, a solid 3:1 edge that turns ink with focus. No ring.',
      sheet: 'A sheet and a menu are paper with a flatter gradient (a long form does not darken toward its foot) and the longer shadow.',
      schemes: 'Light: the shadow under the foot carries the edge. Dark: the top highlight carries it.',
      forced: 'Paper and shadows go; borders become CanvasText; the ink primary takes ButtonText.',
      meaning: 'A field’s edge, a chosen card’s ink edge, a switch’s slot. A button’s outline is the paper’s shadow (1.1 to 1.5:1); its label carries it.',
      reference: 'Things 3 and Stripe’s dashboard buttons (recalled, not fetched): a soft gradient fill, a top inner highlight and a small contact shadow, with a dark filled primary. Taken: the three-part paper and the ink primary.',
      changes: 'The ink-filled primary reverses 2026-11-24 (a primary told apart by its label alone): an ink fill is the one mark that reads at a glance in both schemes and inside a bar without an edge of its own, which is where the label-only Publish failed. A field has a solid edge again (“no line”, 2026-11-24) and no longer sinks; hover brightens rather than settling toward flat.',
    },
  },
  {
    key: 'c',
    name: 'C · Tone and glass',
    idea: 'Two kinds of part and nothing between. Controls are tones: a tint of ink, never an edge or a shadow. Chrome is glass: translucent, a rim lit at the top, one soft shadow. The blur shows only where text passes under it.',
    rules: {
      surfaces: 'The ground; tones (ink at 7.5%, 11.5% under the pointer, 16% pressed) for every control; glass (a translucent fill that blurs what passes under it) for every bar, sheet and menu, and for a control that floats alone over content it does not know (the reader’s More), where a tone of the page’s ink would vanish on a publication’s ground of the other scheme.',
      edges: 'Controls have none, so a bar cannot double one. Glass has a 1px rim, white at the top fading to nothing at the foot, inside a faint outline.',
      depth: 'One soft shadow, only on glass: short under a bar, longer under a sheet. Nothing on the page casts one.',
      states: 'Hover and press: the tone deepens. Focus: the kit’s ring. Disabled: no tone, dashed edge. Chosen or on: ink; a chosen card keeps its drawing and takes a 2px ink edge instead.',
      bar: 'A control in a bar is clear at rest (the glass is its ground) and takes the tone under the pointer; nothing inside a bar is glass. Disabled keeps its dashed edge. A menu opened over a sheet is glass over glass; its shadow and rim keep it apart.',
      primary: 'Ink, in a bar and out of one: the one solid thing on a screen.',
      field: 'A tone with a 3:1 line along its foot, square at the bottom. Focus turns the line ink and 2px. No ring.',
      sheet: 'A sheet and a menu are nearly solid glass, so text and fields read on them; the rim and the longer shadow hold them over the page.',
      schemes: 'Light: the outline and the shadow carry the glass. Dark: the lit rim carries it.',
      forced: 'Glass, tones and shadows go; every part takes a CanvasText border, and a field’s foot line becomes a whole border.',
      meaning: 'A field’s foot line, a switch’s slot (solid, 3:1) and knob, a chosen card’s ink edge. A tone is 1.15:1 against the ground: its words carry it, as a text button’s do.',
      reference: 'Recalled, not fetched: Apple’s 2025 Liquid Glass toolbars and Material 3’s tonal buttons and filled text field. Taken: chrome as a lit translucent material over content, controls as tones with no edge, a field marked by a line along its foot.',
      changes: 'The ink-filled primary reverses 2026-11-24, for B’s reason. A field gets a line along its foot (“no line”, 2026-11-24), no longer sinks, and is no longer a 12px box on all four corners. Controls have no depth at all: hover and press are tones, not settling and sinking.',
    },
  },
];
