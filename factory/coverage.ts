// Checks factory/coverage.tsv against spec/requirements.json and prints the coverage counts.
//
//   bun factory/coverage.ts [path to a coverage TSV, default factory/coverage.tsv]
//
// `where` holds repository paths separated by semicolons. `evidence` holds entries separated by
// semicolons, each `path` or `path::name`. A name must appear verbatim in that file. Every
// evidence entry of a done row must carry a name, so a done row always points at a test or
// journey check that exists.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const columns = ['id', 'scope', 'status', 'where', 'evidence', 'gap', 'owner_only'] as const;
const statuses = ['done', 'untested', 'partial', 'missing', 'blocked-owner'] as const;
type Status = (typeof statuses)[number];
type Scope = 'core' | 'optional';
type Row = Record<(typeof columns)[number], string>;

const requirements = (JSON.parse(readFileSync(join(root, 'spec/requirements.json'), 'utf8')) as {
  requirements: { id: string; release_scope: string }[];
}).requirements;
const scopeOf = new Map(requirements.map((r) => [r.id, (r.release_scope === 'core' ? 'core' : 'optional') as Scope]));

const errors: string[] = [];
const [header, ...lines] = readFileSync(process.argv[2] ?? join(root, 'factory/coverage.tsv'), 'utf8').split('\n').filter((l) => l.length > 0);
if (header !== columns.join('\t')) errors.push(`header must be: ${columns.join(' ')}`);

const rows: Row[] = [];
for (const [i, line] of lines.entries()) {
  const cells = line.split('\t');
  if (cells.length !== columns.length) {
    errors.push(`line ${i + 2}: ${cells.length} cells, expected ${columns.length}`);
    continue;
  }
  rows.push(Object.fromEntries(columns.map((c, j) => [c, cells[j]!.trim()])) as Row);
}

const list = (cell: string) => cell.split(';').map((s) => s.trim()).filter(Boolean);
const fileCache = new Map<string, string>();
const read = (path: string) => {
  if (!fileCache.has(path)) fileCache.set(path, readFileSync(join(root, path), 'utf8'));
  return fileCache.get(path)!;
};

const seen = new Set<string>();
for (const row of rows) {
  const at = row.id;
  if (seen.has(at)) errors.push(`${at}: duplicated`);
  seen.add(at);
  const scope = scopeOf.get(at);
  if (!scope) errors.push(`${at}: not in spec/requirements.json`);
  else if (row.scope !== scope) errors.push(`${at}: scope is ${row.scope}, spec says ${scope}`);
  if (!statuses.includes(row.status as Status)) errors.push(`${at}: status "${row.status}" is not one of ${statuses.join(', ')}`);
  if (row.status === 'done' && (!row.where || !row.evidence)) errors.push(`${at}: done needs where and evidence`);
  if (row.status === 'done' && row.gap) errors.push(`${at}: done must have an empty gap`);
  if (['partial', 'missing', 'untested'].includes(row.status) && !row.gap) errors.push(`${at}: ${row.status} needs a gap`);
  if (row.status === 'blocked-owner' && !row.owner_only) errors.push(`${at}: blocked-owner needs owner_only`);
  for (const path of list(row.where)) if (!existsSync(join(root, path))) errors.push(`${at}: where path ${path} does not exist`);
  for (const entry of list(row.evidence)) {
    const [path, name] = entry.split('::').map((s) => s.trim()) as [string, string | undefined];
    if (row.status === 'done' && !name) errors.push(`${at}: done evidence ${path} must name a test as path::name`);
    if (!existsSync(join(root, path))) errors.push(`${at}: evidence path ${path} does not exist`);
    else if (name && !read(path).includes(name)) errors.push(`${at}: evidence name "${name}" not found in ${path}`);
  }
}
for (const id of scopeOf.keys()) if (!seen.has(id)) errors.push(`${id}: missing from coverage.tsv`);

if (errors.length > 0) {
  for (const e of errors) console.error(e);
  console.error(`\n${errors.length} problems`);
  process.exit(1);
}

function table(title: string, key: (r: Row) => string) {
  const counts = new Map<string, Map<string, number>>();
  for (const r of rows) {
    const k = key(r);
    if (!counts.has(k)) counts.set(k, new Map());
    counts.get(k)!.set(r.status, (counts.get(k)!.get(r.status) ?? 0) + 1);
  }
  console.log(`\n${title}`);
  console.log(['', ...statuses, 'total'].map((s) => s.padStart(14)).join(''));
  for (const [k, m] of [...counts].sort(([a], [b]) => a.localeCompare(b))) {
    const total = [...m.values()].reduce((a, b) => a + b, 0);
    console.log([k, ...statuses.map((s) => String(m.get(s) ?? 0)), String(total)].map((s) => s.padStart(14)).join(''));
  }
}

table('By scope', (r) => r.scope);
table('By prefix', (r) => r.id.split('-')[1]!);
const open = rows.filter((r) => r.scope === 'core' && r.status !== 'done' && r.status !== 'blocked-owner');
console.log(`\nCore rows not done and not blocked-owner: ${open.length}`);
for (const r of open) console.log(`${r.id}\t${r.status}\t${r.gap}`);
