// Generates the frozen colour fixtures from the study's module (factory/experiments/themes/colour.ts), not from the port.
import * as P from './colour.ts';
const hex = (n: number) => `#${n.toString(16).toUpperCase().padStart(6, '0')}` as `#${string}`;
const picks = ['#8C3B2E', '#D4A012', '#1F5FA8', '#2F5D3F', '#753A66', '#FFFF00', '#C8C8C8', '#0A0A0A', '#FAFAFA', '#0038FF', '#000000', '#FFFFFF', '#FF0000', '#00FF00', '#0000FF', '#808080', '#E0A458', '#72C595'];
let seed = 20261123;
const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed & 0xffffff; };
for (let i = 0; i < 46; i++) picks.push(hex(rand()));
const t = (g: P.Ground) => ({ scheme: g.scheme, background: g.bg, foreground: g.fg, muted: g.muted, border: g.border });
const cases = picks.map((colour) => {
  const light = P.deriveGround(colour, 'tint', 'light'), dark = P.deriveGround(colour, 'tint', 'dark');
  const own = P.groundFromColour(colour);
  const s = (g: P.Ground) => P.shadesFor(colour, g);
  return { colour, tones: t(P.tonesFor(colour)), light: t(light), dark: t(dark), own: t(own), counterpart: t(P.counterpartOf(own)), onLight: s(light), onDark: s(dark), onWhite: P.shadesFor(colour, { bg: '#FFFFFF', fg: '#000000' }) };
});
await Bun.write(new URL('../../../packages/content/test/fixtures/colour.json', import.meta.url).pathname, JSON.stringify({ note: 'Frozen output of the colour rules for 64 colours: 18 chosen (the study\'s suggested and awkward picks, the primaries, greys) and 46 from a fixed sequence. Generated once from factory/experiments/themes/colour.ts. A port on any platform reproduces every value.', cases }, null, 1) + '\n');
console.log(cases.length);
