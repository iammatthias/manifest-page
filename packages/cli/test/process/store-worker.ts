// A child process for store-process.test.ts. It runs one store operation and prints its outcome
// as JSON. Some modes replace node:fs functions to pause or die at an exact point.
import { mock } from 'bun:test';
import * as fs from 'node:fs';
import { join } from 'node:path';

const original = { ...fs };
const [mode, directory, id, draftId] = process.argv.slice(2) as [string, string, string, string | undefined];
const pause = () => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
const waitFor = (path: string) => {
  const deadline = Date.now() + 10_000;
  while (!original.existsSync(path)) {
    if (Date.now() > deadline) throw new Error('barrier timeout');
    pause();
  }
};

mock.module('node:fs', () => ({
  ...original,
  // init-race: stop right after seeing no project, until the test says go on.
  existsSync(path: fs.PathLike) {
    const result = original.existsSync(path);
    if (mode === 'init-race' && String(path).endsWith('manifest-project.json') && !result) {
      original.writeFileSync(join(directory, `${id}.ready`), 'ready');
      waitFor(join(directory, `${id}.release`));
    }
    return result;
  },
  // crash: die after writing the new temporary file, before it replaces the project.
  renameSync(from: fs.PathLike, to: fs.PathLike) {
    if (mode === 'crash' && String(to).endsWith('manifest-project.json')) process.exit(73);
    return original.renameSync(from, to);
  },
  // full: the disk is full when the temporary project file is written.
  writeFileSync(path: fs.PathOrFileDescriptor, ...rest: unknown[]) {
    if (mode === 'full' && String(path).includes('manifest-project.json.')) throw Object.assign(new Error('no space left on device'), { code: 'ENOSPC' });
    return (original.writeFileSync as (...a: unknown[]) => void)(path, ...rest);
  },
  // release-eacces: the lock file cannot be removed once the write has committed.
  rmSync(path: fs.PathLike, options?: fs.RmOptions) {
    if (mode === 'release-eacces' && String(path).endsWith('manifest-project.lock')) throw Object.assign(new Error('permission denied'), { code: 'EACCES' });
    return original.rmSync(path, options);
  },
}));

const { ProjectDirectory } = await import('../../src/store');
const store = new ProjectDirectory(directory);
const draft = { id: draftId ?? '11111111-1111-4111-8111-111111111111', publicationId: null, title: 'Synthetic', markdown: `written by ${process.pid}`, assetHashes: [] };
if (mode === 'init-race' || mode === 'init') console.log(JSON.stringify(store.init(id, '')));
else console.log(JSON.stringify(await store.project(id).saveDraft(draft, null)));
