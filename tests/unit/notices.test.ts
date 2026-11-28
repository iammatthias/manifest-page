// What home shows beyond its lists with one identity passkey (DESIGN 27.5): "Save" while the passkey's
// copy is stale, "Sign" only for settings that wait, never for a head that only lacks its proof (27.4).
import { expect, test } from 'bun:test';
import { actionOf, homeLines } from '../../apps/web/src/studio/notices';
import type { ShelfLog, ShelfPublication } from '../../apps/web/src/studio/shelf';

const log = (fields: Partial<ShelfLog>) => ({ signed: true, needsSignature: false, settingsWait: false, ...fields }) as ShelfLog;
const item = (fields: Partial<ShelfLog> | null) => ({ log: fields && log(fields) }) as ShelfPublication;

test('a head without its proof waits for no "Sign": its share buttons sign it', () => {
  expect(actionOf(item({ signed: false, needsSignature: true }))).toBeNull();
  expect(actionOf(item({ signed: true, needsSignature: false }))).toBeNull();
  expect(actionOf(item(null))).toBeNull();
});

test('settings that differ from the head wait for "Sign", whether or not the head has its proof here', () => {
  expect(actionOf(item({ signed: true, needsSignature: true, settingsWait: true }))).toBe('sign');
  // A head another browser signed, taken without its proof, with settings this browser kept (27.16).
  expect(actionOf(item({ signed: false, needsSignature: true, settingsWait: true }))).toBe('sign');
});

test('"Save" is the first line exactly while the copy is stale', () => {
  const base = { came: null, seen: true, publications: [] };
  expect(homeLines({ ...base, copy: 'stale' })).toEqual(['save']);
  for (const copy of ['current', 'ahead', 'unsupported', null] as const) expect(homeLines({ ...base, copy })).toEqual([]);
  expect(homeLines({ ...base, seen: false, copy: 'stale', came: { via: 'unlock', kind: 'identity', changed: true } })).toEqual(['save', 'updated']);
});
