// The project directory under real concurrent processes and crashes (codex-signer-conformance
// SC-02, SC-11, SC-12). Each child is a separate Bun process running process/store-worker.ts.
import { describe, expect, test } from 'bun:test';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import { join } from 'node:path';
import { PROJECT_FILE, ProjectDirectory } from '../src/store';

const LOCK_FILE = 'manifest-project.lock';

const WORKER = join(import.meta.dir, 'process/store-worker.ts');
type Child = { code: number | null; out: string };

function launch(...args: string[]): Promise<Child> {
  const child = spawn(process.execPath, [WORKER, ...args]);
  let out = '';
  child.stdout.on('data', (b) => (out += String(b)));
  child.stderr.on('data', (b) => (out += String(b)));
  return new Promise((resolve) => child.on('close', (code) => resolve({ code, out: out.trim() })));
}
const outcome = (child: Child) => JSON.parse(child.out.split('\n').at(-1)!);

async function until(path: string) {
  const deadline = Date.now() + 10_000;
  while (!existsSync(path)) {
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${path}`);
    await Bun.sleep(5);
  }
}

const directory = () => mkdtempSync(join(tmpdir(), 'manifest-process-'));
const state = (dir: string) => JSON.parse(readFileSync(join(dir, PROJECT_FILE), 'utf8'));
const draftIds = (n: number) => Array.from({ length: n }, (_, i) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`);

/** A process id that no longer runs: a child that has exited. */
function deadPid(): number {
  const run = spawnSync(process.execPath, ['-e', 'console.log(process.pid)'], { encoding: 'utf8' });
  return Number(run.stdout.trim());
}

describe('init', () => {
  test('a second init that saw no project fails, and the first project keeps its acknowledged draft', async () => {
    const dir = directory();
    const a = '11111111-1111-4111-8111-111111111111';
    const b = '22222222-2222-4222-8222-222222222222';
    const first = launch('init-race', dir, a);
    const second = launch('init-race', dir, b);
    await Promise.all([until(join(dir, `${a}.ready`)), until(join(dir, `${b}.ready`))]);
    writeFileSync(join(dir, `${a}.release`), '');
    expect(outcome(await first).kind).toBe('ok');
    const saved = await new ProjectDirectory(dir).project(a).saveDraft({ id: '33333333-3333-4333-8333-333333333333', publicationId: null, title: 'Kept', markdown: 'This acknowledged draft is kept.', assetHashes: [] }, null);
    expect(saved.kind).toBe('ok');
    writeFileSync(join(dir, `${b}.release`), '');
    const late = outcome(await second);
    expect(late).toMatchObject({ kind: 'conflict', conflict: { code: 'STALE_REVISION', reason: 'occupied' } });
    const final = state(dir);
    expect(final.project.id).toBe(a);
    expect(Object.keys(final.drafts)).toEqual(['33333333-3333-4333-8333-333333333333']);
  });

  test('of eight concurrent inits exactly one succeeds and its project is the one on disk', async () => {
    const dir = directory();
    const ids = Array.from({ length: 8 }, () => crypto.randomUUID());
    const results = (await Promise.all(ids.map((id) => launch('init', dir, id)))).map(outcome);
    const winners = ids.filter((_, i) => results[i].kind === 'ok');
    expect(winners).toHaveLength(1);
    expect(state(dir).project.id).toBe(winners[0]);
    expect(readdirSync(dir).sort()).toEqual([PROJECT_FILE]);
  });
});

describe('writers', () => {
  test('eight concurrent writers all succeed and every acknowledged draft is on disk', async () => {
    const dir = directory();
    const id = crypto.randomUUID();
    new ProjectDirectory(dir).init(id, '');
    const ids = draftIds(8);
    const results = (await Promise.all(ids.map((draftId) => launch('write', dir, id, draftId)))).map(outcome);
    expect(results.map((r) => r.kind)).toEqual(Array(8).fill('ok'));
    expect(Object.keys(state(dir).drafts).sort()).toEqual(ids);
    expect(state(dir).project.revision).toBe(8);
  });

  test('a full disk returns STORAGE_QUOTA and leaves the project and lock as they were', async () => {
    const dir = directory();
    const id = crypto.randomUUID();
    new ProjectDirectory(dir).init(id, '');
    const before = readFileSync(join(dir, PROJECT_FILE), 'utf8');
    const child = await launch('full', dir, id);
    expect(child.code).toBe(0);
    expect(outcome(child)).toEqual({ kind: 'storage-error', error: { code: 'STORAGE_QUOTA', reason: 'quota-exceeded' } });
    expect(readFileSync(join(dir, PROJECT_FILE), 'utf8')).toBe(before);
    expect(readdirSync(dir)).toEqual([PROJECT_FILE]);
  });

  test('CP-01: a lock that cannot be removed after the write committed returns the committed outcome, and the next process recovers the lock', async () => {
    const dir = directory();
    const id = crypto.randomUUID();
    new ProjectDirectory(dir).init(id, '');
    const [first, second] = draftIds(2) as [string, string];
    const child = await launch('release-eacces', dir, id, first);
    expect(child.code).toBe(0);
    expect(outcome(child)).toMatchObject({ kind: 'ok', value: { projectRevision: 1 } });
    expect(Object.keys(state(dir).drafts)).toEqual([first]);
    expect(existsSync(join(dir, LOCK_FILE))).toBe(true);
    expect(outcome(await launch('write', dir, id, second)).kind).toBe('ok');
    expect(Object.keys(state(dir).drafts).sort()).toEqual([first, second]);
    expect(readdirSync(dir)).toEqual([PROJECT_FILE]);
  });

  test('a directory where a temporary file might go does not make a write throw', async () => {
    const dir = directory();
    const id = crypto.randomUUID();
    const store = new ProjectDirectory(dir);
    store.init(id, '');
    mkdirSync(join(dir, `${PROJECT_FILE}.${process.pid}.tmp`));
    const saved = await store.project(id).saveDraft({ id: '11111111-1111-4111-8111-111111111111', publicationId: null, title: 'T', markdown: 'm', assetHashes: [] }, null);
    expect(saved.kind).toBe('ok');
  });
});

describe('an interrupted writer', () => {
  test('a crash before rename keeps the old project, and the next writer recovers the lock', async () => {
    const dir = directory();
    const id = crypto.randomUUID();
    new ProjectDirectory(dir).init(id, '');
    const before = readFileSync(join(dir, PROJECT_FILE), 'utf8');
    expect((await launch('crash', dir, id)).code).toBe(73);
    expect(readFileSync(join(dir, PROJECT_FILE), 'utf8')).toBe(before);
    expect(existsSync(join(dir, LOCK_FILE))).toBe(true);
    expect(readdirSync(dir).filter((name) => name.endsWith('.tmp'))).toHaveLength(1);
    const retry = await launch('write', dir, id);
    expect(outcome(retry).kind).toBe('ok');
    expect(readdirSync(dir)).toEqual([PROJECT_FILE]);
  });

  test('eight writers racing a dead holder recover it once and all their drafts are kept', async () => {
    const dir = directory();
    const id = crypto.randomUUID();
    new ProjectDirectory(dir).init(id, '');
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: deadPid(), started: Date.now() - 1000, host: hostname(), token: 'dead' }));
    const ids = draftIds(8);
    const results = (await Promise.all(ids.map((draftId) => launch('write', dir, id, draftId)))).map(outcome);
    expect(results.map((r) => r.kind)).toEqual(Array(8).fill('ok'));
    expect(Object.keys(state(dir).drafts).sort()).toEqual(ids);
    expect(readdirSync(dir)).toEqual([PROJECT_FILE]);
  });

  test('a lock whose process id now belongs to a process started at another time is stale', async () => {
    const dir = directory();
    const id = crypto.randomUUID();
    new ProjectDirectory(dir).init(id, '');
    // This test runner is alive, but it did not start at the epoch.
    writeFileSync(join(dir, LOCK_FILE), JSON.stringify({ pid: process.pid, started: 0, host: hostname(), token: 'reused' }));
    expect(outcome(await launch('write', dir, id)).kind).toBe('ok');
  });

  test('a lock on another host, or one without an owner record, is reported and never taken', async () => {
    for (const content of [JSON.stringify({ pid: deadPid(), started: 0, host: 'another-host.invalid', token: 'x' }), '']) {
      const dir = directory();
      const id = crypto.randomUUID();
      const store = new ProjectDirectory(dir);
      store.init(id, '');
      writeFileSync(join(dir, LOCK_FILE), content);
      const started = Date.now();
      const saved = content ? await store.project(id).saveDraft({ id: '11111111-1111-4111-8111-111111111111', publicationId: null, title: 'T', markdown: 'm', assetHashes: [] }, null) : null;
      if (saved) {
        expect(saved).toEqual({ kind: 'storage-error', error: { code: 'STORAGE_UNAVAILABLE', reason: 'locked' } });
        expect(Date.now() - started).toBeGreaterThanOrEqual(9_000);
      } else {
        const legacy = await store.project(id).saveDraft({ id: '11111111-1111-4111-8111-111111111111', publicationId: null, title: 'T', markdown: 'm', assetHashes: [] }, null);
        expect(legacy).toEqual({ kind: 'storage-error', error: { code: 'STORAGE_UNAVAILABLE', reason: 'locked-unreadable' } });
      }
      expect(readFileSync(join(dir, LOCK_FILE), 'utf8')).toBe(content);
    }
  }, 20_000);
});
