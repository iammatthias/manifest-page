// Measures the built reader entry against spec/policy.json releaseBudgets: everything
// mountReader pulls in (protocol, content validator, parse5), minified for browsers and gzipped.
// Run: bun harness/size.ts
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';

const policy = await Bun.file(join(import.meta.dir, '../../../spec/policy.json')).json();
const budgets = policy.releaseBudgets as { readerJsGzipBytes: number; readerCssGzipBytes: number };

// Split like the app's Vite build. The page is the entry plus every chunk it imports statically.
const result = await Bun.build({ entrypoints: [join(import.meta.dir, '../src/index.ts')], target: 'browser', minify: true, format: 'esm', splitting: true });
if (!result.success) throw new AggregateError(result.logs, 'build failed');
const files = new Map(await Promise.all(result.outputs.map(async (output) => [output.path.split('/').pop()!, await output.text()] as const)));
const entryName = result.outputs.find((output) => output.kind === 'entry-point')!.path.split('/').pop()!;
const staticClosure = (name: string, seen = new Set<string>()): Set<string> => {
  if (seen.has(name)) return seen;
  seen.add(name);
  for (const [, target] of files.get(name)!.matchAll(/(?:^|[;}\s])import\s*(?:[^'"()]*?from\s*)?["']\.\/([^"']+)["']/g)) staticClosure(target!, seen);
  return seen;
};
const reading = staticClosure(entryName);
const bytesOf = (names: Iterable<string>) => new TextEncoder().encode([...names].map((name) => files.get(name)!).join('\n'));
const js = bytesOf(reading);
// The reader page's own CSS: the brand kit, the publication part and the page layer.
const brand = join(import.meta.dir, '../../brand/src');
const css = new TextEncoder().encode((await Promise.all([join(brand, 'tokens.css'), join(brand, 'chrome.css'), join(brand, 'kit.css'), join(brand, 'publication.css'), join(import.meta.dir, '../src/reader.css')].map((path) => Bun.file(path).text()))).join('\n'));

const rows = [
  ['reader JS', js.length, gzipSync(js, { level: 9 }).length, budgets.readerJsGzipBytes],
  ['reader CSS', css.length, gzipSync(css, { level: 9 }).length, budgets.readerCssGzipBytes],
] as const;
let over = false;
for (const [name, raw, gz, budget] of rows) {
  over ||= gz > budget;
  console.log(`${name}: ${raw} bytes minified, ${gz} bytes gzip (${((gz / budget) * 100).toFixed(1)}% of ${budget})`);
}
if (over) process.exit(1);
