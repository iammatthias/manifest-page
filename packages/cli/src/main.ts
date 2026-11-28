import { readFileSync } from 'node:fs';
import { runCli } from './cli';
import { terminalApproval } from './terminal';
import { platformVault } from './vault';

const code = await runCli(process.argv.slice(2), {
  cwd: process.cwd(),
  out: (text) => process.stdout.write(`${text}\n`),
  err: (text) => process.stderr.write(`${text}\n`),
  stdin: () => readFileSync(0, 'utf8'),
  vault: platformVault(),
  approve: terminalApproval,
});
process.exitCode = code;
