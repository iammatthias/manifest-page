// The browser suite: every step against one Worker, several at a time, the slow ones first. A step that
// fails runs once more alone, and a step that needed that is named, so a flake is seen and not hidden.
//
//   CHROME_PATH=... bun run test:e2e                 every step
//   CHROME_PATH=... bun run test:e2e short look      the steps whose name holds one of these words
//
// It starts the built Worker on BASE_PORT (8931) and stops it. Logs are in a temporary folder, kept only when a step failed.
import { mkdtempSync, openSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dir, '../..');
const LOGS = mkdtempSync(join(tmpdir(), 'manifest-e2e-'));
const PORT = process.env['BASE_PORT'] ?? '8931';
const LANES = Number(process.env['LANES'] ?? 6);
const STEPS = [
  'bun tests/e2e/prompt-timing.ts',
  'bun tests/e2e/sizes.ts',
  'bun tests/e2e/short.ts',
  'bun tests/e2e/layouts.ts publish measure display scale media && bun tests/e2e/webkit-layouts.ts',
  'bun tests/e2e/surfaces.ts',
  'bun tests/e2e/look.ts',
  'bun tests/e2e/v2-reader.ts',
  'bun tests/e2e/images.ts',
  'bun tests/e2e/adhoc.ts',
  'bun tests/e2e/one-value.ts',
  'bun tests/e2e/custody.ts',
  'bun test tests/e2e/worker-gate.test.ts tests/e2e/public.test.ts tests/e2e/service-worker-headers.test.ts tests/e2e/trust-worker.test.ts tests/e2e/short-worker.test.ts',
  'bun tests/e2e/studio-enroll.ts',
  'bun tests/e2e/journey.ts',
  'bun tests/e2e/signin.ts',
  'bun tests/e2e/refusals.ts',
  'bun tests/e2e/vouched-planted.ts',
  'PLANTED=twin bun tests/e2e/vouched-planted.ts',
  'bun tests/e2e/vouched-second-device.ts',
  'bun tests/e2e/planted-alone.ts',
  'bun tests/e2e/prf-none.ts',
  'bun tests/e2e/prf-read-first.ts',
  'bun tests/e2e/key-k6.ts',
  'bun tests/e2e/key-k7.ts',
  'bun tests/e2e/older-format.ts',
  'bun tests/e2e/chain-paths.ts',
  'bun tests/e2e/bridge-publish.ts',
  'bun tests/e2e/draft-delete.ts',
  'bun tests/e2e/edition.ts',
  'bun tests/e2e/print.ts',
  'bun tests/e2e/print-expiry.ts',
  'bun tests/e2e/plot.ts',
  'bun tests/e2e/restore-notes.ts',
  'bun tests/e2e/fields.ts',
  'bun tests/e2e/expiry-reader.ts',
  'bun tests/e2e/expiry.ts',
  'bun tests/e2e/gate-quiet.ts',
  'bun tests/e2e/press.ts',
  'bun tests/e2e/home.ts && bun tests/e2e/webkit-home.ts',
  'bun tests/e2e/delete-account.ts',
  'bun tests/e2e/treatments.ts',
  'bun tests/e2e/first-look.ts',
  'bun tests/e2e/trust-S4.ts',
  'bun tests/e2e/trust-S1.ts',
  'bun tests/e2e/trust-S2.ts',
  'bun tests/e2e/trust-S3-swap.ts',
  'bun tests/e2e/trust-S3-tab.ts',
  'bun tests/e2e/trust-S3-delete.ts',
  'bun tests/e2e/trust-V2.ts',
  'bun tests/e2e/trust-M2.ts',
  'bun tests/e2e/trust-M3.ts',
  'bun tests/e2e/second-device.ts',
  'bun tests/e2e/shown.ts',
  'bun tests/e2e/look-planted.ts',
  'bun tests/e2e/private-images.ts',
  'bun tests/e2e/accounts-two.ts',
  'bun tests/e2e/accounts-other-device.ts',
  'bun tests/e2e/accounts-switch.ts',
  'bun tests/e2e/accounts-remove-one.ts',
  'bun tests/e2e/accounts-delete-one.ts',
  'bun tests/e2e/accounts-planted.ts',
  'bun tests/e2e/accounts-bridge.ts',
  'bun tests/e2e/accounts-idle.ts',
  'bun tests/e2e/accounts-lock-tabs.ts',
  'bun tests/e2e/accounts-naming.ts',
  'bun tests/e2e/accounts-stale-gate.ts',
  'bun tests/e2e/accounts-fork.ts',
  'bun tests/e2e/prompt-table.ts',
  'bun tests/e2e/docs-links.ts',
  'bun tests/e2e/edges.ts',
  'bun tests/e2e/empty-edition.ts',
  'bun tests/e2e/webkit-images.ts',
  'bun tests/e2e/planted-untitled.ts',
];
/** They wait on a limit every other step shares, so they run after them. */
const LAST = ['bun tests/e2e/usage.ts', 'bun tests/e2e/usage-worker.ts'];

const words = process.argv.slice(2);
const wanted = (step: string) => words.length === 0 || words.some((word) => step.includes(word));
const queue = STEPS.filter(wanted);
const last = LAST.filter(wanted);
if (queue.length + last.length === 0) throw new Error(`no step is named ${words.join(' or ')}`);

// A staging or production build answers every local request with a redirect to https.
const { environment } = (await Bun.file(join(ROOT, 'apps/web/dist/server/deployment-record.json')).json()) as { environment: string };
if (environment !== 'local') throw new Error(`apps/web/dist is a ${environment} build: run \`bun run build\` first`);

const serverLog = join(LOGS, 'worker.log');
const log = openSync(serverLog, 'w');
// The layout steps name the commit they measured, and read it from a line of this shape.
const servedLog = join(LOGS, 'served.log');
writeFileSync(servedLog, `now serving ${Bun.spawnSync(['git', 'rev-parse', 'HEAD'], { cwd: ROOT }).stdout.toString().trim()}\n`);
const server = Bun.spawn(['./node_modules/.bin/wrangler', 'dev', '--port', PORT, '--inspector-port', String(Number(PORT) + 1)], { cwd: join(ROOT, 'apps/web'), stdout: log, stderr: log });
const up = () => fetch(`http://127.0.0.1:${PORT}/`, { headers: { host: `manifest.localhost:${PORT}` } }).then((r) => r.ok, () => false);
for (let i = 0; !(await up()); i++) {
  if (i > 120 || server.exitCode !== null) throw new Error(`the Worker did not start; see ${serverLog}`);
  await Bun.sleep(250);
}

async function run(step: string, lane: number, again = ''): Promise<boolean> {
  const started = Date.now();
  const file = join(LOGS, `${step.replace(/[^A-Za-z0-9]+/g, '-').slice(-70)}${again}.log`);
  const out = openSync(file, 'w');
  const env = { ...process.env, BASE_PORT: PORT, PREVIEW_LOG: servedLog, CDP_PORT_OFFSET: String(2000 + lane * 1000), SHORT_PORT: step.includes('.test.ts') ? '8881' : '8885', WEBKIT_PORT: String(8943 + lane), SHOTS: join(LOGS, 'shots', String(lane)) };
  const child = Bun.spawn(['bash', '-c', step], { cwd: ROOT, env, stdout: out, stderr: out, timeout: 9 * 60_000 });
  const ok = (await child.exited) === 0;
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${String(Math.round((Date.now() - started) / 1000)).padStart(4)}s ${step}${again}${ok ? '' : ` ${file}`}`);
  return ok;
}

const began = Date.now();
const failed: string[] = [];
await Promise.all(Array.from({ length: LANES }, async (_, lane) => {
  for (let step = queue.shift(); step; step = queue.shift()) if (!(await run(step, lane))) failed.push(step);
}));
for (const step of last) if (!(await run(step, 0))) failed.push(step);
const broken: string[] = [];
for (const step of failed) if (!(await run(step, 0, '-again'))) broken.push(step);
server.kill();
if (failed.length === 0) rmSync(LOGS, { recursive: true });
console.log(`${broken.length === 0 ? 'PASS' : 'FAIL'} in ${Math.round((Date.now() - began) / 1000)}s${failed.length ? `; needed a second run: ${failed.join(', ')}` : ''}`);
process.exit(broken.length === 0 ? 0 : 1);
