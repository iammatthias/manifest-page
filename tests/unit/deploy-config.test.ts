// Builds apps/web for each Cloudflare environment and inspects the Worker configuration that a
// deploy would use (MP-ARC-006, MP-OPS-001). The build runs in a copy of the app folder: the adapter
// writes `.wrangler/deploy/config.json` beside the app it builds, and a `wrangler dev` serving the
// checkout follows that file, so a build in place would point the running preview at this test's output.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configRefusals, deploymentRecord, type DeploymentRecord } from '../../apps/web/src/sw/build';
import { hostProfile } from '../../apps/web/src/surfaces';

const REPO = join(import.meta.dir, '../..');
const ENVIRONMENTS = ['local', 'staging', 'production'] as const;
type Environment = (typeof ENVIRONMENTS)[number];
const USAGE_DATABASES: Record<Environment, string> = { local: 'manifest-usage-local', staging: 'manifest-usage-staging', production: 'manifest-usage' };
const SHORT_DATABASES: Record<Environment, string> = { local: 'manifest-short-local', staging: 'manifest-short-staging', production: 'manifest-short' };

/** What a build writes or caches, and the folders too large to copy: the copy links the app's node_modules and makes its own output. */
const NOT_COPIED = new Set(['dist', '.wrangler', '.astro', 'node_modules', 'screenshots']);

/** The repository's layout with `apps/web` copied and everything beside it linked, so relative imports and the workspace's packages resolve as in the checkout. */
function copyOfWeb(): string {
  const root = mkdtempSync(join(tmpdir(), 'manifest-deploy-'));
  for (const name of readdirSync(REPO)) if (name !== 'apps' && name !== '.git') symlinkSync(join(REPO, name), join(root, name));
  const web = join(root, 'apps/web');
  mkdirSync(web, { recursive: true });
  for (const name of readdirSync(join(REPO, 'apps/web'))) if (!NOT_COPIED.has(name)) cpSync(join(REPO, 'apps/web', name), join(web, name), { recursive: true });
  symlinkSync(join(REPO, 'apps/web/node_modules'), join(web, 'node_modules'));
  return root;
}

const redirectFile = join(REPO, 'apps/web/.wrangler/deploy/config.json');
const redirectBefore = existsSync(redirectFile) ? readFileSync(redirectFile, 'utf8') : null;
const root = copyOfWeb();
const WEB = join(root, 'apps/web');
const generated = {} as Record<Environment, { config: Record<string, any>; record: DeploymentRecord; hasServiceWorker: boolean; probeFiles: string[] }>;

beforeAll(async () => {
  for (const environment of ENVIRONMENTS) {
    const dir = join(root, 'out', environment);
    const script = environment === 'local' ? 'build' : `build:${environment}`;
    const run = Bun.spawn(['bun', 'run', script, '--outDir', dir], { cwd: WEB, stdout: 'pipe', stderr: 'pipe' });
    if ((await run.exited) !== 0) throw new Error(`${script} failed: ${await new Response(run.stderr).text()}`);
    generated[environment] = {
      config: JSON.parse(readFileSync(join(dir, 'server/wrangler.json'), 'utf8')),
      record: JSON.parse(readFileSync(join(dir, 'server/deployment-record.json'), 'utf8')),
      hasServiceWorker: existsSync(join(dir, 'client/sw.js')),
      probeFiles: readdirSync(join(dir, 'client/_astro')).filter((name) => name.startsWith('ProbePage')),
    };
  }
}, 120_000);

afterAll(() => rmSync(root, { recursive: true, force: true }));

describe('generated Worker configuration', () => {
  test('production is one Worker for both custom domains with the production profile', () => {
    const { config, record } = generated.production;
    expect(config['targetEnvironment']).toBe('production');
    expect(config['name']).toBe('manifest-page');
    expect(config['routes']).toEqual([
      { pattern: 'manifest.page', custom_domain: true },
      { pattern: 'studio.manifest.page', custom_domain: true },
    ]);
    expect(config['workers_dev']).toBe(false);
    expect(config['vars']).toMatchObject({ MANIFEST_ENV: 'production', READER_HOST: 'manifest.page', STUDIO_HOST: 'studio.manifest.page' });
    expect(hostProfile(config['vars'])).toEqual({ environment: 'production', scheme: 'https:', reader: 'manifest.page', studio: 'studio.manifest.page' });
    expect(record).toEqual(deploymentRecord(config, record.buildId));
  });

  test('staging is its own Worker on its own hostnames, with the staging profile', () => {
    const { config } = generated.staging;
    expect(config['targetEnvironment']).toBe('staging');
    expect(config['name']).toBe('manifest-page-staging');
    expect(config['routes'].map((route: { pattern: string }) => route.pattern)).toEqual(['staging.manifest.page', 'studio.staging.manifest.page']);
    expect(config['vars']).toMatchObject({ MANIFEST_ENV: 'staging' });
    const profile = hostProfile(config['vars']);
    expect(profile.environment).toBe('staging');
    expect([profile.reader, profile.studio]).not.toContain('manifest.page');
    expect([profile.reader, profile.studio]).not.toContain('studio.manifest.page');
  });

  test('the local build keeps the local profile and no routes', () => {
    const { config } = generated.local;
    expect(config['name']).toBe('manifest-page-local');
    expect(config['routes'] ?? []).toEqual([]);
    expect(config['vars']['MANIFEST_ENV']).toBe('local');
  });

  test.each(ENVIRONMENTS)('%s has static assets in front of the Worker and no binding but the usage and short-link databases, their limiters and one cron', (environment) => {
    const { config, record, hasServiceWorker } = generated[environment];
    expect(config['assets']).toMatchObject({ binding: 'ASSETS', run_worker_first: true });
    expect(configRefusals(config)).toEqual([]);
    expect(record.refused).toEqual([]);
    expect(config['images']).toBeUndefined();
    expect(config['kv_namespaces'] ?? []).toEqual([]);
    expect(config['d1_databases'].map((database: { binding: string; database_name: string }) => [database.binding, database.database_name])).toEqual([
      ['USAGE', USAGE_DATABASES[environment]],
      ['SHORT', SHORT_DATABASES[environment]],
    ]);
    expect(config['ratelimits'].map((limiter: { name: string; simple: unknown }) => [limiter.name, limiter.simple])).toEqual([
      ['USAGE_LIMIT', { limit: 10, period: 60 }],
      ['SHORT_LIMIT_WRITE', { limit: 20, period: 60 }],
      ['SHORT_LIMIT_READ', { limit: 60, period: 60 }],
    ]);
    expect(record.storageBindings).toEqual(['USAGE', 'SHORT', 'USAGE_LIMIT', 'SHORT_LIMIT_WRITE', 'SHORT_LIMIT_READ']);
    expect(config['secrets']).toEqual({ required: ['USAGE_HASH_KEY', 'SHORT_NONCE_KEY'] });
    expect(config['triggers']).toEqual({ crons: ['17 4 * * *'] });
    expect(config['r2_buckets'] ?? []).toEqual([]);
    expect(hasServiceWorker).toBe(true);
  });

  test.each(ENVIRONMENTS)('%s sends no request log or trace to Cloudflare and has no workers.dev or preview address', (environment) => {
    const { config } = generated[environment];
    expect(config['observability']).toMatchObject({ enabled: false, logs: { enabled: false, invocation_logs: false }, traces: { enabled: false } });
    expect(config['workers_dev']).toBe(false);
    expect(config['preview_urls']).toBe(false);
  });

  test('only a production build leaves out the passkey storage probe and its files (review W2)', () => {
    expect(generated.production.probeFiles).toEqual([]);
    expect(generated.staging.probeFiles.length).toBeGreaterThan(0);
    expect(generated.local.probeFiles.length).toBeGreaterThan(0);
  });

  test('each environment has its own databases and its own limiter counters', () => {
    const namespaces = ENVIRONMENTS.flatMap((environment) => generated[environment].config['ratelimits'].map((limiter: { namespace_id: string }) => limiter.namespace_id));
    expect(new Set(namespaces).size).toBe(namespaces.length);
    expect(new Set([...Object.values(USAGE_DATABASES), ...Object.values(SHORT_DATABASES)]).size).toBe(2 * ENVIRONMENTS.length);
  });

  test('staging and production name their own admin by publisher and key; local names none', async () => {
    const { adminsOf } = await import('../../apps/web/src/short/server');
    expect(generated.local.config['vars']['SHORT_LINK_ADMINS']).toBe('');
    const staging = await adminsOf(generated.staging.config['vars']['SHORT_LINK_ADMINS']);
    const production = await adminsOf(generated.production.config['vars']['SHORT_LINK_ADMINS']);
    expect(staging.ok && staging.entries.map((e) => [e.publisher, e.keys.map((k) => k.keyId)])).toEqual([['OlUNsKOu70c8KT0PkQM5yPqGMWGriROx8-p78ouV5U0', ['gM-4xZaGGlK0CE3Pm3e-1dWvxebfhwgmOyPbQSEuu88']]]);
    expect(production.ok && production.entries.map((e) => [e.publisher, e.keys.map((k) => k.keyId)])).toEqual([['Xykut_VM3C6dUw1bH2xCo_eu8tcF9kHk4k-K30DwPn0', ['nJX0ZDJpm-JmvvEBmJ3UFYfgWuxx6jS5D0KkOBaxCXI']]]);
  });

  /** The closed settings every configuration must carry: no workers.dev or preview address, no log or trace, static files behind the Worker. */
  const closed = {
    workers_dev: false,
    preview_urls: false,
    observability: { enabled: false, logs: { enabled: false, invocation_logs: false }, traces: { enabled: false } },
    assets: { binding: 'ASSETS', run_worker_first: true },
  };

  test('the guard refuses request logs or traces in any part, a variable the Worker does not read, other limiter numbers, and static files under another binding or in front of the Worker (fix review F6)', () => {
    expect(configRefusals(closed)).toEqual([]);
    const { observability, assets, ...rest } = closed;
    expect(configRefusals(rest)).toEqual(['observability is not off', 'assets is not ASSETS behind the Worker']);
    expect(configRefusals({ ...closed, observability: { enabled: true, logs: { enabled: true, invocation_logs: true } } })).toEqual(['observability is not off']);
    expect(configRefusals({ ...closed, observability: { ...observability, logs: { enabled: false, invocation_logs: true } } })).toEqual(['observability is not off']);
    expect(configRefusals({ ...closed, observability: { ...observability, traces: { enabled: true } } })).toEqual(['observability is not off']);
    expect(configRefusals({ ...closed, observability: { enabled: false } })).toEqual(['observability is not off']);
    const vars = { MANIFEST_ENV: 'staging', READER_HOST: 'staging.manifest.page', STUDIO_HOST: 'studio.staging.manifest.page', PREVIEW_READER_ORIGIN: '', PREVIEW_STUDIO_ORIGIN: '' };
    expect(configRefusals({ ...closed, vars })).toEqual([]);
    expect(configRefusals({ ...closed, vars: { ...vars, API_TOKEN: 'a value' } })).toEqual(['vars']);
    expect(configRefusals({ ...closed, vars: { ...vars, READER_HOST: { nested: true } } })).toEqual(['vars']);
    const limiter = { name: 'USAGE_LIMIT', namespace_id: '4202', simple: { limit: 10, period: 60 } };
    expect(configRefusals({ ...closed, ratelimits: [{ ...limiter, simple: { limit: 100000, period: 10 } }] })).toEqual(['ratelimits']);
    expect(configRefusals({ ...closed, ratelimits: [{ ...limiter, simple: { limit: 10, period: 60, burst: 5 } }] })).toEqual(['ratelimits']);
    expect(configRefusals({ ...closed, ratelimits: [{ name: 'USAGE_LIMIT', namespace_id: '4202' }] })).toEqual(['ratelimits']);
    expect(configRefusals({ ...closed, assets: { ...assets, binding: 'FILES' } })).toEqual(['assets is not ASSETS behind the Worker']);
    expect(configRefusals({ ...closed, assets: { ...assets, run_worker_first: false } })).toEqual(['assets is not ASSETS behind the Worker']);
  });

  test('the binding check flags a KV, Images, R2 or session binding, and any D1 or limiter but the usage ones', () => {
    const usage = { binding: 'USAGE', database_name: 'manifest-usage' };
    const limiter = { name: 'USAGE_LIMIT', namespace_id: '4203', simple: { limit: 10, period: 60 } };
    expect(configRefusals({ ...closed, d1_databases: [usage], ratelimits: [limiter] })).toEqual([]);
    expect(configRefusals({ ...closed, d1_databases: [{ ...usage, binding: 'DB' }], ratelimits: [limiter, limiter] })).toEqual(['d1_databases', 'ratelimits']);
    expect(configRefusals({ ...closed, d1_databases: [usage, usage] })).toEqual(['d1_databases']);
    expect(configRefusals({ ...closed, kv_namespaces: [{ binding: 'SESSION' }], images: { binding: 'IMAGES' } })).toEqual(['kv_namespaces', 'images']);
    expect(configRefusals({ ...closed, d1_databases: [{}], r2_buckets: [{}], durable_objects: { bindings: [] } })).toEqual(['d1_databases', 'r2_buckets']);
  });
  test('the binding check allows the short-link database, its two limiters at their numbers and one cron, and nothing more', () => {
    const short = { binding: 'SHORT', database_name: 'manifest-short' };
    const write = { name: 'SHORT_LIMIT_WRITE', namespace_id: '4213', simple: { limit: 20, period: 60 } };
    const read = { name: 'SHORT_LIMIT_READ', namespace_id: '4223', simple: { limit: 60, period: 60 } };
    expect(configRefusals({ ...closed, d1_databases: [short], ratelimits: [write, read], triggers: { crons: ['17 4 * * *'] } })).toEqual([]);
    expect(configRefusals({ ...closed, d1_databases: [short, short] })).toEqual(['d1_databases']);
    expect(configRefusals({ ...closed, ratelimits: [{ ...write, simple: { limit: 60, period: 60 } }] })).toEqual(['ratelimits']);
    expect(configRefusals({ ...closed, triggers: { crons: ['17 4 * * *', '0 * * * *'] } })).toEqual(['triggers']);
    expect(configRefusals({ ...closed, triggers: { crons: [] } })).toEqual([]);
    expect(configRefusals({ ...closed, vars: { SHORT_LINK_ADMINS: '[]' } })).toEqual([]);
  });

  test('the binding check allows the usage and short-link secrets by name, and no other secret or member', () => {
    expect(configRefusals({ ...closed, secrets: { required: ['USAGE_HASH_KEY'] } })).toEqual([]);
    expect(configRefusals({ ...closed, secrets: { required: ['USAGE_HASH_KEY', 'SHORT_NONCE_KEY'] } })).toEqual([]);
    expect(configRefusals({ ...closed, secrets: { required: ['SHORT_NONCE_KEY', 'SHORT_NONCE_KEY'] } })).toEqual(['secrets']);
    expect(configRefusals({ ...closed, secrets: {} })).toEqual([]);
    expect(configRefusals({ ...closed, secrets: { required: ['USAGE_HASH_KEY', 'API_TOKEN'] } })).toEqual(['secrets']);
    expect(configRefusals({ ...closed, secrets: { required: ['API_TOKEN'] } })).toEqual(['secrets']);
    expect(configRefusals({ ...closed, secrets: { required: ['USAGE_HASH_KEY'], USAGE_HASH_KEY: 'a value' } })).toEqual(['secrets']);
  });

});

test('the build left the checkout’s deploy redirect alone', () => {
  expect(existsSync(redirectFile) ? readFileSync(redirectFile, 'utf8') : null).toBe(redirectBefore);
});
