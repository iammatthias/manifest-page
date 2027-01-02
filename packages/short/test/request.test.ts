import { expect, test } from 'bun:test';
import { publisherIdOf } from '@manifest/protocol';
import { approvalLink, readApprovalLink } from '../src/request';

const STUDIO = 'https://studio.manifest.page';

async function key() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { x, y } = await crypto.subtle.exportKey('jwk', pair.publicKey);
  return { x: x!, y: y! };
}
const idOf = ({ x, y }: { x: string; y: string }) => publisherIdOf({ alg: 'ES256', crv: 'P-256', x, y });

test('an approval link names only the publisher of its own key', async () => {
  const [mine, other] = [await key(), await key()];
  const link = approvalLink(STUDIO, mine, 'Night Shift');
  expect(await readApprovalLink(STUDIO, link)).toMatchObject({ publisher: await idOf(mine), key: mine, name: 'Night Shift' });

  const mixed = approvalLink(STUDIO, { x: other.x, y: mine.y }, 'Night Shift');
  expect(await readApprovalLink(STUDIO, mixed)).toBeNull();
  expect((await readApprovalLink(STUDIO, approvalLink(STUDIO, other, 'Night Shift')))!.publisher).toBe(await idOf(other));
  expect(await readApprovalLink(STUDIO, `${link}&publisher=${await idOf(other)}`)).toBeNull();
  expect(await readApprovalLink('https://studio.staging.manifest.page', link)).toBeNull();
});

test('a name cannot carry unseen or turning characters, or run on', async () => {
  const link = `${STUDIO}/admin#${new URLSearchParams({ ...(await key()), name: `Night\u202e\u0000 Shift${'x'.repeat(200)}` })}`;
  const { name } = (await readApprovalLink(STUDIO, link))!;
  expect(name).toStartWith('Night Shift');
  expect([...name].length).toBe(80);
});
