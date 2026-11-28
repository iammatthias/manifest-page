// Finds superlinear inputs: times compileUnbounded on every unit of one to three characters from a
// set of Markdown-significant characters, repeated to 4,000 and to 16,000 characters. A unit whose
// time grows much more than fourfold has a superlinear path; bench/admitted-search.ts then checks
// how slow such a unit can get under the pre-scan.
//   bun packages/content/bench/unit-sweep.ts <worker> <workers> <out.jsonl>
// Run several workers in parallel; each writes {u, t4, t16} for units slower than 30 ms at 16,000.
import { compileUnbounded } from '../src/markdown/compile';

const ALPHABET = ['a', ' ', '\n', '*', '_', '[', ']', '(', ')', '!', '`', '~', '$', ':', '<', '>', '&', '#', '=', '-', '"', "'", '\\', '|', '{', '^', '@', '.', 'w', '1', '+', '}'];
const units: string[] = [...ALPHABET];
for (const x of ALPHABET) for (const y of ALPHABET) units.push(x + y);
for (const x of ALPHABET) for (const y of ALPHABET) for (const z of ALPHABET) units.push(x + y + z);

const [worker, workers, out] = [Number(process.argv[2] ?? 0), Number(process.argv[3] ?? 1), process.argv[4] ?? 'unit-sweep.jsonl'];
const time = (source: string) => {
  const started = performance.now();
  compileUnbounded(source, []);
  return performance.now() - started;
};
const fill = (unit: string, size: number) => unit.repeat(Math.ceil(size / unit.length));
const lines: string[] = [];
for (let i = worker; i < units.length; i += workers) {
  const u = units[i]!;
  const t4 = time(fill(u, 4_000));
  const t16 = time(fill(u, 16_000));
  if (t16 > 30) lines.push(JSON.stringify({ u, t4: +t4.toFixed(1), t16: +t16.toFixed(1) }));
}
await Bun.write(out, lines.join('\n') + '\n');
