// Times compileMarkdown on the hostile inputs the reviews named, one fresh process per sample.
// CASES must be refused by the pre-scan; ADMITTED are near its bounds and must compile in under 2 s.
//   bun packages/content/bench/pathological.ts [--repeats 3] [--timeout 20000]
// Each sample prints its wall time inside compileMarkdown and the diagnostic codes it returned.
import { arch, cpus, release } from 'node:os';
import { checkSourceBudget, compileMarkdown } from '../src';

const heading64 = `# ${'a'.repeat(62)}\n\n`;
const words = 'the quick brown fox jumps over the lazy dog. ';
const fill = (unit: string, bytes: number) => unit.repeat(Math.floor(bytes / unit.length));
/** CommonMark reads this as text, not a fence, since a backtick info string may not hold a backtick. */
const INVALID_FENCE = '```a`\n';

/** Every input named by codex-content-conformance.md finding 1 and claude-f0ef663.md F2, plus near relatives. */
export const CASES: Record<string, () => string> = {
  'nested emphasis n=6,500 (39 KB)': () => '*a '.repeat(6_500) + 'b' + ' a*'.repeat(6_500),
  'nested emphasis n=20,000 (120 KB)': () => '*a '.repeat(20_000) + 'b' + ' a*'.repeat(20_000),
  'unmatched closers n=20,000': () => '*a '.repeat(20_000) + 'b' + ' a_'.repeat(20_000),
  '4,000 list markers on one line': () => '- '.repeat(4_000) + 'a',
  '1 MiB of >': () => '>'.repeat(1_048_576),
  '16,000 copies of # a': () => '# a\n\n'.repeat(16_000),
  '16,000 copies of a 64-character heading (1 MiB)': () => heading64.repeat(16_000),
  '8,000 distinct headings': () => Array.from({ length: 8_000 }, (_, i) => `# heading ${i}\n\n`).join(''),
  'nested brackets n=20,000': () => '['.repeat(20_000) + 'a' + ']'.repeat(20_000),
  'link openers n=20,000': () => '[a '.repeat(20_000) + '](b)',
  // claude-wave2.md finding 1 and the codex-wave2-conformance.md pre-scan note.
  'a] to 100 KB': () => fill('a]', 100_000),
  'a_ to 100 KB': () => fill('a_ ', 100_000),
  '[ (]( to 100 KB': () => fill('[ (](', 100_000),
  'a**b c* to 100 KB': () => fill('a**b c* ', 100_000),
  'a then = setext headings to 100 KB': () => fill('a\n=\n', 100_000),
  '~a to 100 KB': () => fill('~a', 100_000),
  '[ a_ to 100 KB': () => fill('[ a_', 100_000),
  'backtick runs of lengths 1, 2, 3 ... to 1 MB': () => {
    let s = '';
    for (let k = 1; s.length < 1_040_000; k++) s += '`'.repeat(k) + 'a';
    return s;
  },
  '[a](b to 1 MB': () => fill('[a](b', 1_040_000),
  '[a](<b to 1 MB': () => fill('[a](<b', 1_040_000),
  '[a]: <b> " to 1 MB': () => fill('[a]: <b> "', 1_040_000),
  'invalid fence then nested emphasis n=6,500': () => INVALID_FENCE + '*a '.repeat(6_500) + 'b' + ' a*'.repeat(6_500),
  'invalid fence then 40,000 lazy lines': () => INVALID_FENCE + '\n> a\n' + 'b\n'.repeat(40_000),
  // Found by bench/unit-sweep.ts.
  'separate block quotes to 200 KB': () => fill('> a\n\n', 200_000),
  'unclosed declarations !a< to 100 KB': () => fill('!a<', 100_000),
  'escaped backticks to 100 KB': () => fill('\\``', 100_000),
  'words after an unclosed bracket to 400 KB': () => '[ ' + fill(words, 400_000),
  'a](b to 100 KB': () => fill('a](b', 100_000),
};

const toMiB = (unit: string) => fill(unit, 1_040_000);

/** Inputs just inside the pre-scan's bounds: the slowest sources the compiler still parses. */
export const ADMITTED: Record<string, () => string> = {
  'emphasis 32 deep, repeated to 1 MiB': () => toMiB('*a '.repeat(32) + 'b' + ' a*'.repeat(32) + '\n\n'),
  'unmatched markers from the review': () => '*a '.repeat(1_500) + 'b' + ' a_'.repeat(1_500),
  '2,001 lazy lines from the review': () => '> a\n' + 'b\n'.repeat(2_001),
  '33 literal brackets from the review': () => '['.repeat(33) + 'a' + ']'.repeat(33),
  'brackets 32 deep, repeated to 1 MiB': () => toMiB('['.repeat(32) + 'a' + ']'.repeat(32) + ' '),
  'quotes 32 deep, repeated to 1 MiB': () => toMiB('>'.repeat(32) + ' a\n'),
  'list 16 deep by indentation, repeated to 1 MiB': () => toMiB(Array.from({ length: 16 }, (_, i) => `${'  '.repeat(i)}- a\n`).join('') + '\n'),
  '1 MiB of prose paragraphs': () => toMiB(words.repeat(20) + '\n\n'),
  '1 MiB of short list items': () => toMiB(`- ${words}\n`),
  '1 MiB of link definitions': () => toMiB('[a]: https://example.com\n'),
  '1 MiB of one-line paragraphs': () => toMiB('a\n\n'),

  'unmatched markers repeated to 1 MiB': () => toMiB('*a '.repeat(1_100) + 'b' + ' a_'.repeat(1_100) + '\n\n'),
  'lazy quote paragraphs repeated to 1 MiB': () => toMiB('> a\nb\n'.repeat(1_000) + '\n'),
  'short lazy quote paragraphs to 1 MiB': () => toMiB('> a\nb\n\n'),
  '40,000 lazy quote lines': () => '> a\nb\n'.repeat(20_000),
};

const ALL = { ...CASES, ...ADMITTED };

const argument = (name: string, fallback: number) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? fallback : Number(process.argv[index + 1]);
};

if (process.argv[2] === '--sample') {
  const source = ALL[process.argv[3]!]!();
  const scanStarted = performance.now();
  checkSourceBudget(source);
  const scanMs = performance.now() - scanStarted;
  const started = performance.now();
  const result = compileMarkdown(source, []);
  const ms = performance.now() - started;
  const codes = result.ok ? ['ok'] : [...new Set(result.diagnostics.map((d) => d.code))];
  console.log(JSON.stringify({ ms, scanMs, bytes: new TextEncoder().encode(source).length, codes }));
} else {
  const repeats = argument('--repeats', 3);
  const timeout = argument('--timeout', 20_000);
  console.log(`# ${cpus()[0]?.model} x${cpus().length}, ${arch()}, Darwin ${release()}, Bun ${Bun.version}`);
  console.log('| Input | UTF-8 bytes | compile ms min / median / max | pre-scan ms median | result |\n| --- | ---: | --- | ---: | --- |');
  for (const name of Object.keys(ALL)) {
    const samples: { ms: number; scanMs: number; bytes: number; codes: string[] }[] = [];
    let killed = false;
    for (let i = 0; i < repeats && !killed; i++) {
      const child = Bun.spawn(['bun', import.meta.path, '--sample', name], { stdout: 'pipe', stderr: 'inherit' });
      const timer = setTimeout(() => {
        killed = true;
        child.kill();
      }, timeout);
      const out = await new Response(child.stdout).text();
      clearTimeout(timer);
      if (!killed) samples.push(JSON.parse(out));
    }
    const sorted = samples.map((s) => s.ms).sort((a, b) => a - b);
    const times = killed ? `killed after ${timeout} ms` : `${sorted[0]!.toFixed(0)} / ${sorted[sorted.length >> 1]!.toFixed(0)} / ${sorted.at(-1)!.toFixed(0)}`;
    const bytes = new TextEncoder().encode(ALL[name]!()).length;
    const scans = samples.map((s) => s.scanMs).sort((a, b) => a - b);
    const scan = scans.length === 0 ? '-' : scans[scans.length >> 1]!.toFixed(0);
    console.log(`| ${name} | ${bytes.toLocaleString('en')} | ${times} | ${scan} | ${samples[0]?.codes.join(', ') ?? '-'} |`);
  }
}
