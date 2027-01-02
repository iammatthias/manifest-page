// Images from the command line (DESIGN.md section 25): a stored raster with its treatment, and an
// image on another site with its placeholder. SYNTHETIC: an in-memory vault and a fake image host.
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { crc32 } from '@manifest/protocol';
import { EXIT, runCli } from '../src/cli';
import { externalAsset, localAsset, parseTreatmentFlag } from '../src/images';
import { offline } from './offline';

/** A real gray PNG, `width` × `height`, of one level. */
function grayPng(width: number, height: number, level = 128): Uint8Array {
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 0, 0, 0, 0], 8);
  const rows = new Uint8Array((width + 1) * height);
  for (let y = 0; y < height; y++) rows.fill(level, y * (width + 1) + 1, (y + 1) * (width + 1));
  const parts = [Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), chunk('IHDR', header), chunk('IDAT', new Uint8Array(deflateSync(rows))), chunk('IEND', new Uint8Array())];
  return new Uint8Array(parts.flatMap((p) => [...p]));
}

const host = (respond: () => Response) => (async () => respond()) as unknown as typeof fetch;

describe('treatments', () => {
  test('the flag names every treatment, and nothing else', () => {
    expect(parseTreatmentFlag('dots')).toEqual({ kind: 'dots' });
    expect(parseTreatmentFlag('dither:atkinson:2')).toEqual({ kind: 'dither', method: 'atkinson', tones: 2 });
    expect(parseTreatmentFlag('dither:screen-4:4')).toEqual({ kind: 'dither', method: 'screen-4', tones: 4 });
    expect(typeof parseTreatmentFlag('halftone')).toBe('string');
    expect(typeof parseTreatmentFlag('dither:atkinson:3')).toBe('string');
  });

  test('a tone map wider than a dots map is refused by the protocol rule', async () => {
    expect(typeof (await localAsset(grayPng(128, 85), { kind: 'dots' }))).toBe('object');
    expect(await localAsset(grayPng(400, 200), { kind: 'dots' })).toContain('cannot be stored that way');
  });
});

describe('external images', () => {
  const photo = grayPng(400, 300, 90);
  const map = grayPng(64, 48);
  test('an image with CORS headers is hashed and signed with its placeholder', async () => {
    const made = await externalAsset('https://images.example.com/a.png', map, host(() => new Response(photo as Uint8Array<ArrayBuffer>, { headers: { 'Access-Control-Allow-Origin': '*' } })));
    if (typeof made === 'string') throw new Error(made);
    expect(made.asset.external).toEqual({ url: 'https://images.example.com/a.png', sha256: new Bun.CryptoHasher('sha256').update(photo).digest('base64url'), mediaType: 'image/png', width: 400, height: 300, byteLength: photo.length });
    expect([made.asset.width, made.asset.treatment.kind]).toEqual([64, 'dots']);
  });
  test('no CORS header, a redirect, a missing image and an http address are refused', async () => {
    expect(await externalAsset('https://images.example.com/a.png', map, host(() => new Response(photo as Uint8Array<ArrayBuffer>)))).toContain('CORS');
    expect(await externalAsset('https://images.example.com/a.png', map, host(() => new Response(null, { status: 302, headers: { Location: 'https://x.example/b.png' } })))).toContain('redirects');
    expect(await externalAsset('https://images.example.com/a.png', map, host(() => new Response('', { status: 404 })))).toContain('404');
    expect(await externalAsset('http://images.example.com/a.png', map)).toContain('https');
  });
});

test('draft image adds a treated image, and publish signs it into the link', async () => {
  const cwd = mkdtempSync(join(tmpdir(), 'manifest-cli-images-'));
  const entries = new Map<string, string>();
  const vault = { kind: 'memory (test only)', put: async (r: string, s: string) => void entries.set(r, s), get: async (r: string) => entries.get(r) ?? null, remove: async (r: string) => void entries.delete(r) };
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const code = await runCli(argv, { fetch: offline, cwd, vault, out: (t) => out.push(t), err: (t) => out.push(t), stdin: () => '', approve: async () => 'approved' as const });
    return { code, out: out.join('\n') };
  };
  expect((await run('init')).code).toBe(EXIT.ok);
  expect((await run('publisher', 'create', '--policy', 'unattended', '--owner', 'agent')).code).toBe(EXIT.ok);
  expect((await run('publication', 'create', '--title', 'Field Notes')).code).toBe(EXIT.ok);
  writeFileSync(join(cwd, 'one.md'), '# Issue one\n\nWe walked to the river.\n');
  writeFileSync(join(cwd, 'map.png'), grayPng(128, 85));
  const draft = JSON.parse((await run('draft', 'create', '--title', 'Issue one', '--file', 'one.md', '--json')).out);
  const added = await run('draft', 'image', '--draft', draft.draft.id, '--file', 'map.png', '--treatment', 'dots', '--alt', 'The river', '--json');
  expect(added.code).toBe(EXIT.ok);
  const published = await run('publish', '--draft', draft.draft.id, '--json');
  expect(published.code).toBe(EXIT.ok);
  const { url } = JSON.parse(published.out);
  const described = await run('describe', '--json');
  expect(JSON.parse(described.out).images.ditherMethods).toContain('atkinson');
  const verified = await run('verify', url, '--json');
  expect(verified.code).toBe(EXIT.ok);
  expect(JSON.parse(verified.out)).toMatchObject({ valid: true, stages: { contentPolicy: 'passed' } });
  // The link carries the version 2 asset with its treatment.
  const { unpackJson } = await import('../../protocol/src/v2/pack');
  const { decodeBase64Url } = await import('@manifest/protocol');
  const json = new TextDecoder().decode(await unpackJson(decodeBase64Url(new URL(url).hash.split('p=')[1]!)));
  expect(json).toContain('"treatment":{"kind":"dots"}');
});
