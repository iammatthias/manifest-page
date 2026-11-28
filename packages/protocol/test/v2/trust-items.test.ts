// Saves release review finding L5 / V5 on the value side. No keys: the values here are unsigned bytes.
import { expect, test } from 'bun:test';

const SRC = `${import.meta.dir}/../../src/v2`;
const TEST = import.meta.dir;
const MB = 1024 * 1024;

/**
 * Peak resident memory of a fresh process that packs an 8 MiB body [frame, [], [], [N items]] of
 * one-byte `item`s, seals it under the fixture key (sealed.ts) and then either reads it with openValue or only inflates it, which any reader does.
 */
function run(item: number, read: 'unpack' | 'inflate only') {
  const code = `
import { deflateRaw } from '${SRC}/deflate';
import { DICTIONARY_1 } from '${SRC}/dictionary';
import { inflateWithDictionary } from '${SRC}/pack';
import { VALUE_DECODED_BYTES } from '${SRC}/value';
import { ENVELOPE_BYTES } from '${SRC}/value-key';
import { readSealed, sealStream } from '${TEST}/sealed';
const N = VALUE_DECODED_BYTES - 9;
const body = new Uint8Array(VALUE_DECODED_BYTES);
body.set([0x84, 0x40, 0x80, 0x80, 0x9a, N >>> 24, (N >>> 16) & 0xff, (N >>> 8) & 0xff, N & 0xff]);
body.fill(${item}, 9);
const stream = deflateRaw(body, DICTIONARY_1);
const sealed = await sealStream(stream);
const outcome = ${read === 'unpack'} ? await readSealed(sealed).then((r) => (r.ok ? 'read' : 'refused'), () => 'refused') : String(inflateWithDictionary(sealed.subarray(ENVELOPE_BYTES), VALUE_DECODED_BYTES).length);
console.log(JSON.stringify({ bytes: stream.length, outcome }));`;
  const child = Bun.spawnSync([process.execPath, '-e', code]);
  if (child.exitCode !== 0) throw new Error(child.stderr.toString());
  return { ...(JSON.parse(child.stdout.toString()) as { bytes: number; outcome: string }), peak: child.resourceUsage.maxRSS };
}

const ITEMS: Array<[string, number]> = [
  ['empty arrays', 0x80],
  ['empty byte strings', 0x40],
];

for (const [name, item] of ITEMS) {
  test(`V5 setup: an 8 KB value of ${name} is refused`, () => {
    const { bytes, outcome } = run(item, 'unpack');
    expect({ small: bytes < 8_200, outcome }).toEqual({ small: true, outcome: 'refused' });
  });

  test(`V5: refusing an 8 KB value of ${name} costs under 128 MB more peak memory than inflating it`, () => {
    const extra = (run(item, 'unpack').peak - run(item, 'inflate only').peak) / MB;
    expect(Math.round(extra)).toBeLessThan(128);
  });
}
