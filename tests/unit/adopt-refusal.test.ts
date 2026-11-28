// A link whose publication cannot be signed here shows core's sentence, with no Try again.
import { expect, test } from 'bun:test';
import { AuthorCallError, UNEXPECTED, adoptRefusal } from '../../apps/web/src/studio/author';

test('shows core\'s sentence, not the generic one with Try again', () => {
  const refused = new AuthorCallError({ code: 'INVALID_ARGUMENT', diagnosticCode: 'cannot-be-signed', fieldPath: '/params/input', message: 'This publication cannot be signed here. It was not added.' } as never);
  const line = adoptRefusal(refused);
  expect(line).toBe('This publication cannot be signed here. It was not added.');
  expect(line).not.toContain('Try again');
  expect(line).not.toBe(UNEXPECTED);
});
