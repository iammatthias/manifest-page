// Prints the usage counts (factory/protocol-v2/DESIGN.md section 30): totals per kind, and the
// entries still active per expiry day. Read-only: one SELECT through wrangler.
//
//   bun factory/usage-report.ts local        the database `wrangler dev` writes in this checkout
//   bun factory/usage-report.ts staging      needs `wrangler login`
//   bun factory/usage-report.ts production
//
// The numbers are approximate: see "Known gaps" in the design section.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EXPIRED, NO_EXPIRY, UNKNOWN } from '../apps/web/src/usage/record';
import { USAGE_KINDS, type UsageKind } from '../apps/web/src/usage/shape';

const WEB = join(import.meta.dir, '../apps/web');
const REMOTE: Record<string, string> = { staging: 'manifest-usage-staging', production: 'manifest-usage' };
const QUERY = 'SELECT kind, expiry, SUM(count) AS n FROM usage GROUP BY kind, expiry';

interface Row {
  kind: UsageKind;
  expiry: string;
  n: number;
}

async function rows(environment: string): Promise<Row[]> {
  // A remote database is named, from a folder with no configuration, so wrangler finds it in the
  // account. The local one is the binding of this checkout's own configuration.
  const empty = mkdtempSync(join(tmpdir(), 'manifest-usage-'));
  try {
    const remote = REMOTE[environment];
    const command = remote
      ? { cwd: empty, args: ['d1', 'execute', remote, '--remote'] }
      : { cwd: WEB, args: ['d1', 'execute', 'USAGE', '--local', '--config', 'wrangler.jsonc'] };
    const run = Bun.spawn([join(WEB, 'node_modules/.bin/wrangler'), ...command.args, '--json', '--command', QUERY], { cwd: command.cwd, stdout: 'pipe', stderr: 'pipe' });
    const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
    // Nothing has been counted yet: the endpoint makes the table on its first report.
    if (/no such table/.test(out + err)) return [];
    if (code !== 0) throw new Error(`wrangler could not read the ${environment} database:\n${out}${err}`);
    return (JSON.parse(out) as [{ results: Row[] }])[0].results;
  } finally {
    rmSync(empty, { recursive: true, force: true });
  }
}

const environment = process.argv[2] ?? '';
if (environment !== 'local' && !(environment in REMOTE)) {
  console.error('usage: bun factory/usage-report.ts local|staging|production');
  process.exit(2);
}
const counted = await rows(environment);
const today = new Date().toISOString().slice(0, 10);
const total = (kind: UsageKind, bucket?: (expiry: string) => boolean) => counted.filter((row) => row.kind === kind && (!bucket || bucket(row.expiry))).reduce((sum, row) => sum + row.n, 0);

console.log(`Usage counts, ${environment}, ${today} (UTC). Approximate.\n`);
for (const kind of USAGE_KINDS) console.log(`${kind.padEnd(22)}${String(total(kind)).padStart(8)}`);

// A deletion counted under `unknown` is taken from the entries that never expire, the only bucket it cannot make negative for long.
const live = (expiry: string) => expiry === NO_EXPIRY || expiry === UNKNOWN || (expiry !== EXPIRED && expiry >= today);
const active = (bucket: (expiry: string) => boolean) => total('entry_created', bucket) - total('entry_deleted', bucket);
console.log(`\npasskeys in use       ${String(total('passkey_created') - total('passkey_deleted')).padStart(8)}`);
console.log(`publications in use   ${String(total('publication_created') - total('publication_deleted')).padStart(8)}`);
console.log(`active entries        ${String(active(live)).padStart(8)}   created minus deleted, where the link has not expired`);

console.log('\nActive entries by the day the link expires');
console.log(`${'never'.padEnd(22)}${String(active((expiry) => expiry === NO_EXPIRY)).padStart(8)}`);
const days = [...new Set(counted.map((row) => row.expiry).filter((expiry) => expiry !== NO_EXPIRY && expiry !== UNKNOWN && live(expiry)))].sort();
for (const day of days) console.log(`${day.padEnd(22)}${String(active((expiry) => expiry === day)).padStart(8)}`);
console.log(`${'deleted, day unknown'.padEnd(22)}${String(total('entry_deleted', (expiry) => expiry === UNKNOWN)).padStart(8)}   counted in the total above, in no day's row`);
console.log(`${'expired'.padEnd(22)}${String(total('entry_created', (expiry) => !live(expiry))).padStart(8)}   created, link now expired`);
