// The pack decoder's cost in the reader's script budget (spec/policy.json readerJsGzipBytes, 102,400 B):
// version 2's inspectLink bundled for browsers, minified and gzipped at level 9 as packages/reader's
// harness/size.ts does, once as it is and once with the pack module replaced by today's gzip reader.
// The difference is what the pack adds. Run: bun factory/protocol-v2/pack/size.ts
import { gzipSync } from 'node:zlib';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

const SRC = join(import.meta.dir, '../../../packages/protocol/src');
const dir = mkdtempSync(join(tmpdir(), 'pack-size-'));
writeFileSync(join(dir, 'reader.ts'), `import { inspectLink } from '${SRC}/v2/link';\nexport const open = inspectLink;\n`);
writeFileSync(join(dir, 'decoder.ts'), `import { decodeLinkTransport } from '${SRC}/v2/codec';\nexport const open = decodeLinkTransport;\n`);
writeFileSync(join(dir, 'encoder.ts'), `import { encodeLinkUrl } from '${SRC}/v2/codec';\nimport { packPublicationValue } from '${SRC}/v2/values';\nexport const share = [encodeLinkUrl, packPublicationValue];\n`);
writeFileSync(
  join(dir, 'gzip-pack.ts'),
  `import { gunzipBounded, gzip } from '${SRC}/codec';\nexport const PACK_FORMAT = 1;\nexport const packJson = async (v: unknown) => gzip(new TextEncoder().encode(JSON.stringify(v)));\nexport const unpackJson = (b: Uint8Array, o: { maxDecoded?: number; signal?: AbortSignal } = {}) => gunzipBounded(b, o.maxDecoded, o.signal);\n`,
);
const today = { name: 'gzip in place of the pack', setup(build: { onResolve: (o: { filter: RegExp }, f: (a: { importer: string }) => { path: string } | undefined) => void }) {
  build.onResolve({ filter: /^\.\/pack$/ }, (args) => (args.importer.endsWith('/v2/codec.ts') ? { path: join(dir, 'gzip-pack.ts') } : undefined));
} };
const size = async (entry: string, plugins: unknown[] = []) => {
  const result = await Bun.build({ entrypoints: [join(dir, entry)], target: 'browser', minify: true, format: 'esm', plugins: plugins as never });
  if (!result.success) throw new AggregateError(result.logs);
  const js = await result.outputs[0]!.text();
  return { minified: js.length, gzip: gzipSync(js, { level: 9 }).length, encoder: js.includes('a preset dictionary is at most 32 KiB') };
};
const withPack = await size('reader.ts');
const withGzip = await size('reader.ts', [today]);
const dictionary = gzipSync(`export const D=${JSON.stringify(new TextDecoder().decode((await import('../../../packages/protocol/src/v2/dictionary')).DICTIONARY_1))};`, { level: 9 }).length;
console.log('| bundle | minified B | gzip -9 B |\n| --- | --- | --- |');
console.log(`| inspectLink with the pack | ${withPack.minified} | ${withPack.gzip} |`);
console.log(`| inspectLink with gzip JSON in its place | ${withGzip.minified} | ${withGzip.gzip} |`);
console.log(`| **the pack's cost** | ${withPack.minified - withGzip.minified} | **${withPack.gzip - withGzip.gzip}** |`);
console.log(`| of which dictionary 1 as a string literal | | ${dictionary} |`);
const decoder = await size('decoder.ts');
const encoder = await size('encoder.ts');
console.log(`| decodeLinkTransport alone (no verifier) | ${decoder.minified} | ${decoder.gzip} |`);
console.log(`| encodeLinkUrl and packPublicationValue (Studio side) | ${encoder.minified} | ${encoder.gzip} |`);
console.log(`\nThe DEFLATE encoder is in the reader bundle: ${withPack.encoder}.`);
