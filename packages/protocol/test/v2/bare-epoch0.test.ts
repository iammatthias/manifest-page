// SOFTWARE-KEY FIXTURES: the identity press's deterministic keys. Never a passkey.
// Saves release review finding L3 (factory/reviews/release-review-2026-11-23.md). Every change below is made without any private key.
import { expect, test } from 'bun:test';
import { compareDigests } from '../../src/authority';
import type { Link } from '../../src/v2/link';
import { recordHash2 } from '../../src/v2/types';
import { makeIdentityPress } from './identity-press';
import { verdict } from './press';

const press = await makeIdentityPress();
const zine = await press.publication(7);
const base = await (await press.state(await press.editions(zine, 2))).link(2);
const approved = await (await press.state(await press.editions(zine, 2), { authorityChain: press.chains.approved })).link(2);

type Loose = Record<string, unknown> & { foundingKey: { credentialId: string }; activeKeys: Array<{ credentialId: string }> };

/** `link` with its publisher record and epoch 0 changed by `mutate`, epoch 0 re-pointed at the changed publisher, and records re-sorted. */
async function mutated(link: Link, mutate: (publisher: Loose, epoch0: Loose, link: Link) => void): Promise<Link> {
  const l = structuredClone(link);
  const publisher = l.records.find((r) => r.kind === 'publisher') as unknown as Loose;
  const epoch0 = l.authorityChain[0]!.body as unknown as Loose;
  mutate(publisher, epoch0, l);
  epoch0['publisherHash'] = await recordHash2(publisher as never);
  const hashed = await Promise.all(l.records.map(async (r) => [await recordHash2(r), r] as const));
  hashed.sort(([a], [b]) => compareDigests(a, b));
  return { ...l, records: hashed.map(([, r]) => r) };
}

test('L3 precondition: the founding key’s link verifies, and an approved epoch 0 changed under its approval is refused', async () => {
  expect(await verdict(base)).toBe('verified');
  expect(await verdict(approved)).toBe('verified');
  const changed = structuredClone(approved);
  (changed.authorityChain[0]!.body as unknown as Loose)['createdAt'] = '1999-01-01T00:00:00.000Z';
  expect(await verdict(changed)).toBe('INVALID_PROOF');
});

test('L3: a link whose publisher createdAt was changed is refused', async () => {
  expect(await verdict(await mutated(base, (p) => (p['createdAt'] = '1970-01-01T00:00:00.000Z')))).not.toBe('verified');
});

test('L3: a link whose bare epoch 0 createdAt was changed is refused', async () => {
  expect(await verdict(await mutated(base, (_p, e0) => (e0['createdAt'] = '1999-01-01T00:00:00.000Z')))).not.toBe('verified');
});

test('L3: a link whose founding credentialId was changed in the publisher, epoch 0 and the proof is refused', async () => {
  const id = 'QUFBQUFBQUFBQUFBQUFBQQ';
  const link = await mutated(base, (p, e0, l) => {
    p.foundingKey.credentialId = id;
    e0.activeKeys[0]!.credentialId = id;
    (l.authorization as { credentialId: string }).credentialId = id;
  });
  expect(await verdict(link)).not.toBe('verified');
});

test('L3: an approved epoch 0 changed and stripped of its approval is refused', async () => {
  const stripped = structuredClone(approved);
  (stripped.authorityChain[0]!.body as unknown as Loose)['createdAt'] = '1999-01-01T00:00:00.000Z';
  stripped.authorityChain[0]!.approvals = [];
  expect(await verdict(stripped)).not.toBe('verified');
});
