// No keys are used: the file is refused before any signature is read.
// Saves release review finding L5 (factory/reviews/release-review-2026-11-23.md). Each read is its own process, handed the file's bytes, so its peak memory is the reader's own.
import { expect, test } from 'bun:test';
import { join } from 'node:path';

const SCRIPT = join(import.meta.dir, 'process/item-bomb.ts');
/** Generous bounds: the small file takes about 1 ms and 40 MB on the reviewer's machine. */
const MILLISECONDS = 250;
const BYTES = 128 * 2 ** 20;

async function measure(kind: 'bomb' | 'small') {
  const made = Bun.spawnSync([process.execPath, SCRIPT, kind, 'make']);
  const child = Bun.spawn([process.execPath, SCRIPT, kind], { stdin: made.stdout, stdout: 'pipe', stderr: 'pipe' });
  const out = await new Response(child.stdout).text();
  await child.exited;
  return { ...(JSON.parse(out) as { file: number; status: string; ms: number }), maxRSS: child.resourceUsage()!.maxRSS };
}
let bomb: ReturnType<typeof measure> | null = null;
const measuredBomb = () => (bomb ??= measure('bomb'));

test('L5 precondition: a small file of the same shape is refused quickly and in little memory', async () => {
  const small = await measure('small');
  expect(small.status).toBe('rejected');
  expect(small.ms).toBeLessThan(MILLISECONDS);
  expect(small.maxRSS).toBeLessThan(BYTES);
});

test('L5 precondition: the 8,658-byte file is refused', async () => {
  expect(await measuredBomb()).toMatchObject({ file: 8658, status: 'rejected' });
});

test('L5: an 8,658-byte file is refused within 250 ms', async () => {
  expect((await measuredBomb()).ms).toBeLessThan(MILLISECONDS);
});

test('L5: an 8,658-byte file is refused in under 128 MB of memory', async () => {
  expect((await measuredBomb()).maxRSS).toBeLessThan(BYTES);
});
