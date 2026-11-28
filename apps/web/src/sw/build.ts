// Build step for the service worker and the deployment record. After Astro writes the client and
// server output, it lists the versioned files, derives the build id, bundles `sw.ts` with both, and
// records the generated Worker configuration. It fails the build when that configuration carries any
// key outside an allowlist, any resource binding but the two usage counts use, a static files binding
// other than ASSETS behind the Worker, a plaintext variable outside the five the Worker reads, a
// limiter with other numbers, request logs or traces that are not off, or a workers.dev or preview
// address (MP-ARC-006, MP-OPS-001, factory/amendments.md 2026-11-23).
import { createHash } from 'node:crypto';
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { AstroIntegration } from 'astro';
import { build } from 'vite';
import { SURFACE_ASSETS_PATH } from './policy';
import { studioOnlyAssets, surfaceGraph, type GraphNode } from './surface-assets';

/**
 * The top-level keys of a generated wrangler.json the build accepts, read from the production,
 * staging and local builds (wrangler 4, @astrojs/cloudflare 13). Anything else fails the build, so a
 * binding kind added later is refused until someone names it here.
 */
/** Settings: where the Worker runs and how it is built, never a resource. */
export const SETTING_KEYS = [
  'configPath',
  'userConfigPath',
  'topLevelName',
  'definedEnvironments',
  'targetEnvironment',
  'compatibility_date',
  'compatibility_flags',
  'jsx_factory',
  'jsx_fragment',
  'rules',
  'name',
  'main',
  'routes',
  'assets',
  'workers_dev',
  'preview_urls',
  'vars',
  'upload_source_maps',
  'observability',
  'python_modules',
  'dev',
  'no_bundle',
] as const;

/** Keys wrangler writes for every Worker that would name a binding, a resource or a trigger. Each must be empty. */
export const EMPTY_KEYS = [
  'triggers',
  'durable_objects',
  'workflows',
  'migrations',
  'exports',
  'kv_namespaces',
  'cloudchamber',
  'send_email',
  'queues',
  'connect',
  'r2_buckets',
  'vectorize',
  'ai_search_namespaces',
  'ai_search',
  'agent_memory',
  'hyperdrive',
  'services',
  'analytics_engine_datasets',
  'dispatch_namespaces',
  'mtls_certificates',
  'pipelines',
  'k2',
  'secrets_store_secrets',
  'artifacts',
  'unsafe_hello_world',
  'flagship',
  'worker_loaders',
  'vpc_services',
  'vpc_networks',
  'logfwdr',
  'previews',
] as const;

/**
 * The only resources this project binds: the usage counters and their rate limiter (amendment of
 * 2026-11-23, DESIGN.md section 30). Each key may be empty or hold exactly one entry with this name
 * and no member outside `members`, so a second database, another name or a remote binding is refused.
 */
export const ONE_BINDING: Record<string, { nameKey: string; name: string; members: readonly string[] }> = {
  d1_databases: { nameKey: 'binding', name: 'USAGE', members: ['binding', 'database_name', 'database_id', 'migrations_dir'] },
  ratelimits: { nameKey: 'name', name: 'USAGE_LIMIT', members: ['name', 'namespace_id', 'simple'] },
};

/** The limiter's numbers (DESIGN.md 30.2): 10 requests per 60 seconds for one address. Any other pair is refused. */
export const USAGE_RATE = { limit: 10, period: 60 } as const;

const isUsageRate = (simple: unknown): boolean =>
  typeof simple === 'object' && simple !== null && Object.keys(simple).length === 2 && (simple as Record<string, unknown>)['limit'] === USAGE_RATE.limit && (simple as Record<string, unknown>)['period'] === USAGE_RATE.period;

function isTheOneBinding(key: string, value: unknown): boolean {
  const { nameKey, name, members } = ONE_BINDING[key]!;
  if (!Array.isArray(value) || value.length > 1) return false;
  return value.every(
    (entry) => typeof entry === 'object' && entry !== null && entry[nameKey] === name && Object.keys(entry).every((member) => members.includes(member)) && (key !== 'ratelimits' || isUsageRate(entry.simple)),
  );
}

/**
 * The plaintext variables the Worker reads (surfaces.ts `hostProfile`): the environment, the two
 * host names and the two preview origins. A variable is a binding, and its value is readable by
 * anyone with the account, so any other name is refused, and each value is a string.
 */
export const VARIABLES = ['MANIFEST_ENV', 'READER_HOST', 'STUDIO_HOST', 'PREVIEW_READER_ORIGIN', 'PREVIEW_STUDIO_ORIGIN'] as const;

const areTheVariables = (value: unknown): boolean =>
  value === undefined || (typeof value === 'object' && value !== null && !Array.isArray(value) && Object.entries(value).every(([name, text]) => (VARIABLES as readonly string[]).includes(name) && typeof text === 'string'));

/**
 * Whether request logs and traces are off. They default to on for a new Worker and record each
 * request's URL, so each switch must be present and false: the whole of observability, its logs, its
 * invocation logs, and its traces.
 */
function isObservabilityOff(value: unknown): boolean {
  const o = value as { enabled?: unknown; logs?: { enabled?: unknown; invocation_logs?: unknown }; traces?: { enabled?: unknown } } | undefined;
  return o?.enabled === false && o.logs?.enabled === false && o.logs.invocation_logs === false && o.traces?.enabled === false;
}

/** Whether the static files are bound as ASSETS with the Worker in front of every one (the host checks run before any file is served). */
const areTheAssets = (value: unknown): boolean => {
  const a = value as { binding?: unknown; run_worker_first?: unknown } | undefined;
  return a?.binding === 'ASSETS' && a.run_worker_first === true;
};

/**
 * The only secret this project names: the key of the hashes in the usage tables (DESIGN.md section
 * 30). `secrets` may be absent, or require exactly this name; its value is never in a configuration.
 */
export const ONE_SECRET = 'USAGE_HASH_KEY';

function isTheOneSecret(value: unknown): boolean {
  if (typeof value !== 'object' || value === null || Object.keys(value).some((member) => member !== 'required')) return false;
  const required = (value as { required?: unknown }).required;
  return required === undefined || (Array.isArray(required) && required.every((name) => name === ONE_SECRET) && required.length <= 1);
}

/** Whether a value holds nothing: no entry in any list it contains. */
const isEmpty = (value: unknown): boolean => {
  if (value === undefined || value === null) return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value).every(isEmpty);
  return false;
};

/**
 * What the guard refuses in a generated configuration (MP-ARC-006, MP-OPS-001): a key outside both
 * lists, a binding key that is not empty (or, for the two usage bindings, not exactly that binding
 * with the limiter's numbers), a secret by any name but the usage one, a variable outside VARIABLES,
 * static files not bound as ASSETS behind the Worker, observability that is not switched off in
 * every part, and a `workers_dev` or `preview_urls` that is not false (a workers.dev address or a
 * preview URL would serve the app on a host the passkey is not bound to). The last three are
 * refused when absent too: their defaults are not the closed ones.
 */
export function configRefusals(config: Record<string, unknown>): string[] {
  const settings = new Set<string>(SETTING_KEYS);
  const empty = new Set<string>(EMPTY_KEYS);
  const refused: string[] = [];
  for (const [key, value] of Object.entries(config)) {
    if (key in ONE_BINDING) {
      if (!isTheOneBinding(key, value)) refused.push(key);
    } else if (key === 'secrets') {
      if (!isTheOneSecret(value)) refused.push(key);
    } else if (key === 'vars') {
      if (!areTheVariables(value)) refused.push(key);
    } else if (empty.has(key)) {
      if (!isEmpty(value)) refused.push(key);
    } else if (!settings.has(key)) refused.push(key);
  }
  for (const key of ['workers_dev', 'preview_urls']) if (config[key] !== false) refused.push(`${key} is not false`);
  if (!isObservabilityOff(config['observability'])) refused.push('observability is not off');
  if (!areTheAssets(config['assets'])) refused.push('assets is not ASSETS behind the Worker');
  return refused;
}

export interface DeploymentRecord {
  buildId: string;
  environment: string;
  worker: string;
  vars: Record<string, string>;
  routes: unknown[];
  workersDev: boolean | null;
  assets: { binding: string; runWorkerFirst: unknown };
  /** The resource bindings in the configuration, by name: at most `USAGE` and `USAGE_LIMIT`. */
  storageBindings: string[];
  refused: string[];
}

export function deploymentRecord(config: Record<string, unknown>, buildId: string): DeploymentRecord {
  const assets = (config['assets'] ?? {}) as Record<string, unknown>;
  return {
    buildId,
    environment: String((config['vars'] as Record<string, string> | undefined)?.['MANIFEST_ENV'] ?? ''),
    worker: String(config['name']),
    vars: (config['vars'] ?? {}) as Record<string, string>,
    routes: (config['routes'] ?? []) as unknown[],
    workersDev: typeof config['workers_dev'] === 'boolean' ? config['workers_dev'] : null,
    assets: { binding: String(assets['binding']), runWorkerFirst: assets['run_worker_first'] },
    storageBindings: Object.entries(ONE_BINDING).flatMap(([key, { nameKey }]) => (Array.isArray(config[key]) ? (config[key] as Record<string, unknown>[]).map((entry) => String(entry?.[nameKey])) : [])),
    refused: configRefusals(config),
  };
}

async function filesUnder(directory: string): Promise<string[]> {
  const entries = await readdir(directory, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
}

const BUILD_ID_SLOT = '__MANIFEST_BUILD_ID__';

/** Astro writes a random server-island key into the server entry on every build. */
const RANDOM_KEY = /"key":"[A-Za-z0-9+/]{43}="/g;

/**
 * The build id hashes the service worker script, the names of the versioned files (they carry
 * content hashes) and the server code, which renders the pages, without Astro's random key. The
 * same source builds the same id.
 */
async function buildIdOf(assetPaths: string[], serverDir: string, script: string): Promise<string> {
  const hash = createHash('sha256');
  hash.update(script);
  for (const path of assetPaths) hash.update(path + '\n');
  for (const file of await filesUnder(serverDir)) {
    if (!file.endsWith('.mjs')) continue;
    hash.update(relative(serverDir, file) + '\n');
    hash.update((await readFile(file, 'utf8')).replace(RANDOM_KEY, ''));
  }
  return hash.digest('hex').slice(0, 16);
}

async function bundleServiceWorker(root: string, buildId: string, assets: string[], studioOnly: string[]): Promise<string> {
  const output = await build({
    configFile: false,
    root,
    logLevel: 'warn',
    publicDir: false,
    define: { __MANIFEST_BUILD__: JSON.stringify({ buildId, assets, studioOnly }) },
    build: {
      write: false,
      minify: true,
      lib: { entry: join(root, 'src/sw/sw.ts'), formats: ['iife'], name: 'manifestServiceWorker', fileName: () => 'sw.js' },
    },
  });
  const results = Array.isArray(output) ? output : [output];
  const chunk = results.flatMap((result) => ('output' in result ? result.output : [])).find((file) => file.type === 'chunk');
  if (!chunk || chunk.type !== 'chunk') throw new Error('The service worker bundle is empty');
  return chunk.code;
}

export function serviceWorker(): AstroIntegration {
  let root = '';
  let serverDir = '';
  let assetsDir = '_astro';
  const graph: GraphNode[] = [];
  return {
    name: 'manifest:service-worker',
    hooks: {
      'astro:config:setup': ({ updateConfig }) => {
        updateConfig({ vite: { plugins: [surfaceGraph(graph)] } });
      },
      'astro:config:done': ({ config }) => {
        root = fileURLToPath(config.root);
        serverDir = fileURLToPath(config.build.server);
        assetsDir = config.build.assets;
      },
      'astro:build:done': async ({ dir, logger }) => {
        const clientDir = fileURLToPath(dir);
        const assetPaths = (await filesUnder(join(clientDir, assetsDir))).map((file) => '/' + relative(clientDir, file).split(sep).join('/'));
        const studioOnly = studioOnlyAssets(graph, assetsDir);
        await writeFile(join(clientDir, SURFACE_ASSETS_PATH), JSON.stringify({ studioOnly }) + '\n');
        // The script itself is part of the version, so a change to it alone still makes a new cache.
        const script = await bundleServiceWorker(root, BUILD_ID_SLOT, assetPaths, studioOnly);
        const buildId = process.env['MANIFEST_BUILD_ID'] || (await buildIdOf(assetPaths, serverDir, script));
        await writeFile(join(clientDir, 'sw.js'), script.replace(BUILD_ID_SLOT, buildId));

        const config = JSON.parse(await readFile(join(serverDir, 'wrangler.json'), 'utf8')) as Record<string, unknown>;
        const record = deploymentRecord(config, buildId);
        await writeFile(join(serverDir, 'deployment-record.json'), JSON.stringify(record, null, 2) + '\n');
        if (record.refused.length > 0) {
          throw new Error(`The generated Worker configuration has what this project never deploys: ${record.refused.join(', ')}. A new setting goes in SETTING_KEYS in apps/web/src/sw/build.ts after review.`);
        }
        logger.info(`Service worker for build ${buildId} with ${assetPaths.length} files, ${studioOnly.length} of them Studio's alone; ${record.environment} configuration recorded.`);
      },
    },
  };
}
