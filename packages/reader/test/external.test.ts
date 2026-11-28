// External images (DESIGN.md MP2-173): only bytes whose SHA-256 is the signed one are drawn; every
// other outcome keeps the placeholder and says why.
import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { readSourceHeader } from '@manifest/adapters-browser/media/source';
import { loadExternal, verifiedExternal } from '../src/external';

/** A real JPEG, signed with the type and size its header names. */
const bytes = new Uint8Array(await Bun.file(new URL('./fixtures/hills.jpeg', import.meta.url)).arrayBuffer());
const header = readSourceHeader(bytes, bytes.length);
if (typeof header === 'string') throw new Error(`fixture: ${header}`);
const sha256 = (b: Uint8Array) => createHash('sha256').update(b).digest('base64url');
const external = (url: string, b = bytes) => ({ url, sha256: sha256(b), mediaType: 'image/jpeg' as const, width: header.width!, height: header.height!, byteLength: b.length });
const serving = (response: () => Response) => {
  const seen: RequestInit[] = [];
  const fake = (async (_url: string, init: RequestInit) => (seen.push(init), response())) as unknown as typeof fetch;
  return { fake, seen };
};

describe('loadExternal', () => {
  test('matching bytes are verified, kept for print, and fetched without credentials, referrer or redirects', async () => {
    const { fake, seen } = serving(() => new Response(bytes));
    const image = external('https://images.example.com/match.jpg');
    const out = await loadExternal(image, { fetch: fake });
    expect(out.kind).toBe('verified');
    expect(seen[0]).toMatchObject({ credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'manual', mode: 'cors' });
    expect(new Uint8Array(await verifiedExternal(image.sha256)!.arrayBuffer())).toEqual(bytes);
    // A second load uses the kept bytes.
    expect((await loadExternal(image, { fetch: (() => Promise.reject(new Error('offline'))) as unknown as typeof fetch })).kind).toBe('verified');
  });

  test('kept bytes are checked against each record: an honest load does not verify a false type, size or length', async () => {
    // Review finding 1 (codex-reader-worker.md): the same bytes, signed once honestly and once as a 1x1 PNG.
    const url = 'https://images.example.com/hills.jpeg';
    const { fake } = serving(() => new Response(bytes));
    const honest = external(url);
    const falsePng = { ...honest, mediaType: 'image/png' as const, width: 1, height: 1 };
    expect(await loadExternal(honest, { fetch: fake })).toMatchObject({ kind: 'verified' });
    expect(await loadExternal(falsePng, { fetch: fake })).toEqual({ kind: 'failed', reason: 'not-as-signed' });
    expect(await loadExternal({ ...honest, byteLength: honest.byteLength + 1 }, { fetch: fake })).toEqual({ kind: 'failed', reason: 'not-as-signed' });
    expect(await loadExternal(honest, { fetch: fake })).toMatchObject({ kind: 'verified' });
  });

  test('a record whose length is longer than the signed bytes is not as signed', async () => {
    // A fresh hash so nothing is kept: append one byte, sign that, serve it under a larger length.
    const extra = new Uint8Array([...bytes, 0xd9]);
    const signed = { ...external('https://images.example.com/short.jpeg', extra), byteLength: extra.length + 10 };
    expect(await loadExternal(signed, { fetch: serving(() => new Response(extra)).fake })).toEqual({ kind: 'failed', reason: 'not-as-signed' });
  });

  test('changed bytes are never drawn', async () => {
    // One flipped byte in the entropy-coded data: a hash no earlier load verified.
    const signed = bytes.slice();
    signed[signed.length - 3]! ^= 1;
    const image = external('https://images.example.com/changed.jpg', signed);
    const { fake } = serving(() => new Response(bytes));
    expect(await loadExternal(image, { fetch: fake })).toEqual({ kind: 'changed' });
    expect(verifiedExternal(image.sha256)).toBeNull();
    const longer = serving(() => new Response(new Uint8Array([...signed, 0])));
    expect(await loadExternal(image, { fetch: longer.fake })).toEqual({ kind: 'changed' });
  });

  test('a missing image, a redirect, a network failure and a timeout keep the placeholder', async () => {
    const image = external('https://images.example.com/gone.jpg', new Uint8Array([1, 2, 3]));
    expect(await loadExternal(image, { fetch: serving(() => new Response('no', { status: 404 })).fake })).toEqual({ kind: 'failed', reason: 'status' });
    expect(await loadExternal(image, { fetch: serving(() => new Response(null, { status: 302, headers: { Location: 'https://elsewhere.example/x.jpg' } })).fake })).toEqual({ kind: 'failed', reason: 'redirect' });
    expect(await loadExternal(image, { fetch: (() => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch })).toEqual({ kind: 'failed', reason: 'network' });
    const hang = ((_: string, init: RequestInit) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))))) as unknown as typeof fetch;
    expect(await loadExternal(image, { fetch: hang, timeoutMs: 10 })).toEqual({ kind: 'failed', reason: 'timeout' });
  });
});
