// Compares the pre-scan's work estimate with measured compile time, one fresh process per sample.
//   bun packages/content/bench/calibrate.ts [--repeats 3] [--only <regex>]
// Each row times compileUnbounded (the compiler without the pre-scan) on an input that exercises one
// superlinear loop, and prints measured ms, estimated ms, and their ratio. A ratio above 1 means the
// estimate is too low for that loop and its weight in budget.ts must rise.
import { arch, cpus, loadavg, release } from 'node:os';
import { estimatedWork } from '../src/markdown/budget';
import { compileUnbounded } from '../src/markdown/compile';

const words = (n: number) => 'lorem ipsum dolor sit amet '.repeat(Math.ceil(n / 27)).slice(0, n);

/** Inputs sized to take one to three seconds today, grouped by the loop they exercise. */
export const CALIBRATION: Record<string, () => string> = {
  'unmatched _ closers: a_ ': () => 'a_ '.repeat(12_000),
  'unmatched _ closers with words between': () => `${words(20)}a_ `.repeat(1_500),
  'unmatched * closers: a* ': () => 'a* '.repeat(12_000),
  'rule of three: a**b c* ': () => 'a**b c* '.repeat(5_000),
  'bracket openers then _ closers: [ a_': () => '[ a_'.repeat(9_000),
  'tilde runs: ~a': () => '~a'.repeat(18_000),
  'double tildes: ~~a ': () => 'a~~ '.repeat(9_000),
  'unmatched closers inside 8 levels of emphasis': () => '*a '.repeat(8) + 'b_ '.repeat(4_000) + ' a*'.repeat(8),
  'unmatched closers inside 30 levels of emphasis': () => '*a '.repeat(30) + 'b_ '.repeat(2_500) + ' a*'.repeat(30),
  'matched emphasis splices: *a* ': () => '*a* '.repeat(25_000),
  'bracket closers: a]': () => 'a]'.repeat(18_000),
  'nested brackets: [[[a]]]': () => '['.repeat(9_000) + 'a' + ']'.repeat(9_000),
  'unclosed resource titles: [ (](': () => '[ (]('.repeat(8_000),
  'unclosed angle destinations: [a](<b': () => '[a](<b'.repeat(40_000),
  'raw destinations: [a](b': () => '[a](b'.repeat(200_000),
  'unclosed code runs 1, 2, 3 ...': () => Array.from({ length: 900 }, (_, k) => '`'.repeat(k + 1) + 'a').join(''),
  'unclosed math runs 1, 2, 3 ...': () => Array.from({ length: 900 }, (_, k) => '$'.repeat(k + 1) + 'a').join(''),
  'lazy quote lines: > a then b': () => '> a\n' + 'b\n'.repeat(12_000),
  'lazy list lines: - a then b': () => '- a\n' + 'b\n'.repeat(12_000),
  'setext headings: a = ': () => 'a\n=\n'.repeat(9_000),
  'separate quotes: > a': () => '> a\n\n'.repeat(8_000),
  'separate empty quotes: >': () => '>\n\n'.repeat(9_000),
  'separate lists: - a then b': () => '- a\n\nb\n\n'.repeat(6_000),
  'unclosed declarations: !a<': () => '!a<'.repeat(12_000),
  'unclosed comments: <!--a': () => '<!--a '.repeat(8_000),
  'unclosed quoted attributes: <a b="': () => '<a b="x '.repeat(6_000),
  'words after an unclosed [': () => '[ ' + words(110_000),
  'short words after an unclosed [': () => '[ ' + 'ab '.repeat(30_000),
  'failed labels: [a] ': () => '[a] '.repeat(100_000),
  'one paragraph of short lines': () => 'lorem ipsum\n'.repeat(26_000),
  'one paragraph of two-letter lines': () => 'ab\n'.repeat(120_000),
  'nested list items closing: - a, - b': () => '- a\n  - b\n'.repeat(5_000),
  'a long tight list: - a': () => '- a\n'.repeat(9_000),
  'lines in quotes 32 deep': () => ('>'.repeat(32) + ' a\n').repeat(9_000),
  'lines in quotes 8 deep': () => ('>'.repeat(8) + ' a\n').repeat(30_000),
  'lines in a list 8 deep': () => Array.from({ length: 8 }, (_, i) => `${'  '.repeat(i)}- a\n`).join('').repeat(4_000),
  'link definitions in one block': () => '[a]: https://example.com\n'.repeat(40_000),
  'many links in one paragraph: [a](b)': () => '[a](b)'.repeat(50_000),
  'failed resources: [a](b ': () => '[a](b '.repeat(50_000),
  'bracket closers with destinations: a](b': () => 'a](b'.repeat(9_000),
  'words after many unclosed [': () => '[a '.repeat(10_000),
  'escaped backtick runs: \\``': () => '\\``'.repeat(12_000),
  'mixed: *[_': () => '*[_'.repeat(10_000),
  'closers passing other openers: _ *': () => '_ *'.repeat(6_000),
  'closers passing other openers: *_a': () => '*_a'.repeat(5_000),
  'words between escaped brackets: [w\\': () => '[w\\'.repeat(9_000),
  'escaped dollar runs: $$\\': () => '$$\\'.repeat(8_000),
  'setext headings: a - with blank lines': () => 'a\n-\n\n'.repeat(8_000),
};

const argument = (name: string) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};

if (process.argv[2] === '--sample') {
  const source = CALIBRATION[process.argv[3]!]!();
  const work = estimatedWork(source);
  const estimate = work.nanoseconds / 1e6;
  const started = performance.now();
  const result = compileUnbounded(source, []);
  const ms = performance.now() - started;
  console.log(JSON.stringify({ ms, estimate, units: work.units, bytes: new TextEncoder().encode(source).length, ok: result.ok }));
} else {
  const repeats = Number(argument('--repeats') ?? 3);
  const only = argument('--only');
  console.log(`# ${cpus()[0]?.model} x${cpus().length}, ${arch()}, Darwin ${release()}, Bun ${Bun.version}, load ${loadavg().map((l) => l.toFixed(1)).join(' ')}`);
  console.log('| Input | bytes | measured ms (median) | estimated ms | ratio | largest units |\n| --- | ---: | ---: | ---: | ---: | --- |');
  for (const name of Object.keys(CALIBRATION).filter((n) => only === undefined || new RegExp(only).test(n))) {
    const samples: { ms: number; estimate: number; bytes: number; units: Record<string, number> }[] = [];
    for (let i = 0; i < repeats; i++) {
      const child = Bun.spawn(['bun', import.meta.path, '--sample', name], { stdout: 'pipe', stderr: 'inherit' });
      samples.push(JSON.parse(await new Response(child.stdout).text()));
    }
    const ms = samples.map((s) => s.ms).sort((a, b) => a - b)[samples.length >> 1]!;
    const { estimate, bytes, units } = samples[0]!;
    const main = Object.entries(units).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k, v]) => `${k} ${v.toExponential(2)}`).join(', ');
    console.log(`| ${name} | ${bytes.toLocaleString('en')} | ${ms.toFixed(0)} | ${estimate.toFixed(0)} | ${(ms / estimate).toFixed(2)} | ${main} |`);
  }
}
