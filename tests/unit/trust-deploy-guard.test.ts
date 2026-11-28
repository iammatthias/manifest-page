// Saves release-review finding W1: the build's binding guard is a denylist and ignores workers_dev. No Cloudflare account is used; the guard runs on a written configuration.
import { beforeAll, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { serviceWorker } from '../../apps/web/src/sw/build';

const WEB = join(import.meta.dir, '../../apps/web');

/** The keys of a generated production wrangler.json, with every binding list empty. */
const BASE: Record<string, unknown> = {
  name: 'manifest-page',
  main: 'entry.mjs',
  compatibility_date: '2026-11-01',
  compatibility_flags: [],
  assets: { binding: 'ASSETS', run_worker_first: true, directory: '../client' },
  routes: [
    { pattern: 'manifest.page', custom_domain: true },
    { pattern: 'studio.manifest.page', custom_domain: true },
  ],
  workers_dev: false,
  preview_urls: false,
  vars: { MANIFEST_ENV: 'production', READER_HOST: 'manifest.page', STUDIO_HOST: 'studio.manifest.page' },
  durable_objects: { bindings: [] },
  kv_namespaces: [],
  queues: { producers: [], consumers: [] },
  r2_buckets: [],
  d1_databases: [],
  vectorize: [],
  hyperdrive: [],
  services: [],
  analytics_engine_datasets: [],
  secrets_store_secrets: [],
  observability: { enabled: false, logs: { enabled: false, invocation_logs: false }, traces: { enabled: false } },
};

/** Runs the integration's build-done hook, which writes the deployment record and is the guard, over `config`. */
async function guard(config: Record<string, unknown>): Promise<'accepted' | 'refused'> {
  const out = mkdtempSync(join(tmpdir(), 'manifest-guard-'));
  try {
    const server = join(out, 'server');
    const client = join(out, 'client');
    mkdirSync(server, { recursive: true });
    mkdirSync(join(client, '_astro'), { recursive: true });
    writeFileSync(join(client, '_astro', 'page.js'), '');
    writeFileSync(join(server, 'wrangler.json'), JSON.stringify(config));
    const hooks = serviceWorker().hooks as Record<string, (options: unknown) => unknown>;
    await hooks['astro:config:done']!({ config: { root: pathToFileURL(WEB + '/'), build: { server: pathToFileURL(server + '/'), assets: '_astro' } } });
    const logger = { info() {}, warn() {}, error() {} };
    return await Promise.resolve(hooks['astro:build:done']!({ dir: pathToFileURL(client + '/'), logger })).then(
      () => 'accepted' as const,
      () => 'refused' as const,
    );
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

const USAGE = { binding: 'USAGE', database_name: 'manifest-usage', migrations_dir: '../../migrations' };
const USAGE_LIMIT = { name: 'USAGE_LIMIT', namespace_id: '4203', simple: { limit: 10, period: 60 } };

const results: Record<string, 'accepted' | 'refused'> = {};

beforeAll(async () => {
  results['base'] = await guard(BASE);
  results['kv'] = await guard({ ...BASE, kv_namespaces: [{ binding: 'SESSION', id: 'x' }] });
  results['ai'] = await guard({ ...BASE, ai: { binding: 'AI' } });
  results['workers_dev'] = await guard({ ...BASE, workers_dev: true });
  results['preview_urls'] = await guard({ ...BASE, preview_urls: true });
  results['usage'] = await guard({ ...BASE, d1_databases: [USAGE], ratelimits: [USAGE_LIMIT] });
  results['d1 by another name'] = await guard({ ...BASE, d1_databases: [{ ...USAGE, binding: 'DB' }] });
  results['a second d1'] = await guard({ ...BASE, d1_databases: [USAGE, { ...USAGE, database_name: 'other' }] });
  results['a remote d1'] = await guard({ ...BASE, d1_databases: [{ ...USAGE, remote: true }] });
  results['a limiter by another name'] = await guard({ ...BASE, ratelimits: [{ ...USAGE_LIMIT, name: 'LIMITER' }] });
  results['a second limiter'] = await guard({ ...BASE, ratelimits: [USAGE_LIMIT, { ...USAGE_LIMIT, namespace_id: '9' }] });
  results['the usage secret'] = await guard({ ...BASE, d1_databases: [USAGE], ratelimits: [USAGE_LIMIT], secrets: { required: ['USAGE_HASH_KEY'] } });
  results['a secret by another name'] = await guard({ ...BASE, secrets: { required: ['API_TOKEN'] } });
  results['r2'] = await guard({ ...BASE, d1_databases: [USAGE], r2_buckets: [{ binding: 'FILES', bucket_name: 'files' }] });
}, 60_000);

test('W1: the guard accepts the production configuration and refuses a KV binding', () => {
  expect(results['base']).toBe('accepted');
  expect(results['kv']).toBe('refused');
});

test('W1: the guard refuses an AI binding, which its list does not name', () => {
  expect(results['ai']).toBe('refused');
});

test('W1: the guard refuses workers_dev: true', () => {
  expect(results['workers_dev']).toBe('refused');
});

test('W1: the guard refuses preview_urls: true', () => {
  expect(results['preview_urls']).toBe('refused');
});

test('the guard accepts the usage database and its limiter, each by its one name', () => {
  expect(results['usage']).toBe('accepted');
});

test('the guard accepts the usage secret by its one name', () => {
  expect(results['the usage secret']).toBe('accepted');
});

test.each(['d1 by another name', 'a second d1', 'a remote d1', 'a limiter by another name', 'a second limiter', 'a secret by another name', 'r2'])('the guard refuses %s', (name) => {
  expect(results[name]).toBe('refused');
});
