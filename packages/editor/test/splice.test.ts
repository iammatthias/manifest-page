import { expect, test } from 'bun:test';
import { applyShownEdit, shownOffset, shownText } from '../src/source/splice';

test('a source edit keeps CRLF line endings outside the edit', () => {
  const original = 'one\r\ntwo\r\nthree\r\n';
  const before = shownText(original);
  expect(before).toBe('one\ntwo\nthree\n');
  expect(applyShownEdit(original, before, 'one\ntwo!\nthree\n')).toBe('one\r\ntwo!\r\nthree\r\n');
  expect(applyShownEdit(original, before, 'one\nthree\n')).toBe('one\r\nthree\r\n');
  expect(applyShownEdit(original, before, 'one\ntwo\nnew\nthree\n')).toBe('one\r\ntwo\r\nnew\nthree\r\n');
});

test('LF sources take the textarea value as is', () => {
  expect(applyShownEdit('a\nb\n', 'a\nb\n', 'a\nbc\n')).toBe('a\nbc\n');
});

test('source ranges map to textarea offsets when the source uses CRLF', () => {
  const original = 'a\r\nb\r\n<i>x</i>';
  expect(shownText(original).slice(shownOffset(original, 6), shownOffset(original, 9))).toBe('<i>');
});
