// Run by ../item-bomb.test.ts in its own processes: `make` writes the file's bytes to stdout, and a second
// process reads them from stdin and inspects them, so the reader's peak memory is not the deflate's. `bomb`: release review L5's 8,658-byte file, 167 nested arrays of
// 50,000 nulls (8,350,503 frame bytes). `small`: the same shape with 2 arrays of 5. Prints the verdict and the milliseconds it took.
import { deflateRaw } from '../../../src/v2/deflate';
import { DICTIONARY_1 } from '../../../src/v2/dictionary';
import { inspectLink } from '../../../src/v2/link';
import { NOW, PROFILE, standInPolicy } from '../press';

const bomb = process.argv[2] === 'bomb';
if (process.argv[3] === 'make') {
  const [size, count] = bomb ? [50_000, 167] : [5, 2];
  const frame = new Uint8Array(2 + count * (3 + size));
  frame.set([0x98, count]);
  for (let c = 0; c < count; c++) {
    const at = 2 + c * (3 + size);
    frame.set([0x99, size >> 8, size & 255], at);
    frame.fill(0xf6, at + 3, at + 3 + size);
  }
  process.stdout.write(new Uint8Array([4, ...deflateRaw(frame, DICTIONARY_1)]));
  process.exit(0);
}
const bytes = new Uint8Array(await Bun.stdin.arrayBuffer());
const started = performance.now();
const result = await inspectLink({ form: 'file', bytes }, { profile: PROFILE, now: NOW, contentPolicy: standInPolicy });
console.log(JSON.stringify({ file: bytes.length, status: result.status, ms: Math.round(performance.now() - started) }));
