// DESIGN 32, the parts of the rules that are facts about the source, the API and Studio's pure rules,
// not about a run. Plain tests hold today and must keep holding. `test.failing` tests assert the end
// state and are red today for the reason each names; the build removes each `.failing` as its unit
// lands (32.13).
//
// Design review 32 found that the first three scans matched names only, so a renamed member, a
// decoder under another name or `navigator.credentials['get']` passed them. Each now pins a whole
// list: a new member, a new site or a new export fails the test and is looked at before the list moves.
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bridgeCall, type Envelope } from '../../apps/web/src/bridge/bridge';

const ROOT = join(import.meta.dir, '..', '..');
const read = (path: string) => readFileSync(join(ROOT, path), 'utf8');
function sources(dir: string): string[] {
  return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sources(path);
    return /\.(ts|svelte|astro)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
  });
}
const filesWith = (dir: string, pattern: RegExp) => sources(dir).filter((path) => pattern.test(read(path))).sort();
type Def = { properties?: Record<string, unknown>; additionalProperties?: boolean };
const schema = JSON.parse(read('factory/protocol-v2/api.schema.json')) as { $defs: Record<string, Def> };
/** The operations whose answer can hold a ceremony: every way a caller gets a challenge made, or a value to write. */
const reaches = (def: unknown, seen = new Set<string>()): boolean => {
  const text = JSON.stringify(def);
  if (/Ceremony"/.test(text)) return true;
  return [...text.matchAll(/"#\/\$defs\/(\w+)"/g)].some(([, name]) => !seen.has(name!) && (seen.add(name!), reaches(schema.$defs[name!], seen)));
};
const CEREMONY_OPERATIONS = Object.keys(schema.$defs)
  .filter((name) => name.endsWith('_Data') && reaches(schema.$defs[name]))
  .map((name) => name.slice(0, -'_Data'.length))
  .sort();

describe('rule 3: no caller of the API chooses what a prompt authorizes', () => {
  test('S1: every operation that answers with a ceremony takes exactly these members, and no other', () => {
    // The whole list, not a pattern over names: a member that carried a nonce, a key, a PRF input, an
    // authorization, a basis or a challenge under any name is a new member, and fails here until it is reviewed.
    expect(CEREMONY_OPERATIONS).toEqual(['edition_prepare', 'edition_prepareDelete', 'publication_prepareClose', 'publication_prepareSign', 'value_prepareSave']);
    const members = Object.fromEntries(CEREMONY_OPERATIONS.map((op) => [op, Object.keys(schema.$defs[`${op}_Params`]!.properties ?? {}).sort()]));
    expect(members).toEqual({
      edition_prepare: ['acceptUnsigned', 'draftId', 'expectedRevision', 'expires', 'includeSource', 'outputFormat', 'projectId'],
      edition_prepareDelete: ['acceptUnsigned', 'editionId', 'projectId', 'publicationId'],
      publication_prepareClose: ['projectId', 'publicationId'],
      publication_prepareSign: ['acceptUnsigned', 'projectId', 'publicationId'],
      value_prepareSave: ['acceptUnsigned', 'credentialId', 'projectId'],
    });
    for (const op of CEREMONY_OPERATIONS) expect(schema.$defs[`${op}_Params`]!.additionalProperties).toBe(false);
    // `value.merge` is the one way bytes reach core from a caller. It takes no member that could set what a write is built on (review F3).
    expect(Object.keys(schema.$defs['value_merge_Params']!.properties ?? {}).sort()).toEqual(['bytes', 'heldValue', 'projectId']);
    expect(schema.$defs['value_merge_Params']!.additionalProperties).toBe(false);
  });

  test('S2: the browser’s credential container is reached in four files, by these methods, and never under another spelling', () => {
    // Every mention of the container, however it is written: a member, a bracket, a destructuring, the interface by name.
    const container = /\bnavigator\s*(?:\?\.|\.|\[\s*['"`])\s*credentials\b|\bCredentialsContainer\b|\{[^}]*\bcredentials\b[^}]*\}\s*=\s*navigator\b/g;
    const call = /\bnavigator\.credentials\.(\w+)\(/g;
    const uses = Object.fromEntries(
      filesWith('apps/web/src', container).map((path) => {
        const text = read(path);
        return [path, { mentions: [...text.matchAll(container)].length, calls: [...new Set([...text.matchAll(call)].map((m) => m[1]!))].sort(), called: [...text.matchAll(call)].length }];
      }),
    );
    expect(Object.keys(uses)).toEqual(['apps/web/src/probe/probe.ts', 'apps/web/src/studio/credentials.ts', 'apps/web/src/studio/passkey.ts', 'apps/web/src/studio/short/signer.ts']);
    // `get()`, the call that can sign and can read or write the stored value, is in Studio's passkey file, the probe page and the
    // short-link signer (DESIGN 34.4), which asks for no extension and so neither reads nor writes the value and gets no PRF.
    const signer = read('apps/web/src/studio/short/signer.ts');
    expect(uses['apps/web/src/studio/short/signer.ts']).toEqual({ mentions: 1, calls: ['get'], called: 1 });
    expect(signer).not.toMatch(/extensions|largeBlob|prf/i);
    expect(uses['apps/web/src/studio/passkey.ts']!.calls).toEqual(['create', 'get']);
    expect(uses['apps/web/src/studio/credentials.ts']!.calls).toEqual(['create']);
    expect(uses['apps/web/src/probe/probe.ts']!.calls).toEqual(['create', 'get']);
    // Every mention is one of those direct calls, so none is an alias or a bracket. The probe page also asks once whether the container exists.
    expect(uses['apps/web/src/studio/passkey.ts']!.mentions).toBe(uses['apps/web/src/studio/passkey.ts']!.called);
    expect(uses['apps/web/src/studio/credentials.ts']!.mentions).toBe(uses['apps/web/src/studio/credentials.ts']!.called);
    expect(uses['apps/web/src/probe/probe.ts']!.mentions).toBe(uses['apps/web/src/probe/probe.ts']!.called + 1);
    // `navigator` itself is never handed on as a value in Studio or the bridge, so nothing reaches the container through another name.
    for (const dir of ['apps/web/src/studio', 'apps/web/src/bridge']) expect(filesWith(dir, /\bnavigator\b(?!\s*(?:\?\.|\.))/)).toEqual([]);
  });

  test('B1, review F9: no operation hands a script a value to write: the bridge answers every ceremony with `write: null`', async () => {
    // After the switch `write` is the packed body a tap seals (DESIGN 32.18, N1). It is still not handed to a script.
    const requestId = '7f3c1e2a-4b5d-4e6f-8a9b-0c1d2e3f4a5b';
    const meta = { surfaces: ['studio' as const], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' as const };
    const SEALED = 'B3NlYWxlZC12b3VjaGVkLXZhbHVl';
    const names = CEREMONY_OPERATIONS.map((op) => op.replace('_', '.'));
    const call = bridgeCall({
      surface: 'studio',
      operations: names.map((name) => ({ name, meta })),
      dispatch: async (request) => {
        const { operation } = request as { operation: string };
        const ceremony = { ceremonyId: `c-${operation}`, kind: 'publish', publicationId: 'p1', credentialId: 'k1', challenge: 'AA', input: { purpose: 'publication-head', commitmentHash: 'h', keyId: 'k', nonce: 'n' }, write: SEALED };
        return { apiVersion: 1, operation, requestId, ok: true, data: { preparationId: 'prep1', ceremony } } satisfies Envelope;
      },
      onMutation: () => {},
    });
    for (const operation of names) {
      const response = (await call({ apiVersion: 1, operation, requestId, params: { projectId: 'p' } })) as Envelope & { ok: boolean; data: { ceremony: { write: unknown } } };
      expect(response.ok).toBe(true);
      expect(response.data.ceremony.write).toBeNull();
      expect(JSON.stringify(response)).not.toContain(SEALED);
    }
    // The bridge strips the member where the schema puts it: the top-level `ceremony` of the answer. No answer holds one anywhere else.
    const holders = (def: Def & { oneOf?: Def[]; $ref?: string }): Def[] => (def.$ref ? holders(schema.$defs[def.$ref.split('/').pop()!]!) : def.oneOf ? def.oneOf.flatMap(holders) : [def]);
    for (const op of CEREMONY_OPERATIONS)
      for (const shape of holders(schema.$defs[`${op}_Data`]!)) for (const [member, type] of Object.entries(shape.properties ?? {})) if (member !== 'ceremony') expect(reaches(type)).toBe(false);
  });
});

describe('rules 1 and 6: one reader of a value', () => {
  test('S3a: outside the protocol package, the only code that inflates or decodes CBOR is the backup file’s own reader', () => {
    // A value's body is DEFLATE over CBOR. A decoder under any name needs one of these, so the scan does not depend on what the decoder is called.
    const needs = /\b(inflateWithDictionary|inflateRaw|inflateSync|DecompressionStream|unpackFrame|decodeCbor)\b/;
    const outside = ['apps/web/src', 'packages/core/src', 'packages/cli/src', 'packages/adapters-browser/src'].flatMap((dir) => filesWith(dir, needs));
    expect(outside).toEqual(['packages/core/src/backup/format.ts']);
  });

  test('S3: nothing outside the protocol package decodes a value’s body: Studio, core and the command line call `openValue` (unit 3)', () => {
    const outside = ['apps/web/src', 'packages/core/src', 'packages/cli/src', 'packages/adapters-browser/src'].flatMap((dir) => filesWith(dir, /\b(unpackValue|encodeValue)\b/));
    expect(outside).toEqual([]);
    expect(['apps/web/src', 'packages/core/src'].flatMap((dir) => filesWith(dir, /\bopenValue\b/)).length).toBeGreaterThan(0);
  });

  test('T4: the value format is 8, and the protocol package’s value module exports exactly this (unit 3)', async () => {
    const v2 = (await import('../../packages/protocol/src/v2/index')) as Record<string, unknown>;
    expect(v2['VALUE_FORMAT']).toBe(8);
    expect(v2['unpackValue']).toBeUndefined();
    expect(typeof v2['openValue']).toBe('function');
    // The whole list of what the module exports as a value, so a second reader cannot arrive under a new name.
    const value = (await import('../../packages/protocol/src/v2/value')) as Record<string, unknown>;
    expect(Object.keys(value).filter((name) => typeof value[name] === 'function').sort()).toEqual(['encodeValueBody', 'openValue', 'packValue', 'valueHead']);
  });
});

// ---- Studio's session rules, as pure functions (DESIGN 32.16; unit 2 writes `apps/web/src/studio/session.ts`) ----

type Basis = { credentialId: string; digest: string; readAt: number };
type SessionRules = {
  READ_CAP_MS: number;
  READ_AWAY_MS: number;
  /** Whether a read still counts for a write: `awayFor` is the longest unbroken stretch since the read with the page hidden or without input. */
  readIsFresh(at: { readAt: number; awayFor: number; now: number }): boolean;
  /** The basis after the host's own read of `credentialId` returned a value named `digest`: always set, whatever was made of the value. */
  afterRead(credentialId: string, digest: string, now: number): Basis;
  /** The basis after a write tap. `asked`: a write was sent with the call. `written`: the authenticator's answer. `committed`: core took the result. */
  afterWrite(basis: Basis, write: { asked: boolean; written: boolean | null; committed: boolean; digest: string }): Basis | null;
  /**
   * What "Remove from this browser" shows first, and "Delete account" after its one prompt (DESIGN 32.18: a read is offered, never forced). `fresh`: the session's read still counts. `copy`: the copy state after
   * the last read, null when this browser never read. `wroteSinceRead`: this browser wrote the passkey after that read.
   * `note`: nothing here is known to be missing from the passkey, and a write made here may not have reached another device yet.
   */
  beforeLeaving(at: { fresh: boolean; copy: 'current' | 'stale' | 'ahead' | 'unsupported' | null; readFailed: boolean; wroteSinceRead: boolean }): 'offer-read' | 'warn' | 'note' | 'go';
};
const session = async () => (await import('../../apps/web/src/studio/session' as string)) as SessionRules;
const MIN = 60_000;
const T = 1_800_000_000_000;

describe('32.16 and design review 32: Studio’s session rules', () => {
  test('W4, review F2: a read counts for 8 hours from the read, and lapses once the person was away for 30 minutes in a row (unit 2)', async () => {
    // Red today: Studio has no session module, and a write needs no read at all.
    const s = await session();
    expect(s.READ_CAP_MS).toBe(480 * MIN);
    expect(s.READ_AWAY_MS).toBe(30 * MIN);
    expect(s.readIsFresh({ readAt: T, awayFor: 0, now: T + 479 * MIN })).toBe(true);
    expect(s.readIsFresh({ readAt: T, awayFor: 0, now: T + 480 * MIN })).toBe(false);
    expect(s.readIsFresh({ readAt: T, awayFor: 29 * MIN, now: T + 60 * MIN })).toBe(true);
    expect(s.readIsFresh({ readAt: T, awayFor: 30 * MIN, now: T + 60 * MIN })).toBe(false);
    // A clock that went backwards proves nothing.
    expect(s.readIsFresh({ readAt: T, awayFor: 0, now: T - 1 })).toBe(false);
  });

  test('W5, review F2: a write moves what the next write is built on, and never when the passkey was last read (unit 2)', async () => {
    // Red today: no session module. Under the first design a write restarted the window, so a busy tab never read again.
    const s = await session();
    const read = s.afterRead('k1', 'd0', T);
    const wrote = s.afterWrite(read, { asked: true, written: true, committed: true, digest: 'd1' });
    expect(wrote).toEqual({ credentialId: 'k1', digest: 'd1', readAt: T });
    // Writes 25 minutes apart, the person never away: the read at T stops counting at the cap, whatever was written since.
    let basis = read;
    for (let i = 1; i <= 9; i++) basis = s.afterWrite(basis, { asked: true, written: true, committed: true, digest: `d${i}` })!;
    expect(basis.readAt).toBe(T);
    expect(s.readIsFresh({ readAt: basis.readAt, awayFor: 0, now: T + 19 * 25 * MIN })).toBe(true);
    expect(s.readIsFresh({ readAt: basis.readAt, awayFor: 0, now: T + 20 * 25 * MIN })).toBe(false);
  });

  test('W7, review F3: only a read sets the passkey a session may write, and it is set whatever the read found (unit 2)', async () => {
    // Red today: no session module.
    const s = await session();
    expect(s.afterRead('k2', 'd9', T + 5)).toEqual({ credentialId: 'k2', digest: 'd9', readAt: T + 5 });
    // A write never changes the passkey the basis is for.
    expect(s.afterWrite(s.afterRead('k1', 'd0', T), { asked: true, written: true, committed: true, digest: 'd1' })!.credentialId).toBe('k1');
  });

  test('W8, review F9: the basis after a write that was not asked, not confirmed, or not committed (unit 2)', async () => {
    // Red today: no session module.
    const s = await session();
    const read = s.afterRead('k1', 'd0', T);
    // Chromium refused the whole request for the write's size and the call was made again without it: nothing was written, so nothing changes.
    expect(s.afterWrite(read, { asked: false, written: null, committed: true, digest: 'd1' })).toEqual(read);
    // A write was sent and the answer was no, or no answer: this browser does not know what the passkey holds.
    expect(s.afterWrite(read, { asked: true, written: false, committed: true, digest: 'd1' })).toBeNull();
    expect(s.afterWrite(read, { asked: true, written: null, committed: true, digest: 'd1' })).toBeNull();
    // The passkey was written and core refused the commit (32.8): the next tap reads the passkey back first.
    expect(s.afterWrite(read, { asked: true, written: true, committed: false, digest: 'd1' })).toBeNull();
  });

  test('LV, review F5 and 32.18: "Remove from this browser" offers a read and never forces one, warns when this browser holds what the passkey does not, and still works with no passkey (unit 2)', async () => {
    // Red today: no session module, and both acts go ahead with no read.
    const s = await session();
    const quiet = { readFailed: false, wroteSinceRead: false };
    expect(s.beforeLeaving({ ...quiet, fresh: false, copy: 'current' })).toBe('offer-read');
    expect(s.beforeLeaving({ ...quiet, fresh: false, copy: null })).toBe('offer-read');
    expect(s.beforeLeaving({ ...quiet, fresh: true, copy: 'current' })).toBe('go');
    for (const copy of ['stale', 'ahead', 'unsupported'] as const) expect(s.beforeLeaving({ ...quiet, fresh: true, copy })).toBe('warn');
    // The passkey is gone, or the prompt was refused: the act is still offered, behind the warning.
    expect(s.beforeLeaving({ ...quiet, fresh: false, copy: 'current', readFailed: true })).toBe('warn');
    // The borrowed computer: publish, then remove. The passkey holds the entry as far as this browser knows, and another device may not have it yet (review E3).
    expect(s.beforeLeaving({ fresh: true, copy: 'current', readFailed: false, wroteSinceRead: true })).toBe('note');
  });

  test('N8a, 32.18 N8: what counts as the person being here is this list, and pointermove is not on it', async () => {
    const s = (await session()) as unknown as { ACTIVITY_EVENTS: readonly string[] };
    expect(s.ACTIVITY_EVENTS).toEqual(['keydown', 'input', 'compositionupdate', 'pointerdown', 'touchstart', 'touchmove', 'wheel', 'scroll', 'focusin']);
  });
});

describe('T-K8, 32.20 C6: no origin but Studio can ask for the passkey’s key', () => {
  // A PRF result carries no origin: any origin allowed to use Studio's relying party id could ask for the key.
  const walk = (dir: string): string[] => readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? walk(join(dir, entry.name)) : [join(dir, entry.name)]));
  const under = (dir: string) => {
    try {
      return walk(dir);
    } catch {
      return [];
    }
  };

  test('no file named webauthn sits in any .well-known directory of the static files or the pages', () => {
    const found = ['apps/web/public', 'apps/web/src/pages'].flatMap(under).filter((path) => /(^|\/)\.well-known\/webauthn[^/]*$/.test(path) || (/\.well-known\//.test(path) && /(^|\/)webauthn(\.[^/]*)?$/.test(path)));
    expect(found).toEqual([]);
  });

  test('no source under apps/web/src mentions .well-known/webauthn', () => {
    const files = under('apps/web/src').filter((path) => !/\.test\.ts$/.test(path));
    expect(files.length).toBeGreaterThan(50);
    expect(files.filter((path) => read(path).includes('.well-known/webauthn'))).toEqual([]);
  });

  test('no hostname in the deploy configuration is a subdomain of a Studio hostname', () => {
    const config = JSON.parse(read('apps/web/wrangler.jsonc').replace(/^\s*\/\/.*$/gm, '')) as { vars: Record<string, string>; routes?: Array<{ pattern: string }>; env: Record<string, { vars: Record<string, string>; routes?: Array<{ pattern: string }> }> };
    const profiles = [config, ...Object.values(config.env)];
    const studios = profiles.map((p) => p.vars['STUDIO_HOST']!);
    expect(studios.length).toBe(3);
    const hostnames = profiles.flatMap((p) => [...Object.entries(p.vars).filter(([name]) => name.endsWith('_HOST')).map(([, host]) => host), ...(p.routes ?? []).map((r) => r.pattern.split('/')[0]!)]);
    expect(hostnames.length).toBeGreaterThanOrEqual(10);
    for (const host of hostnames) for (const studio of studios) expect([host, host.endsWith(`.${studio}`)]).toEqual([host, false]);
  });
});
