/**
 * Contrast of every proposed colour pairing, with the product's own contrastRatio.
 * Run: bun factory/experiments/themes/contrast.ts   (prints Markdown tables; exits 1 on a failure)
 * Text needs 4.5:1 (WCAG 1.4.3 AA); a border and a treatment's mark need 3:1 (WCAG 1.4.11).
 * Also sweeps the colour picker's rules (colour.ts) over a grid of accents and grounds.
 */
import { contrastRatio, type Accent } from '../../../packages/content/src/branding.ts';
import catalog from './catalog.json';
import { RULES, counterpartOf, deriveGround, groundFromColour, shadesFor, type Ground as Derived, type RuleId } from './colour.ts';

type Ground = { label: string; scheme: 'light' | 'dark'; bg: Accent; fg: Accent; muted: Accent; border: Accent; counterpart: string };
const grounds = catalog.grounds as unknown as Record<string, Ground>;
const accents = catalog.accents as unknown as Record<string, { label: string; light: Accent | null; dark: Accent | null; aliases?: Partial<Record<'light' | 'dark', Accent[]>> }>;
const WHITE: Accent = '#FFFFFF';
const r = (a: Accent, b: Accent) => contrastRatio(a, b);
const f = (n: number) => n.toFixed(1);
let failures = 0;
const need = (n: number, min: number) => (n >= min ? f(n) : (failures++, `**${f(n)} FAIL**`));

console.log('| ground | scheme | text | muted | border | counterpart |\n| --- | --- | --- | --- | --- | --- |');
for (const [id, g] of Object.entries(grounds)) {
  if (!grounds[g.counterpart] || grounds[g.counterpart]!.scheme === g.scheme) throw new Error(`${id}: counterpart must be a ground of the other scheme`);
  console.log(`| ${id} ${g.bg} | ${g.scheme} | ${need(r(g.fg, g.bg), 7)} | ${need(r(g.muted, g.bg), 4.5)} | ${f(r(g.border, g.bg))} | ${g.counterpart} |`);
}

const names = Object.keys(grounds);
console.log(`\n| accent | shade | ${names.join(' | ')} | white paper |\n| --- | --- | ${names.map(() => '---').join(' | ')} | --- |`);
for (const [id, a] of Object.entries(accents)) {
  for (const shade of ['light', 'dark'] as const) {
    // An alias is a colour Studio signs today; the reader treats it as this accent's shade.
    for (const hex of [a[shade], ...(a.aliases?.[shade] ?? [])]) {
      if (hex === null) continue;
      const cells = names.map((n) => (grounds[n]!.scheme === shade ? need(r(hex, grounds[n]!.bg), 4.5) : `(${f(r(hex, grounds[n]!.bg))})`));
      console.log(`| ${id}${hex === a[shade] ? '' : ' (alias)'} | ${shade} \`${hex}\` | ${cells.join(' | ')} | ${shade === 'light' ? need(r(hex, WHITE), 4.5) : `(${f(r(hex, WHITE))})`} |`);
    }
  }
}
console.log('\nParenthesised: the shade is not used on that ground; the reader shows the other shade there.');

/*
 * The picker: any accent on any ground. A grid of 4,096 accents (every channel in steps of 17)
 * against every candidate rule in both schemes, the ten named grounds, white paper, and 4,096 own
 * ground colours with their counterparts. Fails when ink is under 7:1, small text under 4.5:1, the
 * accent as shown in text under 4.5:1, as shown in marks under 3:1, or text on a filled block under 4.5:1.
 */
const grid: Accent[] = [];
for (let red = 0; red < 256; red += 17) for (let green = 0; green < 256; green += 17) for (let blue = 0; blue < 256; blue += 17)
  grid.push(`#${[red, green, blue].map((v) => v.toString(16).padStart(2, '0')).join('').toUpperCase()}` as Accent);
type Worst = { ink: number; small: number; text: number; mark: number; onFill: number; changed: number };
const sweep = (label: string, groundFor: (accent: Accent) => Derived | { bg: Accent; fg: Accent; muted: Accent }, accents: readonly Accent[] = grid) => {
  const worst: Worst = { ink: 21, small: 21, text: 21, mark: 21, onFill: 21, changed: 0 };
  for (const accent of accents) {
    const g = groundFor(accent);
    const shades = shadesFor(accent, g);
    worst.ink = Math.min(worst.ink, r(g.fg, g.bg)); worst.small = Math.min(worst.small, r(g.muted, g.bg));
    worst.text = Math.min(worst.text, r(shades.text, g.bg)); worst.mark = Math.min(worst.mark, r(shades.mark, g.bg));
    worst.onFill = Math.min(worst.onFill, r(shades.onFill, shades.fill));
    if (shades.text !== accent) worst.changed++;
  }
  console.log(`| ${label} | ${need(worst.ink, 7)} | ${need(worst.small, 4.5)} | ${need(worst.text, 4.5)} | ${need(worst.mark, 3)} | ${need(worst.onFill, 4.5)} | ${Math.round((100 * worst.changed) / accents.length)}% |`);
};
console.log(`\nLowest ratio over ${grid.length} accents:\n\n| ground | ink | small text | accent in text | accent in marks | text on a filled block | accents adjusted for text |\n| --- | --- | --- | --- | --- | --- | --- |`);
for (const rule of Object.keys(RULES) as RuleId[]) for (const scheme of ['light', 'dark'] as const) sweep(`${rule}, ${scheme}`, (accent) => deriveGround(accent, rule, scheme));
for (const [id, g] of Object.entries(grounds)) sweep(id, () => g);
sweep('white paper', () => ({ bg: WHITE, fg: '#000000', muted: '#444444' }));
// A person's own ground colour, and that ground's counterpart. The accent is the same colour, the hardest pick for it.
sweep('own colour as ground (4,096 grounds)', (colour) => groundFromColour(colour));
sweep('own colour, other scheme', (colour) => counterpartOf(groundFromColour(colour)));
{
  let moved = 0;
  for (const colour of grid) if (groundFromColour(colour).bg !== colour) moved++;
  console.log(`\n${Math.round((100 * moved) / grid.length)}% of the ${grid.length} own ground colours are mid-tones that had to move in lightness before ink reached 7:1.`);
}

if (failures) { console.error(`${failures} pairing(s) below the minimum`); process.exit(1); }
