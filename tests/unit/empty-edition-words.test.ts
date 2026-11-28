// A draft with no visible text (a body of only `&#32;`) is refused by core, and Publish points at the text.
import { expect, test } from 'bun:test';
import { blockersOf } from '../../apps/web/src/studio/publish';

test('core\'s empty-edition blocker points at the text, once', () => {
  const blockers = blockersOf([{ code: 'empty-edition', message: 'Add some text before publishing.', fieldPath: '/markdown', severity: 'error' }], []);
  expect(blockers).toEqual([{ message: 'Add some text before publishing.', range: null, place: 'text' }]);
});
