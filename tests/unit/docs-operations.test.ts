// The documentation's operation catalog is built when the Worker loads: an operation in the
// catalog with no summary throws there and every page answers 500. This loads it the same way.
import { expect, test } from 'bun:test';

test('every catalogued operation has a summary, so the docs module loads', async () => {
  const { OPERATIONS } = await import('../../apps/web/src/docs/operations');
  expect(OPERATIONS.every((o) => o.summary.length > 0)).toBe(true);
  expect(OPERATIONS.some((o) => o.name === 'value.merge')).toBe(true);
});
