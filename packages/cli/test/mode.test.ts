// There is one format: the command takes no switch, prints no mode notice, and lists every command.
// SYNTHETIC: an in-memory vault stands in for the macOS keychain.
import { describe, expect, test } from 'bun:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KeyVault } from '@manifest/core/signer';
import { EXIT, runCli, usage } from '../src/cli';
import { offline } from './offline';

/** The built command: `dist/manifest.mjs` under Node, or the standalone binary that MANIFEST_BIN names. */
const DIST = join(import.meta.dir, '../dist/manifest.mjs');
const built = (args: string[]) => (process.env.MANIFEST_BIN ? spawnSync(process.env.MANIFEST_BIN, args, { encoding: 'utf8' }) : spawnSync('node', [DIST, ...args], { encoding: 'utf8' }));

function memoryVault(): KeyVault {
  const entries = new Map<string, string>();
  return { kind: 'memory (test only)', put: async (r, s) => void entries.set(r, s), get: async (r) => entries.get(r) ?? null, remove: async (r) => void entries.delete(r) };
}

function project() {
  const cwd = mkdtempSync(join(tmpdir(), 'manifest-mode-'));
  const vault = memoryVault();
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(argv, { fetch: offline, cwd, vault, out: (t) => out.push(t), err: (t) => err.push(t), stdin: () => '', approve: async () => 'approved' });
    return { code, out: out.join('\n'), err, json: () => JSON.parse(out.join('\n')) };
  };
  return { cwd, run, keys: () => Object.keys(JSON.parse(readFileSync(join(cwd, 'manifest-project.json'), 'utf8'))) };
}

describe('the one format', () => {
  test('help lists the publication commands and exit 5, and says nothing of modes or versions', () => {
    const text = usage();
    for (const command of ['publication list', 'publication update', 'publication sign', 'publication adopt', 'publication delete', 'edition delete']) expect(text).toContain(command);
    expect(text).not.toContain('key request');
    expect(text).not.toContain('publisher sign');
    expect(text).toContain('5 a link or file in the older format');
    expect(text).not.toMatch(/test mode|not for real data|version/i);
    expect(text).not.toContain('6 ');
  });

  test('a run prints nothing on standard error, publishes the new link format and keeps head logs', async () => {
    const p = project();
    for (const argv of [['init'], ['publisher', 'create', '--policy', 'unattended'], ['publication', 'create', '--title', 'Field Notes'], ['publication', 'list'], ['draft', 'list']]) {
      const run = await p.run(...argv);
      expect({ argv, code: run.code, err: run.err }).toEqual({ argv, code: EXIT.ok, err: [] });
    }
    writeFileSync(join(p.cwd, 'one.md'), '# Issue one\n\nWe walked to the river.\n');
    const draft = (await p.run('draft', 'create', '--title', 'Issue one', '--file', 'one.md', '--json')).json();
    const published = await p.run('publish', '--draft', draft.draft.id, '--json');
    expect(published.code).toBe(EXIT.ok);
    expect(published.json().url).toStartWith('https://manifest.page/read#v=2&p=');
    expect(p.keys()).toContain('logs');
  });

  test('the built command prints its package version', () => {
    const run = built(['--version']);
    expect(run.status).toBe(EXIT.ok);
    expect(run.stdout).toBe(`manifest ${JSON.parse(readFileSync(join(import.meta.dir, '../package.json'), 'utf8')).version}\n`);
  });

  test('the built command prints no notice on standard error', () => {
    const dir = mkdtempSync(join(tmpdir(), 'manifest-mode-'));
    const run = built(['describe', '--dir', dir]);
    expect(run.status).toBe(EXIT.ok);
    expect(run.stderr).toBe('');
    expect(run.stdout).toContain('publication.prepareSign');
  });
});
