// Prints the contrast of every control's edge, which is made of light and shadow alone (src/depth.css):
// each half of the edge against the surface it is drawn on, per role, state, surface and scheme, and a
// floating control on each publication ground. `bun scripts/depth.ts`. test/contrast.test.ts holds the floors.
import { contrast, parseColor, read } from '../test/support/css';
import { PLACES, edgeContrast, token } from '../test/support/depth';

const f = (n: number) => n.toFixed(2);
console.log('| Part and state | Scheme | Surface | Lit half | Shaded half |\n| --- | --- | --- | --- | --- |');
for (const [name, place] of Object.entries(PLACES))
  for (const scheme of ['light', 'dark'] as const)
    for (const surface of ['mp-ground', 'mp-sunken']) {
      const { lit, shade } = edgeContrast(scheme, place, parseColor(token(surface, scheme)));
      console.log(`| ${name} | ${scheme} | --${surface} | ${f(lit)} | ${f(shade)} |`);
    }

const grounds = [...read('publication.css').matchAll(/\[data-palette='(\w+)'\] \{ --look-bg: (#[0-9A-Fa-f]{6});/g)].map((match) => [match[1]!, match[2]!] as const);
console.log('\n| Floating secondary on | Scheme | Face against ground | Lit half | Shaded half | Pressed: lit, shaded (on its face) |\n| --- | --- | --- | --- | --- | --- |');
for (const scheme of ['light', 'dark'] as const) {
  const face = parseColor(token('mp-ground', scheme));
  const inside = edgeContrast(scheme, PLACES['secondary, pressed or on'], face, 'float');
  for (const [name, hex] of [...grounds, ['red accent', '#D4301A'], ['blue accent', '#0038FF'], ['yellow accent', '#FFD400'], ['mid grey', '#808080']] as const) {
    const ground = parseColor(hex);
    const { lit, shade } = edgeContrast(scheme, PLACES['secondary, rest'], ground, 'float');
    console.log(`| ${name} ${hex} | ${scheme} | ${f(contrast(face, ground))} | ${f(lit)} | ${f(shade)} | ${f(inside.lit)}, ${f(inside.shade)} |`);
  }
}
