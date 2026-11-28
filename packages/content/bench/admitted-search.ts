// Searches for the slowest source the pre-scan admits. For each unit it finds the most copies, up
// to 1 MiB, that checkSourceBudget accepts, then times compileUnbounded on that source in a fresh
// process. Units come from a file of JSON strings, one per line, or from the built-in list.
//   bun packages/content/bench/admitted-search.ts [--units file] [--workers 8] [--top 20]
import { readFileSync } from 'node:fs';
import { arch, cpus, loadavg, release } from 'node:os';
import { checkSourceBudget } from '../src';
import { compileUnbounded } from '../src/markdown/compile';

const LIMIT = 1_048_576;
const WRAPS: Record<string, (body: string) => string> = {
  plain: (body) => body,
  quote: (body) => body.replaceAll(/^/gm, '> '),
  'invalid fence first': (body) => '```a`\n' + body,
};

const BUILT_IN = [
  'a]', 'a_ ', '[ (](', 'a**b c* ', '[ a_', '~a', 'a\n=\n', '[a](b', '[a](<b', '[a]: <b> "', '!a<', '\\``', '*[_', '> a\n\n',
  '>\n\n', '- a\n\nb\n\n', 'a](b', '[a](b)', '[a](b ', '<!--a ', '<a b="x ', '[ ab ', '*a ', ' a*', '_a ', 'a* ', '$a', '$$a', '`a',
];

/** Copies of `unit` filling at most `bytes`. */
const fill = (unit: string, copies: number) => unit.repeat(copies);

/** The most copies of the wrapped unit, up to 1 MiB, that the pre-scan admits. */
function admittedCopies(unit: string, wrap: (body: string) => string): number {
  const maximum = Math.floor(LIMIT / new TextEncoder().encode(wrap(unit)).length);
  if (checkSourceBudget(wrap(fill(unit, maximum))) === null) return maximum;
  let low = 0;
  let high = maximum;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (checkSourceBudget(wrap(fill(unit, mid))) === null) low = mid;
    else high = mid - 1;
  }
  return low;
}

const argument = (name: string) => {
  const index = process.argv.indexOf(name);
  return index === -1 ? undefined : process.argv[index + 1];
};

if (process.argv[2] === '--sample') {
  const [unit, wrapName, copies] = JSON.parse(process.argv[3]!) as [string, string, number];
  const source = WRAPS[wrapName]!(fill(unit, copies));
  const started = performance.now();
  const result = compileUnbounded(source, []);
  console.log(JSON.stringify({ ms: performance.now() - started, ok: result.ok }));
} else {
  const file = argument('--units');
  const units = file ? readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as string) : BUILT_IN;
  const workers = Number(argument('--workers') ?? 8);
  const top = Number(argument('--top') ?? 20);
  const jobs = units.flatMap((unit) => Object.keys(WRAPS).map((wrap) => ({ unit, wrap })));
  const results: { unit: string; wrap: string; copies: number; bytes: number; ms: number }[] = [];
  let nextJob = 0;
  const work = async () => {
    for (let job = jobs[nextJob++]; job !== undefined; job = jobs[nextJob++]) {
      const copies = admittedCopies(job.unit, WRAPS[job.wrap]!);
      if (copies === 0) continue;
      const child = Bun.spawn(['bun', import.meta.path, '--sample', JSON.stringify([job.unit, job.wrap, copies])], { stdout: 'pipe', stderr: 'inherit' });
      const timer = setTimeout(() => child.kill(), 60_000);
      const out = await new Response(child.stdout).text();
      clearTimeout(timer);
      const ms = out ? (JSON.parse(out) as { ms: number }).ms : 60_000;
      results.push({ ...job, copies, bytes: new TextEncoder().encode(WRAPS[job.wrap]!(fill(job.unit, copies))).length, ms });
    }
  };
  await Promise.all(Array.from({ length: workers }, work));
  results.sort((a, b) => b.ms - a.ms);
  console.log(`# ${cpus()[0]?.model} x${cpus().length}, ${arch()}, Darwin ${release()}, Bun ${Bun.version}, load ${loadavg().map((l) => l.toFixed(1)).join(' ')}, ${workers} workers`);
  console.log(`# ${jobs.length} unit and wrapping pairs; the slowest admitted sources:`);
  console.log('| Unit | Wrapping | Copies | UTF-8 bytes | compileUnbounded ms |\n| --- | --- | ---: | ---: | ---: |');
  for (const r of results.slice(0, top)) console.log(`| ${JSON.stringify(r.unit)} | ${r.wrap} | ${r.copies.toLocaleString('en')} | ${r.bytes.toLocaleString('en')} | ${r.ms.toFixed(0)} |`);
}
