// Page-thread benchmark for the editor engine in real Chromium.
//
//   bun scripts/bench/bench.ts [--engine <dir>] [--label <name>] [--timeout <ms>] [--only <name>] [--sync]
//
// `--engine` points at another checkout's packages/editor (the base commit, say); the default is
// this one. For each input it starts a fresh browser, opens the draft in Write mode, types one
// character at the end and one in the middle, and pastes an article. Each step reports the
// longest the page thread went without answering (see longestBlock in entry.ts) and its total
// time. A step that runs past the timeout closes that browser and is reported as such.
import { cpSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { type Page, launch } from '../cdp';

const args = process.argv.slice(2);
const option = (name: string, fallback: string) => {
  const at = args.indexOf(`--${name}`);
  return at >= 0 ? args[at + 1]! : fallback;
};
const engineDir = resolve(option('engine', join(import.meta.dir, '..', '..')));
const label = option('label', 'this checkout');
const TIMEOUT = Number(option('timeout', '30000'));
const only = option('only', '');
/** Without the analysis service, as components that do not pass one yet. */
const sync = args.includes('--sync');

const fit = (unit: string, bytes: number) => unit.repeat(Math.ceil(bytes / unit.length)).slice(0, bytes);
const PROSE =
  'A quiet morning at the small press. We folded paper and read the stories aloud. Each page held an ordinary paragraph about the town and its people. The reader could pause here and begin another page.\n\n';
let ticks = '';
for (let n = 1; ticks.length < 100_000; n++) ticks += '`'.repeat(n) + 'a ';

/** The inputs: ordinary prose at three sizes, then every pathological recipe from both reviews at 100 KB. */
const INPUTS: Array<[string, string]> = [
  ['prose 10 KB', fit(PROSE, 10_000)],
  ['prose 100 KB', fit(PROSE, 100_000)],
  ['prose 1 MiB', fit(PROSE, 1_048_576)],
  ...['a]', 'a_ ', '[ (](', 'a**b c* ', 'a\n=\n', '~a', '[ a_', '[a](b', '[a](<b', '[a]: <b> "', '<b>x ', 'e`', '[^a] '].map(
    (unit): [string, string] => [`fit(${JSON.stringify(unit)})`, fit(unit, 100_000)],
  ),
  ['growing backtick runs', ticks.slice(0, 100_000)],
];

/** A long article as clipboard HTML: headings, paragraphs with emphasis and links, a list. */
function article(bytes: number): { html: string; text: string } {
  const parts: string[] = [];
  const texts: string[] = [];
  for (let n = 0; parts.join('').length < bytes; n++) {
    if (n % 12 === 0) parts.push(`<h2>Section ${n / 12 + 1}</h2>`), texts.push(`Section ${n / 12 + 1}`);
    if (n % 7 === 3) parts.push('<ul><li>One <b>bold</b> item</li><li>Another</li></ul>'), texts.push('One bold item\nAnother');
    parts.push(`<p>${PROSE.trim()} With <em>emphasis</em> and <a href="https://example.com/${n}">a link</a>.</p>`);
    texts.push(`${PROSE.trim()} With emphasis and a link.`);
  }
  return { html: parts.join(''), text: texts.join('\n\n') };
}

async function build(): Promise<string> {
  const out = mkdtempSync(join(tmpdir(), 'editor-bench-'));
  const entry = join(engineDir, 'scripts', 'bench', 'entry.ts');
  // Builds the entry from this checkout inside the engine under test.
  mkdirSync(join(engineDir, 'scripts', 'bench'), { recursive: true });
  if (resolve(entry) !== resolve(join(import.meta.dir, 'entry.ts'))) cpSync(join(import.meta.dir, 'entry.ts'), entry);
  const result = await Bun.build({ entrypoints: [entry], outdir: out, target: 'browser', minify: true, naming: '[name].js' });
  if (!result.success) throw new Error(result.logs.join('\n'));
  // A Worker has no document: the entity decoder's DOM build cannot run there (Studio swaps it the same way).
  const worker = join(engineDir, 'src', 'markdown', 'analysis-worker.ts');
  if (await Bun.file(worker).exists()) {
    const built = await Bun.build({ entrypoints: [worker], outdir: out, target: 'browser', conditions: ['worker'], minify: true, naming: '[name].js' });
    if (!built.success) throw new Error(built.logs.join('\n'));
  }
  writeFileSync(join(out, 'index.html'), '<!doctype html><meta charset="utf-8"><title>bench</title><div id="host"></div><script type="module" src="./entry.js"></script>');
  return out;
}

const dir = await build();
console.log(`built ${dir}`);
const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'";
const server = Bun.serve({
  port: 0,
  async fetch(request) {
    const path = new URL(request.url).pathname;
    const file = Bun.file(join(dir, path === '/' ? 'index.html' : path));
    if (!(await file.exists())) return new Response('not found', { status: 404 });
    return new Response(file, { headers: { 'Content-Security-Policy': CSP } });
  },
});

interface Step {
  block: number;
  total: number;
  value?: unknown;
  view?: { block: number; total: number };
}
type Outcome = Step | { timedOut: true } | { error: string };

async function step(page: Page, expression: string): Promise<Outcome> {
  const timeout = new Promise<Outcome>((resolve) => setTimeout(() => resolve({ timedOut: true }), TIMEOUT));
  try {
    return await Promise.race([page.evaluate<Step>(expression), timeout]);
  } catch (error) {
    return { error: error instanceof Error ? error.message.split('\n')[0]! : String(error) };
  }
}

const show = (outcome: Outcome | undefined) =>
  !outcome ? '-' : 'timedOut' in outcome ? `>${TIMEOUT}` : 'error' in outcome ? `error` : `${outcome.block.toFixed(0)} (${outcome.total.toFixed(0)})`;

const rows: string[] = [];
const results: Record<string, Record<string, Outcome>> = {};
const pasted = article(100_000);
const large = article(1_048_576);
for (const [name, source] of INPUTS) {
  if (only && !name.includes(only)) continue;
  const page = await launch(9400);
  const outcomes: Record<string, Outcome> = {};
  try {
    await page.send('Page.navigate', { url: `http://127.0.0.1:${server.port}/${sync ? '?sync' : ''}` });
    for (let i = 0; i < 100 && !(await page.evaluate<boolean>('!!window.bench').catch(() => false)); i++) await Bun.sleep(50);
    await page.send('Runtime.evaluate', { expression: `window.source = ${JSON.stringify(source)}` });
    outcomes['open'] = await step(page, 'bench.open(window.source)');
    if ('block' in outcomes['open']) {
      outcomes['type at end'] = await step(page, `bench.keystroke('end')`);
      if ('block' in outcomes['type at end']) outcomes['type in middle'] = await step(page, `bench.keystroke('middle')`);
      if ('block' in (outcomes['type in middle'] ?? {})) outcomes['undo'] = await step(page, 'bench.undo()');
      if ('block' in (outcomes['undo'] ?? {})) outcomes['paste 100 KB article'] = await step(page, `bench.paste(${JSON.stringify(pasted.html)}, ${JSON.stringify(pasted.text)})`);
      if ('block' in (outcomes['paste 100 KB article'] ?? {})) outcomes['paste 1 MiB article'] = await step(page, `bench.paste(${JSON.stringify(large.html)}, ${JSON.stringify(large.text)})`);
      // The input itself as pasted text in a paragraph, through the converter.
      if (name.startsWith('fit') || name.startsWith('growing')) {
        const html = `<p>${source.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</p>`;
        if ('block' in (outcomes['paste 1 MiB article'] ?? {})) outcomes['paste the input'] = await step(page, `bench.paste(${JSON.stringify(html)}, ${JSON.stringify(source)})`);
      }
    }
    const problems = page.problems.filter((problem) => !problem.includes('favicon'));
    if (problems.length) outcomes['problems'] = { error: problems.join(' | ') };
  } finally {
    page.close();
  }
  results[name] = outcomes;
  const open = outcomes['open'];
  const view = open && 'view' in open && open.view ? show(open.view) : '-';
  const row = `| ${name} | ${show(open)} | ${view} | ${show(outcomes['type at end'])} | ${show(outcomes['type in middle'])} | ${show(outcomes['undo'])} | ${show(outcomes['paste 100 KB article'])} | ${show(outcomes['paste 1 MiB article'])} | ${show(outcomes['paste the input'])} |`;
  rows.push(row);
  console.log(row, JSON.stringify(Object.fromEntries(Object.entries(outcomes).map(([k, v]) => [k, 'value' in v ? v.value : v]))));
}
server.stop(true);

console.log(`\nLongest page-thread block in ms (total in brackets), ${label}, Chromium, ${TIMEOUT} ms limit per step\n`);
console.log('| Input | Open: engine | Open: ProseMirror view | Type at end | Type in middle | Undo | Paste 100 KB article | Paste 1 MiB article | Paste the input |');
console.log('| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for (const row of rows) console.log(row);
writeFileSync(join(tmpdir(), `editor-bench-${label.replace(/\W+/g, '-')}.json`), JSON.stringify(results, null, 1));
