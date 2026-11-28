import { svelte } from '@sveltejs/vite-plugin-svelte';
import { type Plugin, defineConfig } from 'vite';

/**
 * micromark's entity decoder has a DOM build that calls document.createElement at import. The
 * reading Worker has no document, so it takes the plain build, as Studio's Worker build does
 * (apps/web/astro.config.ts).
 */
const entityDecoderWithoutDom: Plugin = {
  name: 'manifest:entity-decoder-without-dom',
  enforce: 'pre',
  async resolveId(source, importer, options) {
    if (source !== 'decode-named-character-reference') return null;
    const resolved = await this.resolve(source, importer, { ...options, skipSelf: true });
    return resolved && { ...resolved, id: resolved.id.replace(/index\.dom\.js$/, 'index.js') };
  },
};

// The policy the Studio host serves (MP-SEC-004). The built harness is checked against it.
export const CSP =
  "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [svelte()],
  worker: { format: 'es', plugins: () => [entityDecoderWithoutDom] },
  build: {
    outDir: '../dist-harness',
    emptyOutDir: true,
    // Fonts and icons must arrive as same-origin files, never as data: URIs.
    assetsInlineLimit: 0,
  },
  server: { port: 5199, strictPort: true },
  preview: { port: 5198, strictPort: true, headers: { 'Content-Security-Policy': CSP } },
});
