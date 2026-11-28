// SOFTWARE-KEY FIXTURES: links here are signed by test/support/entry.ts, never by a passkey.
// C1: an edition's listed assets must equal the assets its document shows (PROTOCOL.md section 3.5).
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { verifySource } from '../src';
import { assetRecord, signEntry } from './support/entry';
import { PROFILE } from './support/sign';

const png = new Uint8Array(await Bun.file(join(import.meta.dir, 'fixtures/hills.png')).arrayBuffer());
const hills = assetRecord(png, 'image/png', 96, 60);

describe('assets an edition lists but its document does not show', () => {
  test('a transported edition with an unused listed asset is content-rejected', async () => {
    const signed = await signEntry({ assets: [hills], html: '<p>No picture here.</p>' });
    const state = await verifySource({ kind: 'url', url: signed.url }, { profile: PROFILE });
    expect(state.kind).toBe('content-rejected');
    if (state.kind === 'content-rejected') expect(state.error.code).toBe('CONTENT_POLICY_VIOLATION');
  });

  test('a document that shows every listed asset, once or twice, is accepted', async () => {
    const signed = await signEntry({ assets: [hills], html: ([hash]) => `<p><img data-asset="${hash}" alt="a"><img data-asset="${hash}" alt="b"></p>` });
    expect((await verifySource({ kind: 'url', url: signed.url }, { profile: PROFILE })).kind).toBe('verified');
  });
});
