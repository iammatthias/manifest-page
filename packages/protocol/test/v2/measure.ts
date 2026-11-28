// Measures inspectLink on a link to the newest edition at 1, 200 and 2,000 editions. Run: bun packages/protocol/test/v2/measure.ts
//
// Bodies are about 250 words (about 1.9 KB of HTML each, like DESIGN.md's fixtures). Each case runs
// twice to warm up, then 7 timed runs; every run must return `verified`. It is timed with two
// policies: the package's stand-in (no HTML parsing) and the reader's real manifest-html/1 validator,
// loaded from @manifest/content only here, in a tool, never in src/. A separate untimed run counts
// SHA-256 and signature calls. SOFTWARE-KEY FIXTURES: the vectors' public scalar 1.
import { join } from 'node:path';
import { encodeLinkFile, encodeLinkJson, encodeLinkUrl, type LinkTransport } from '../../src/v2/codec';
import type { LinkContentPolicy } from '../../src/v2/inspect';
import { inspectLink } from '../../src/v2/link';
import { makePress, NOW, PROFILE, standInPolicy } from './press';

type Validated = { ok: true; assetHashes: string[] } | { ok: false; reason: string };
const reader = join(import.meta.dir, '../../../content/src/reader.ts');
const { validateInertHtml } = (await import(reader)) as { validateInertHtml: (html: string) => Validated };
const realPolicy: LinkContentPolicy = ({ document }) => {
  const result = validateInertHtml(document.html);
  return result.ok ? { ok: true, assetHashes: result.assetHashes } : { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: result.reason };
};

const WORDS = 'river field letter radio harbour lamp winter press ink paper column notes signal bridge garden window kettle ferry cedar moth'.split(' ');
const body = (sequence: number) => {
  const words = Array.from({ length: 250 }, (_, i) => WORDS[(sequence * 7 + i * 13 + ((i * i) % 11)) % WORDS.length]);
  const paragraphs = [0, 1, 2, 3, 4].map((p) => `<p>${words.slice(p * 50, p * 50 + 50).join(' ')}.</p>`);
  return `<h1>Edition ${sequence}</h1>${paragraphs.join('')}`;
};

const subtle = crypto.subtle;
const counted = async (run: () => Promise<unknown>) => {
  const original = { digest: subtle.digest, verify: subtle.verify };
  const calls = { digest: 0, verify: 0 };
  for (const name of ['digest', 'verify'] as const) {
    Object.defineProperty(subtle, name, { configurable: true, value: (...args: unknown[]) => (calls[name]++, (original[name] as (...a: unknown[]) => unknown).apply(subtle, args)) });
  }
  try {
    await run();
  } finally {
    for (const name of ['digest', 'verify'] as const) Object.defineProperty(subtle, name, { configurable: true, value: original[name] });
  }
  return calls;
};

const press = await makePress();
const all = await press.editions(2_000, new Map(), body);
const rows: string[] = [];
for (const n of [1, 200, 2_000]) {
  const state = await press.state(all.slice(0, n), n);
  {
    const link = await state.link(n);
    const decoded = encodeLinkJson(link).length;
    const file = await encodeLinkFile(link);
    let transport: LinkTransport;
    try {
      transport = { form: 'url', url: await encodeLinkUrl(link) };
    } catch {
      transport = { form: 'file', bytes: file };
    }
    for (const [name, policy] of [['stand-in', standInPolicy], ['manifest-html/1', realPolicy]] as const) {
      const once = async () => {
        const result = await inspectLink(transport, { profile: PROFILE, now: NOW, contentPolicy: policy });
        if (result.status !== 'verified') throw new Error(`${n} editions: ${result.status}`);
        return;
      };
      await once();
      await once();
      const times: number[] = [];
      for (let i = 0; i < 7; i++) {
        const started = performance.now();
        await once();
        times.push(performance.now() - started);
      }
      times.sort((a, b) => a - b);
      const calls = await counted(once);
      rows.push(
        [n, transport.form, file.length, decoded, name, calls.digest, calls.verify, times[3]!.toFixed(1), `${times[0]!.toFixed(1)}-${times[6]!.toFixed(1)}`].join(' | '),
      );
    }
  }
}
console.log('| editions | form | gzip B | decoded B | policy | SHA-256 calls | signature checks | median ms | range ms |');
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const row of rows) console.log(`| ${row} |`);
