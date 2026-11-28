/**
 * Link cost of a branding value: one PublicationRecord packed alone with the product's packJson,
 * compared with the same record in today's default look. Differences of up to 3 bytes are noise
 * from DEFLATE's bit boundaries. Run: bun factory/experiments/themes/bytes.ts
 */
import { packJson } from '../../../packages/protocol/src/v2/pack.ts';

const HASH = 'sha256:' + 'ab12cd34ef56ab78'.repeat(4);
const base = { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8C3B2E', publisherMark: true };
const record = (branding: Record<string, unknown>) => ({
  v: 2, kind: 'publication', publisherId: HASH, publicationId: HASH.replace('ab', 'cd'), revision: 3, previous: HASH.replace('ab', 'ef'),
  title: 'Harbour Notes', description: 'Notes from the pier.', seed: 12, branding,
});
const size = async (branding: Record<string, unknown>) => (await packJson(record(branding) as never)).length;
const zero = await size(base);
const chars = (n: number) => Math.ceil((n * 4) / 3);
const row = async (label: string, branding: Record<string, unknown>) => {
  const d = (await size(branding)) - zero;
  console.log(`| ${label} | ${d >= 0 ? '+' : ''}${d} | ${d >= 0 ? '+' : ''}${Math.sign(d) * chars(Math.abs(d))} |`);
};

console.log(`today's record packs to ${zero} bytes\n\n| value | bytes | link characters |\n| --- | --- | --- |`);
for (const layout of ['folio', 'slim', 'broadsheet', 'margin', 'cover', 'letter', 'card', 'chapbook', 'plate']) await row(`layout "${layout}"`, { ...base, layout });
console.log('');
for (const accent of ['#FFFF00', '#C8C8C8', '#0A0A0A', '#FAFAFA', '#0038FF', '#3D7A5C']) await row(`accent ${accent}`, { ...base, accent });
console.log('');
await row('palette "light" (ground derived from the accent)', { ...base, palette: 'light' });
await row('palette "dark" (ground derived from the accent)', { ...base, palette: 'dark' });
await row('palette "auto"', { ...base, palette: 'auto' });
for (const hex of ['#F1F4EC', '#EFE3C8', '#17191C', '#FDF6F0']) await row(`palette ${hex} (a ground colour in the existing member)`, { ...base, palette: hex });
await row('new member ground: "#F1F4EC", not registered in the frame', { ...base, ground: '#F1F4EC' });
await row('version 2 (a later derivation rule)', { ...base, version: 2 });
await row('palette hex + layout "broadsheet" + typeface "display"', { ...base, palette: '#F1F4EC', layout: 'broadsheet', typeface: 'display' });
await row('palette "light" + layout "broadsheet" + typeface "display"', { ...base, palette: 'light', layout: 'broadsheet', typeface: 'display' });
