import { defineConfig } from 'vite';

/** The production reader CSP from the task brief, enforced on `vite preview`. */
export const CSP = "default-src 'none'; script-src 'self'; style-src 'self'; font-src 'self'; img-src 'self' blob:; connect-src 'self'";

export default defineConfig({
  root: import.meta.dirname,
  server: { port: 5180, strictPort: true, fs: { allow: ['../../..'] } },
  preview: { port: 5181, strictPort: true, headers: { 'Content-Security-Policy': CSP, 'Referrer-Policy': 'no-referrer' } },
  build: { outDir: 'dist', emptyOutDir: true, target: 'es2024', modulePreload: { polyfill: false }, assetsInlineLimit: 0 },
});
