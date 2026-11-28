// Measures the value stream of format 8 (DESIGN 27.3, 27.8, 32.19); the envelope adds 81 bytes in front of it. Run: bun packages/protocol/test/v2/value-measure.ts
//
// 1. Sizes: the fixed part at 1 and 50 publications, with and without head proofs, so the proof's
//    cost per publication; and what one more 250-word entry and one more image add.
// 2. The fit at the 524,288-byte cap, on sets that fit and sets that overflow: 16,384-byte
//    incompressible images, one per entry, and 250-word entries of real prose (spec/*.md through the
//    real compiler, factory/protocol-v2/pack/corpus.ts). Each case packs once to warm up, then 5 timed
//    runs (median and range); the cut is compared with the reference bisect's (value-fixtures.ts).
//
// SOFTWARE-KEY FIXTURES (the vectors' publisher, scalar 1, deterministic signer), Bun on this machine,
// unthrottled. Never a passkey ceremony; a phone is several times slower.
import { compile, pieces, proseBlocks, specMarkdown } from '../../../../factory/protocol-v2/pack/corpus';
import { packValue, VALUE_BYTES_MAX, type ValueState } from '../../src/v2/value';
import { ENVELOPE_BYTES } from '../../src/v2/value-key';
import { openStream } from './sealed';
import { bisectValue, makeAuthor, noise, type Held } from './value-fixtures';

const author = await makeAuthor();
const records = await Promise.all(Array.from({ length: 50 }, (_, i) => author.publication(i + 1)));
const blocks = specMarkdown().flatMap(proseBlocks);
const prose = pieces(blocks, 250, 1_200).map((text, i) => compile(`${text}\n\n${i + 1}`).html);
const BIG = 1 << 30;

const size = async (state: ValueState) => (await packValue(state, BIG)).bytes.length;
const empty = (n: number) => Promise.all(records.slice(0, n).map((r) => author.held(r, 1)));

console.log('## Sizes (stream bytes, packed)\n');
console.log('| What | Bytes |');
console.log('| --- | --- |');
for (const n of [1, 50]) {
  const helds = await empty(n);
  const unsigned = await size(await author.state(helds, { signed: false }));
  const signed = await size(await author.state(helds));
  console.log(`| ${n} publication${n > 1 ? 's' : ''} of one title-only entry, no proofs | ${unsigned} |`);
  console.log(`| the same with a head proof each | ${signed} (${((signed - unsigned) / n).toFixed(0)} per proof) |`);
}
{
  const one = await author.held(records[0]!, 101, { html: (s) => prose[s - 1]! });
  const less = await author.held(records[0]!, 100, { html: (s) => prose[s - 1]! });
  const perEntry = (await size(await author.state([one]))) - (await size(await author.state([less])));
  console.log(`| entry 101 of 250 words, whole | ${perEntry} |`);
  const img = await author.held(records[0]!, 2, { images: (s) => (s === 2 ? [noise(16_384, s)] : []) });
  const noImg = await author.held(records[0]!, 2);
  console.log(`| one 16,384-byte image | ${(await size(await author.state([img]))) - (await size(await author.state([noImg])))} |`);
}

// The cap bounds the whole value: the stream gets what the envelope leaves.
const STREAM_MAX = VALUE_BYTES_MAX - ENVELOPE_BYTES;
console.log('\n## The fit at 524,288 bytes of value (524,207 of stream)\n');
console.log('| Set | Held | Packed B | records / text / whole | Bisect records / text / whole | Median ms | Range ms |');
console.log('| --- | --- | --- | --- | --- | --- | --- |');
async function fit(name: string, helds: Held[]) {
  const state = await author.state(helds);
  await packValue(state, STREAM_MAX);
  const times: number[] = [];
  let packed = await packValue(state, STREAM_MAX);
  for (let i = 0; i < 5; i++) {
    const started = performance.now();
    packed = await packValue(state, STREAM_MAX);
    times.push(performance.now() - started);
  }
  times.sort((a, b) => a - b);
  await openStream(packed.bytes);
  const reference = await bisectValue(state, STREAM_MAX);
  const e = packed.editions;
  console.log(`| ${name} | ${e.held} | ${packed.bytes.length} | ${e.records} / ${e.text} / ${e.whole} | ${reference.records} / ${reference.text} / ${reference.whole} | ${times[2]!.toFixed(0)} | ${times[0]!.toFixed(0)}-${times[4]!.toFixed(0)} |`);
}
const images = (count: number) => author.held(records[0]!, count, { images: (s) => [noise(16_384, s)] });
const texts = (count: number) => author.held(records[0]!, count, { html: (s) => prose[s - 1]! });
await fit('images, fits', [await images(25)]);
await fit('images, overflows', [await images(50)]);
await fit('text, fits', [await texts(500)]);
await fit('text, overflows', [await texts(1_200)]);
// Mixed: ten publications, interleaved in time, text with an image every fifth entry.
const mixed = await Promise.all(records.slice(0, 10).map((r, i) => author.held(r, 90, { start: Date.UTC(2026, 0, 1) + i * 600_000, html: (s) => prose[(i * 90 + s) % prose.length]!, images: (s) => (s % 5 === 0 ? [noise(16_384, i * 1000 + s)] : []) })));
await fit('ten publications, text and images, overflows', mixed);
