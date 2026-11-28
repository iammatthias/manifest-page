// No keys are used: these runs read a project file and sign nothing.
// Saves release review finding B4 (factory/reviews/release-review-2026-11-23.md).
import { afterAll, expect, test } from 'bun:test';
import { closeSync, ftruncateSync, mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROJECT_FILE } from '../src/store';

const MAIN = join(import.meta.dir, '../src/main.ts');
/** Peak memory a refusal may take: a damaged small file stays under 60 MB on the reviewer's machine. */
const BOUND = 128 * 2 ** 20;
const directories: string[] = [];
afterAll(() => directories.forEach((d) => rmSync(d, { recursive: true, force: true })));

/** A project directory whose project file is `size` bytes of NUL, sparse, so the test writes nothing to disk. */
function projectOf(size: number) {
  const cwd = mkdtempSync(join(tmpdir(), 'manifest-cli-size-'));
  directories.push(cwd);
  if (size < 64) writeFileSync(join(cwd, PROJECT_FILE), '[[['.slice(0, size));
  else {
    const fd = openSync(join(cwd, PROJECT_FILE), 'w');
    ftruncateSync(fd, size);
    closeSync(fd);
  }
  return cwd;
}

/** The real command line in its own process, with its exit code, output and peak resident memory. */
async function cli(cwd: string, ...argv: string[]) {
  const child = Bun.spawn([process.execPath, MAIN, ...argv], { cwd, stdout: 'pipe', stderr: 'pipe', stdin: 'ignore' });
  const [out, err] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text()]);
  await child.exited;
  return { code: child.exitCode, out, err, maxRSS: child.resourceUsage()!.maxRSS };
}

/** The structured error a --json run prints on standard error. */
const errorOf = (run: { err: string }) => JSON.parse(run.err).error as { code: string; message: string; limitDetails: unknown };
/** Whether an error or a line says the file is too large, in any of this repository's wordings. */
const saysTooLarge = (text: string) => /too large|larger than|exceeds|is over/i.test(text);

test('B4 precondition: a damaged small project file is refused with a structured error, in little memory', async () => {
  const run = await cli(projectOf(3), 'publication', 'list', '--json');
  expect(run.code).not.toBe(0);
  expect(errorOf(run).code).toBe('STORAGE_UNAVAILABLE');
  expect(run.maxRSS).toBeLessThan(BOUND);
});

test('B4: a 300 MB project file is refused with a structured error saying it is too large', async () => {
  const run = await cli(projectOf(300 * 2 ** 20), 'publication', 'list', '--json');
  const error = errorOf(run);
  expect({ exit: run.code === 0 ? 0 : 'non-zero', tooLarge: error.code === 'SIZE_LIMIT' || error.limitDetails != null || saysTooLarge(error.message), message: error.message }).toMatchObject({ exit: 'non-zero', tooLarge: true });
});

test('B4: a 300 MB project file is refused before it is read', async () => {
  const run = await cli(projectOf(300 * 2 ** 20), 'publication', 'list', '--json');
  expect(run.maxRSS).toBeLessThan(BOUND);
});

test('B4: describe says when the project file is too large', async () => {
  const run = await cli(projectOf(300 * 2 ** 20), 'describe');
  expect({ saysTooLarge: saysTooLarge(run.out + run.err), opening: run.out.split('\n').slice(0, 2).join(' | ') }).toMatchObject({ saysTooLarge: true });
});

test('B4: describe does not read a 300 MB project file', async () => {
  const run = await cli(projectOf(300 * 2 ** 20), 'describe');
  expect(run.maxRSS).toBeLessThan(BOUND);
});


test('B4: a link file over 2 MiB is refused as too large before it is read', async () => {
  const cwd = projectOf(3);
  const fd = openSync(join(cwd, 'big.manifest'), 'w');
  ftruncateSync(fd, 300 * 2 ** 20);
  closeSync(fd);
  const run = await cli(cwd, 'inspect', 'big.manifest', '--json');
  expect({ code: errorOf(run).code, message: errorOf(run).message, small: run.maxRSS < BOUND }).toEqual({ code: 'SIZE_LIMIT', message: expect.stringMatching(/too large/), small: true });
});
