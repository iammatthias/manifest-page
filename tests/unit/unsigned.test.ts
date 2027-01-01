// The one signing path in Studio (DESIGN 29.3 items 4 and 9; release review M3; fix review 3, R3-1):
// `acceptUnsigned` is sent in one place, and the one door to a passkey prompt makes none for a head
// ceremony unless the screen shows, from the ceremony's own data, the publication and everything
// unsigned it covers. SYNTHETIC: the browser's WebAuthn call is a counter here; nothing is signed.
import { afterEach, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { coverLines, type CoverSurface, type Covers, type HeadCeremony, type Unsigned, type UnsignedInput } from '../../packages/core/src';
import { AuthorCallError } from '../../apps/web/src/studio/author';
import { PasskeyError, armCeremony, sign } from '../../apps/web/src/studio/passkey';
import { NOT_SHOWN, noteDrawn, shownFor } from '../../apps/web/src/studio/shown';
import { prepareShown } from '../../apps/web/src/studio/unsigned';

const none: Unsigned = { whole: false, entries: [], settings: [], look: [], deleted: [] };
const entry = (sequence: number, title: string | null = `E${sequence}`) => ({ sequence, editionId: `id${sequence}`, title, createdAt: null });

type Answer = { ceremony: string } | ({ ceremony: null } & UnsignedInput);
const listed = (answer: Answer) => ('accept' in answer ? answer : null);

test('unsigned input is accepted with the accept of the answer that listed it', async () => {
  const calls: Array<string | undefined> = [];
  const prepare = async (accept?: string): Promise<Answer> => (calls.push(accept), accept === 'h1' ? { ceremony: 'c' } : { ceremony: null, unsigned: { ...none, entries: [entry(2)] }, accept: 'h1' });
  expect(await prepareShown(prepare, listed)).toEqual({ ceremony: 'c' });
  expect(calls).toEqual([undefined, 'h1']);
});

test('a head that moved between the two prepares is accepted from its new answer, never from the old one', async () => {
  const calls: Array<string | undefined> = [];
  let head = 'h1';
  const prepare = async (accept?: string): Promise<Answer> => {
    calls.push(accept);
    if (accept === 'h1') head = 'h2';
    if (accept !== undefined && accept !== head) throw new AuthorCallError({ code: 'STALE_PREPARATION', message: 'moved', retryable: true, fieldPath: null, diagnosticCode: 'unsigned-moved', resolution: null, limitDetails: null });
    return accept === head ? { ceremony: 'c' } : { ceremony: null, unsigned: { ...none, entries: [entry(head === 'h1' ? 2 : 3)] }, accept: head };
  };
  expect(await prepareShown(prepare, listed)).toEqual({ ceremony: 'c' });
  expect(calls).toEqual([undefined, 'h1', undefined, 'h2']);
});

test('nothing unsigned: the first answer stands', async () => {
  const calls: Array<string | undefined> = [];
  expect(await prepareShown(async (accept?: string): Promise<Answer> => (calls.push(accept), { ceremony: 'c' }), listed)).toEqual({ ceremony: 'c' });
  expect(calls).toEqual([undefined]);
});

// ---- The door ----

const covers = (over: Partial<Covers> = {}): Covers => ({ publicationId: 'p', title: 'Zine', size: 2, expiry: null, unsigned: null, deletedTitles: [], changed: [], changedLook: [], ...over });
let made = 0;
const ceremony = (over: Partial<Covers> = {}, more: Partial<HeadCeremony> = {}): HeadCeremony => ({
  ceremonyId: `c${++made}`,
  kind: 'sign',
  publicationId: 'p',
  credentialId: 'AQ',
  challenge: 'AA',
  input: { purpose: 'publication-head', commitmentHash: 'h', keyId: 'k', nonce: 'n' },
  write: null,
  covers: covers(over),
  ...more,
});

/** An element as shown.ts reads one. */
const element = (text: string, on = true) => ({ isConnected: on, checkVisibility: () => on, textContent: text }) as unknown as Element;

/** Draws `c` as Covers.svelte does on `surface`, with `edit` changing the text put on the screen. */
function draw(c: HeadCeremony, surface: CoverSurface, edit: (text: string) => string = (text) => text) {
  const lines = coverLines(c, surface);
  return noteDrawn({ ceremony: c, surface: () => surface, name: lines.name === null ? null : { element: element(edit(lines.name)) }, also: lines.also === null ? null : { element: element(edit(lines.also)) } });
}

/** `sign` for `c` with the browser's get() counted; resolves to whether the browser was asked. */
async function asked(c: HeadCeremony): Promise<boolean> {
  let calls = 0;
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { credentials: { get: () => (calls++, Promise.reject(new DOMException('synthetic', 'NotAllowedError'))) } } });
  try {
    const error = await sign(armCeremony({ rpId: 'manifest.localhost' } as never, c) as never).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(PasskeyError);
    if (calls === 0) expect([(error as PasskeyError).reason, (error as PasskeyError).message]).toEqual(['withdrawn', NOT_SHOWN]);
    return calls > 0;
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
  }
}

const forget: Array<() => void> = [];
afterEach(() => forget.splice(0).forEach((stop) => stop()));

const planted: Partial<Covers> = { unsigned: { ...none, entries: [entry(2, 'Planted')], settings: ['branding'], look: ['palette', 'publisherMark'] } };

test('a head ceremony nothing drew makes no prompt', async () => {
  expect(await asked(ceremony())).toBe(false);
  expect(await asked(ceremony(planted))).toBe(false);
});

test('a head ceremony whose covers are on the screen makes its prompt', async () => {
  const plain = ceremony();
  forget.push(draw(plain, { named: null, marked: null }));
  expect(await asked(plain)).toBe(true);
  const unsigned = ceremony(planted);
  forget.push(draw(unsigned, { named: 'Zine', marked: null }));
  expect(coverLines(unsigned, { named: 'Zine', marked: null })).toMatchObject({ name: null, also: 'Also signs: “Planted”, Look (ground, mark)' });
  expect(await asked(unsigned)).toBe(true);
});

test('a ceremony whose shown set is not its covered set makes no prompt', async () => {
  // The line on the screen leaves one covered item out.
  const short = ceremony(planted);
  forget.push(draw(short, { named: 'Zine', marked: null }, (text) => text.replace(', Look (ground, mark)', '')));
  expect(await asked(short)).toBe(false);
  // The line was drawn for another ceremony: a ceremony prepared again covers more than the screen shows.
  const first = ceremony();
  forget.push(draw(first, { named: 'Zine', marked: null }));
  expect(await asked({ ...first, covers: covers(planted) })).toBe(false);
  // The publication is named by nothing: the surface's own name is another publication's.
  const other = ceremony();
  const stale = coverLines(other, { named: 'Zine', marked: null });
  expect(stale.name).toBeNull();
  forget.push(noteDrawn({ ceremony: other, surface: () => ({ named: 'Another', marked: null }), name: null, also: null }));
  expect(await asked(other)).toBe(false);
  // The line is no longer on the screen.
  const gone = ceremony(planted);
  const lines = coverLines(gone, { named: 'Zine', marked: null });
  forget.push(noteDrawn({ ceremony: gone, surface: () => ({ named: 'Zine', marked: null }), name: null, also: { element: element(lines.also!, false) } }));
  expect(await asked(gone)).toBe(false);
  // Marks stand for unsigned entries only while the surface lists those rows.
  const marked = ceremony({ unsigned: { ...none, entries: [entry(2)] } });
  let rows = new Set([1, 2]);
  forget.push(noteDrawn({ ceremony: marked, surface: () => ({ named: 'Zine', marked: rows }), name: null, also: null }));
  expect(shownFor(marked)).toBe(true);
  rows = new Set([1]);
  expect(shownFor(marked)).toBe(false);
});

test('a drawing forgotten when its surface left makes no prompt', async () => {
  const c = ceremony();
  const stop = draw(c, { named: null, marked: null });
  expect(shownFor(c)).toBe(true);
  stop();
  expect(await asked(c)).toBe(false);
});

// ---- Nothing goes round the door ----

const STUDIO = join(import.meta.dir, '../../apps/web/src');
const sources = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((file) => (file.isDirectory() ? sources(join(dir, file.name)) : /\.(ts|svelte)$/.test(file.name) && !file.name.endsWith('.test.ts') ? [join(dir, file.name)] : []));
const code = (file: string) => readFileSync(file, 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
const filesWith = (pattern: RegExp) => sources(STUDIO).filter((file) => pattern.test(code(file))).map((file) => file.slice(STUDIO.length + 1)).sort();

test('one file in Studio asks the browser for a signature, one sends acceptUnsigned, one records what was drawn', () => {
  // The probe page asks too: it is a device test with its own challenge, not Studio, and holds no ceremony.
  // short/signer.ts signs a short-link op (DESIGN 34.4), in the on-demand chunk: no ceremony, no head, nothing unsigned to accept.
  expect(filesWith(/navigator\.credentials\.get\(/)).toEqual(['probe/probe.ts', 'studio/passkey.ts', 'studio/short/signer.ts']);
  // The bridge names the member only to refuse it from a script, and the operation reference describes it.
  expect(filesWith(/acceptUnsigned/)).toEqual(['bridge/bridge.ts', 'docs/operations.ts', 'studio/unsigned.ts']);
  expect(filesWith(/noteDrawn\(/)).toEqual(['studio/Covers.svelte', 'studio/shown.ts']);
  // A ceremony's challenge becomes a request in passkey.ts alone, where a head ceremony's request is marked for the door.
  expect(filesWith(/ceremony\.challenge\b/)).toEqual(['studio/passkey.ts']);
});

test('every screen that arms a ceremony draws its covers', () => {
  // write.ts arms a script's ceremony for BridgeReview.svelte, which draws it. slot.ts arms a prepare's ceremony for the
  // screens that hold one before its tap (act.ts), which are found by their own call to it.
  const arming = filesWith(/\b(armAny|armCeremony|armSlot)\(/).filter((file) => file !== 'studio/passkey.ts' && file !== 'studio/write.ts' && file !== 'studio/slot.ts');
  expect(arming.length).toBeGreaterThan(0);
  for (const file of [...arming, 'studio/BridgeReview.svelte', 'studio/EditionRow.svelte']) expect([file, /<Covers\b/.test(code(join(STUDIO, file)))]).toEqual([file, true]);
});
