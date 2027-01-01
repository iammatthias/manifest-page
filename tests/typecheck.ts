/**
 * Type-checks tests/. One program needs the DOM, the generated Worker types and Bun's types at once,
 * and there Bun's `typeof fetch` demands a `preconnect` that app source never has (apps/web checks
 * that source without Bun's types). That one diagnostic, outside tests/, is let through; anything else fails.
 */
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
// TypeScript is a pinned dev dependency of the workspaces; the root has none of its own.
const run = Bun.spawnSync([join(root, 'apps/web/node_modules/.bin/tsc'), '-p', 'tests/tsconfig.json', '--pretty', 'false'], { cwd: root });
const output = run.stdout.toString() + run.stderr.toString();
// A diagnostic starts at the margin; its explanation lines are indented under it.
const diagnostics = output.split(/\n(?=\S)/).filter((entry) => entry.trim() !== '');
const expected = (entry: string) => /^(?!tests\/)\S+\(\d+,\d+\): error TS2741: Property 'preconnect' is missing/.test(entry);
const failures = diagnostics.filter((entry) => !expected(entry));

if (failures.length > 0) console.error(failures.join('\n'));
// A compiler that fails without saying why has not checked anything.
if (failures.length > 0 || (run.exitCode !== 0 && diagnostics.length === 0)) process.exit(1);
