import cloudflare from '@astrojs/cloudflare';
import svelte from '@astrojs/svelte';
import { defineConfig } from 'astro/config';
import type { AstroIntegration } from 'astro';
import type { Plugin } from 'vite';
import { serviceWorker } from './src/sw/build';

/**
 * micromark's entity decoder has a DOM build that calls document.createElement at import. Vite
 * resolves it under the browser condition, so a Worker that compiles Markdown gets the plain build.
 *
 * A build applies this to the Worker bundle (`worker.plugins`). The dev server never runs those:
 * it pre-bundles dependencies once, for the page, and the Workers import the same chunks. So the
 * plugin also runs inside the dependency pre-bundle (`optimizeDeps.rolldownOptions`) and in the
 * dev pipeline. Without that the analysis and compile Workers die on load in dev with "document
 * is not defined" and every draft opens in Markdown. An id resolved in dev can end in
 * `?v=<hash>`, so the build's file name is matched before a query.
 *
 * Do not use `optimizeDeps.exclude` for this: it also applies to the server-side pre-bundle, which
 * then cannot resolve the package, and every page answers 500.
 */
const entityDecoderWithoutDom: Plugin = {
  name: 'manifest:entity-decoder-without-dom',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (source !== 'decode-named-character-reference') return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    return resolved && { ...resolved, id: resolved.id.replace(/index\.dom\.js(?=\?|$)/, 'index.js') };
  },
};

/**
 * The reader imports `@manifest/protocol/v2` for `inspectLink`, and that index re-exports the passkey
 * value modules. Their top level is only constants, but some are calls (`new Uint8Array`,
 * `new TextEncoder`), so the bundler kept them for their effects and the reader's page loaded the
 * chunk that holds Studio's value code. The reader never reads a passkey value. Marking these two
 * modules free of side effects lets the reader leave them out; Studio, which calls them, keeps them.
 * Keep their top level free of anything with an effect.
 */
const valueModulesArePure: Plugin = {
  name: 'manifest:value-modules-are-pure',
  apply: 'build',
  transform(code, id) {
    return /packages[\\/]protocol[\\/]src[\\/]v2[\\/]value(-key)?\.ts$/.test(id) ? { code, map: null, moduleSideEffects: false } : null;
  },
};

/**
 * The passkey storage probe is a test tool for local and staging builds (surfaces.ts routeFor).
 * A production build leaves the page out, so neither its route nor its script and stylesheet exist.
 */
const probePage: AstroIntegration = {
  name: 'manifest:probe-page',
  hooks: {
    'astro:config:setup': ({ injectRoute }) => {
      if (process.env['CLOUDFLARE_ENV'] !== 'production') injectRoute({ pattern: '/studio/probe', entrypoint: './src/probe/ProbePage.astro' });
    },
  },
};

export default defineConfig({
  output: 'server',
  session: false,
  adapter: cloudflare({ imageService: 'passthrough' }),
  integrations: [svelte(), serviceWorker(), probePage],
  build: { inlineStylesheets: 'never' },
  // Shiki writes style attributes, which the content security policy blocks. The public documents
  // keep straight quotes.
  markdown: { syntaxHighlight: false, smartypants: false },
  server: { port: 4321 },
  vite: {
    build: { assetsInlineLimit: 0 },
    resolve: { dedupe: ['svelte'] },
    // The Markdown compiler runs in a module Worker for draft preview.
    worker: { format: 'es', plugins: () => [entityDecoderWithoutDom] },
    // Dev only (see the plugin's comment). A build is unchanged: the page keeps the DOM build and
    // the Worker bundle gets the plain one.
    plugins: [{ ...entityDecoderWithoutDom, apply: 'serve' }, valueModulesArePure],
    optimizeDeps: { rolldownOptions: { plugins: [entityDecoderWithoutDom] } },
  },
  devToolbar: { enabled: false },
});
