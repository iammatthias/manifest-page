// What home offers when the passkey's copy is `ahead` (DESIGN 29.9, 29.5): nothing writes until the person chooses.
import { expect, test } from 'bun:test';
import { choicesOf, keyText, replacedText } from '../../apps/web/src/studio/unread';

const can = { canWrite: true, reloaded: false };

test('a newer Studio offers Reload, and Replace only once a reload was tried', () => {
  expect(choicesOf('newer-format', can)).toEqual(['reload']);
  expect(choicesOf('newer-format', { canWrite: true, reloaded: true })).toEqual(['reload', 'replace']);
});

test('bytes Studio cannot read, and a publication that cannot be related, offer Replace unless this browser may not write that much', () => {
  for (const unread of ['unreadable', 'another-publisher', 'unrelated'] as const) {
    expect(choicesOf(unread, can)).toEqual(['replace']);
    expect(choicesOf(unread, { canWrite: false, reloaded: false })).toEqual([]);
  }
});

test('a diverged key history offers both choices; so does a list that leaves this passkey out, since it may be a retired key’s', () => {
  expect(choicesOf('diverged', can)).toEqual(['keep', 'use-passkey']);
  expect(choicesOf('diverged', { canWrite: false, reloaded: false })).toEqual(['use-passkey']);
  expect(choicesOf('retires-this-key', can)).toEqual(['keep', 'use-passkey']);
  expect(choicesOf('retires-this-key', { canWrite: false, reloaded: false })).toEqual(['use-passkey']);
});

test('the confirm names what is replaced, and a key is shown by its name or when it was added, never by an id', () => {
  expect(replacedText('unrelated', ['Zine'])).toBe('The passkey’s “Zine” is replaced by this browser’s.');
  expect(replacedText('unreadable', [])).toBe('What it holds is replaced by the publications in this browser.');
  expect(keyText({ name: 'iPhone', added: '2026-11-01T10:00:00.000Z' })).toBe('iPhone');
  expect(keyText({ name: null, added: '2026-11-23T10:00:00.000Z' }, new Date('2026-11-23T12:00:00.000Z'))).toMatch(/^Added Today, /);
  expect(keyText({ name: null, added: null })).toBe('Passkey');
});
