// Workers a journey starts on a port it owns, and the older Studio it needs to make an older
// database and older links. Every PID started is recorded, and only those (and their children) are
// stopped: never a process found by name.
//
// The older Studio is the real build of OLDER_COMMIT, the last commit whose default build published
// the older format. It is extracted with `git archive` into a cache folder named by the commit,
// installed and built once, and reused by later runs.
import { existsSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const ROOT = join(dirname(import.meta.path), '..', '..');
/** apps/web of this checkout. Its dist is the current build; journeys never build it. */
export const WEB = join(ROOT, 'apps', 'web');
export const OLDER_COMMIT = 'a013ebc';

const log = (line: string) => console.log(`     ${line}`);

export async function descendants(pid: number): Promise<number[]> {
  const table = (await Bun.$`ps -A -o pid=,ppid=`.text()).trim().split('\n').map((row) => row.trim().split(/\s+/).map(Number) as [number, number]);
  const found: number[] = [];
  const walk = (parent: number) => table.filter(([, ppid]) => ppid === parent).forEach(([child]) => (found.push(child!), walk(child!)));
  walk(pid);
  return found;
}

async function run(argv: string[], cwd: string, label: string) {
  const proc = Bun.spawn(argv, { cwd, stdout: 'pipe', stderr: 'pipe' });
  const [code, out, err] = [await proc.exited, await new Response(proc.stdout).text(), await new Response(proc.stderr).text()];
  if (code !== 0) throw new Error(`${label} failed (pid ${proc.pid}):\n${out.slice(-2000)}\n${err.slice(-2000)}`);
}

/** apps/web of the older Studio, built. The first call extracts, installs and builds it (a few minutes). */
export async function olderStudio(): Promise<string> {
  const tree = join(tmpdir(), `manifest-older-studio-${OLDER_COMMIT}`);
  const web = join(tree, 'apps', 'web');
  if (existsSync(join(web, 'dist', 'server', 'wrangler.json'))) return web;
  mkdirSync(tree, { recursive: true });
  await Bun.$`git -C ${ROOT} archive ${OLDER_COMMIT} | tar -x -C ${tree}`.quiet();
  await run(['bun', 'install', '--frozen-lockfile'], tree, 'bun install of the older Studio');
  await run(['bun', 'run', '--cwd', 'apps/web', 'build'], tree, 'the older Studio build');
  log(`built the older Studio at ${OLDER_COMMIT} in ${tree}`);
  return web;
}

/** A Worker (wrangler dev) serving `web`'s dist on `port`, answering at `probe` once started. */
export class OwnWorker {
  #proc: ReturnType<typeof Bun.spawn> | null = null;
  #family: number[] = [];
  readonly started: number[] = [];

  constructor(
    readonly port: string,
    readonly inspectorPort: string,
    readonly probe: string,
  ) {}

  async start(web: string) {
    const proc = Bun.spawn([join(web, 'node_modules', '.bin', 'wrangler'), 'dev', '--port', this.port, '--inspector-port', this.inspectorPort], { cwd: web, stdout: 'ignore', stderr: 'ignore' });
    this.#proc = proc;
    this.started.push(proc.pid);
    for (let i = 0; i < 300; i++) {
      if (await fetch(this.probe, { redirect: 'manual' }).then((r) => r.status > 0, () => false)) break;
      await Bun.sleep(200);
      if (i === 299) throw new Error('the Worker did not start');
    }
    this.#family = [proc.pid, ...(await descendants(proc.pid))];
    log(`Worker for ${web} on ${this.port} (pids ${this.#family.join(',')})`);
  }

  async stop() {
    const proc = this.#proc;
    if (!proc) return;
    const family = [...new Set([...this.#family, ...(await descendants(proc.pid))])];
    for (const pid of [...family].reverse()) {
      try {
        process.kill(pid, 'SIGTERM');
      } catch {}
    }
    await Promise.race([proc.exited, Bun.sleep(5000)]);
    for (const pid of family) {
      try {
        process.kill(pid, 0);
        process.kill(pid, 'SIGKILL');
      } catch {}
    }
    for (let i = 0; i < 50 && (await fetch(this.probe).then(() => true, () => false)); i++) await Bun.sleep(100);
    log(`Worker stopped (pids ${family.join(',')})`);
    this.#proc = null;
  }
}
