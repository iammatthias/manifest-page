// SOFTWARE-KEY FIXTURES: the identity press's deterministic keys. Never a passkey.
// Saves release review finding L8 (factory/reviews/release-review-2026-11-23.md), the reading that an expired entry shows nothing of itself.
import { expect, test } from 'bun:test';
import { recordHash2 } from '../../src/v2/types';
import { makeIdentityPress } from './identity-press';
import { inspectJson } from './press';

const press = await makeIdentityPress();
const zine = await press.publication(7);
const EXPIRES = '2026-12-21T10:00:00.000Z';
const A_DAY_LATER = Date.parse(EXPIRES) + 86_400_000;

/** Entry 2 of 2 expires at EXPIRES; `hostile` gives its document a script the content policy refuses. */
async function expiring(hostile: boolean) {
  const editions = await press.editions(zine, 2, (s) => (s === 2 ? EXPIRES : undefined));
  if (hostile) {
    editions[1]!.document = { ...editions[1]!.document, html: '<p>Body</p><script>x</script>' };
    editions[1]!.edition = { ...editions[1]!.edition, documentHash: await recordHash2(editions[1]!.document) };
  }
  return (await press.state(editions)).link(2);
}

test('L8 precondition: the same entry with an inert document is expired a day after it expires', async () => {
  expect((await inspectJson(await expiring(false), { now: A_DAY_LATER })).status).toBe('expired');
});

test('L8: an expired entry whose document fails the content policy is expired, not content-rejected', async () => {
  expect((await inspectJson(await expiring(true), { now: A_DAY_LATER })).status).toBe('expired');
});
