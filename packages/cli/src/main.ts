import { readFileSync } from 'node:fs';
import { runCli } from './cli';
import { terminalApproval } from './terminal';
import { platformVault } from './vault';
import { version } from '../package.json';

// The release tag is `cli-v` and this version; the release workflow refuses a tag that differs.
if (process.argv[2] === '--version') {
  process.stdout.write(`manifest ${version}\n`);
  process.exit(0);
}

const code = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  stdin: () => readFileSync(0, 'utf8'),
  vault: platformVault(),
  approve: terminalApproval,
  fetch,
});
process.exitCode = code;
