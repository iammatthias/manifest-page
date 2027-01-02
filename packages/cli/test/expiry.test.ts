// SYNTHETIC: an in-memory vault stands in for the macOS keychain (see cli.test.ts). Entry expiry
// from the command line (DESIGN.md MP2-153, MP2-156): `--expires` on publish and on publication
// update, and inspect and verify that print an entry's expiry and refuse one that has expired.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { KeyVault } from '@manifest/core/signer';
import { EXIT, runCli, type ApprovalRequest } from '../src/cli';
import { defaultExpiry, entryExpires, shown } from '../src/expires';
import { offline } from './offline';

function memoryVault(): KeyVault {
  const entries = new Map<string, string>();
  return { kind: 'memory (test only)', put: async (r, s) => void entries.set(r, s), get: async (r) => entries.get(r) ?? null, remove: async (r) => void entries.delete(r) };
}

/** One project directory, an unattended key, and `run` for each command; `at` sets the clock verify judges expiry by. */
async function project() {
  const cwd = mkdtempSync(join(tmpdir(), 'manifest-cli-expiry-'));
  const vault = memoryVault();
  const prompts: ApprovalRequest[] = [];
  let clock: (() => string) | undefined;
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(argv, { fetch: offline, cwd, vault, out: (t) => out.push(t), err: (t) => err.push(t), stdin: () => '', approve: async (r) => (prompts.push(r), 'approved'), ...(clock ? { now: clock } : {}) });
    return { code, out: out.join('\n'), err: err.join('\n'), json: () => JSON.parse(out.join('\n')) };
  };
  expect((await run('init')).code).toBe(EXIT.ok);
  expect((await run('publisher', 'create', '--policy', 'unattended', '--owner', 'agent')).code).toBe(EXIT.ok);
  expect((await run('publication', 'create', '--title', 'Field Notes')).code).toBe(EXIT.ok);
  let n = 0;
  /** Writes a draft and publishes it, with the extra arguments. */
  const publish = async (...extra: string[]) => {
    writeFileSync(join(cwd, `${++n}.md`), `# Issue ${n}\n\nWe walked to the river ${n}.\n`);
    const draft = (await run('draft', 'create', '--title', `Issue ${n}`, '--file', `${n}.md`, '--json')).json();
    return run('publish', '--draft', draft.draft.id, ...extra, '--json');
  };
  return { run, publish, prompts, at: (iso: string) => void (clock = () => iso) };
}

const DAY = 86_400_000;

describe('--expires words', () => {
  test('lengths, never and dates read as the API’s override; anything else is none', () => {
    expect(entryExpires('1d')).toEqual({ kind: 'after', seconds: 86_400 });
    expect(entryExpires('1w')).toEqual({ kind: 'after', seconds: 604_800 });
    expect(entryExpires('1m')).toEqual({ kind: 'after', seconds: 2_592_000 });
    expect(entryExpires('1y')).toEqual({ kind: 'after', seconds: 31_536_000 });
    expect(entryExpires('never')).toEqual({ kind: 'never' });
    expect(entryExpires('2027-05-03')).toEqual({ kind: 'at', at: '2027-05-03T00:00:00.000Z' });
    expect(entryExpires('2027-05-03T10:00:00Z')).toEqual({ kind: 'at', at: '2027-05-03T10:00:00.000Z' });
    expect(entryExpires('2027-05-03T10:00:00+02:00')).toEqual({ kind: 'at', at: '2027-05-03T08:00:00.000Z' });
    expect(entryExpires('2027-05-03T10:00')).toEqual({ kind: 'at', at: '2027-05-03T10:00:00.000Z' });
    for (const bad of ['', 'soon', '2d', '1h', '0d', 'forever', '2027-13-45', '2027-5-3', 'tomorrow', '1M']) expect(entryExpires(bad)).toBeNull();
    expect(defaultExpiry('1m')).toBe(2_592_000);
    expect(defaultExpiry('never')).toBeNull();
    expect(defaultExpiry('2027-05-03')).toBeUndefined();
    expect(shown('2027-05-03T10:00:00.000Z')).toBe('2027-05-03T10:00:00Z');
  });
});

describe('manifest publish --expires', () => {
  test('a length sets the entry’s expiresAt, which verify prints, and the link stops opening past it', async () => {
    const p = await project();
    const published = await p.publish('--expires', '1w');
    expect(published.code).toBe(EXIT.ok);
    const { url, expiresAt } = published.json();
    const made = Date.parse(expiresAt) - 7 * DAY;
    expect(expiresAt).toMatch(/Z$/);
    const open = await p.run('verify', url);
    expect(open.code).toBe(EXIT.ok);
    expect(open.out.split('\n').at(-1)).toBe(`expires ${shown(expiresAt)}`);
    expect((await p.run('verify', url, '--json')).json()).toMatchObject({ valid: true, expiresAt });
    // A week and a day on, the one line is `This issue expired on ...` and the exit code says so.
    p.at(new Date(made + 8 * DAY).toISOString());
    for (const command of ['verify', 'inspect']) {
      const gone = await p.run(command, url);
      expect({ code: gone.code, text: gone.out }).toEqual({ code: EXIT.invalid, text: `This issue expired on ${shown(expiresAt)}.` });
    }
    const json = await p.run('verify', url, '--json');
    expect(json.code).toBe(EXIT.invalid);
    expect(json.json()).toMatchObject({ valid: false, editionTitle: null, expiresAt });
  });

  test('never, a date and a date and time', async () => {
    const p = await project();
    expect((await p.publish('--expires', 'never')).json().expiresAt).toBeNull();
    const day = new Date(Date.now() + 40 * DAY).toISOString().slice(0, 10);
    expect((await p.publish('--expires', day)).json().expiresAt).toBe(`${day}T00:00:00.000Z`);
    const time = new Date(Date.now() + 41 * DAY).toISOString().replace(/\.\d+Z$/, 'Z');
    const link = (await p.publish('--expires', time)).json();
    expect(link.expiresAt).toBe(time.replace('Z', '.000Z'));
    expect((await p.run('verify', link.url)).out).toContain(`expires ${time}`);
  });

  test('anything else is one line and exit 1, with nothing prepared', async () => {
    const p = await project();
    for (const bad of ['soon', '2d', '2027-13-45']) {
      const refused = await p.run('publish', '--draft', 'any', '--expires', bad);
      expect(refused.code).toBe(EXIT.usage);
      expect(refused.err.split('\n')).toHaveLength(1);
      expect(refused.err).toContain('--expires is 1d, 1w, 1m, 1y, never, or a date');
    }
    expect(p.prompts).toHaveLength(0);
    // A date already past is the core's refusal, not the command line's.
    const past = await p.publish('--expires', '2020-01-01');
    expect(past.code).toBe(EXIT.failed);
    expect(past.err).toContain('An issue has to expire after it is made.');
  });

  test('without the flag an entry follows the publication’s default', async () => {
    const p = await project();
    expect((await p.publish()).json().expiresAt).toBeNull();
    const updated = await p.run('publication', 'update', '--expires', '1m');
    expect(updated.code).toBe(EXIT.ok);
    expect(updated.out).toContain('publication sign');
    expect((await p.run('publication', 'sign')).code).toBe(EXIT.ok);
    const listed = await p.run('publication', 'list');
    expect(listed.out).toContain('issues expire after 30 days');
    const entry = (await p.publish()).json();
    expect(Date.parse(entry.expiresAt) - Date.now()).toBeGreaterThan(29 * DAY);
    // A rename that does not mention it keeps it; never clears it.
    expect((await p.run('publication', 'update', '--title', 'Field Notes, renamed')).code).toBe(EXIT.ok);
    expect((await p.run('publication', 'list')).out).toContain('issues expire after 30 days');
    expect((await p.run('publication', 'update', '--expires', 'never')).code).toBe(EXIT.ok);
    expect((await p.run('publication', 'list')).out).not.toContain('issues expire');
    const refused = await p.run('publication', 'update', '--expires', '2027-05-03');
    expect({ code: refused.code, lines: refused.err.split('\n').length }).toEqual({ code: EXIT.usage, lines: 1 });
  });
});
