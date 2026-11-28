/**
 * The module Web Worker entry for reader verification. The host starts this file as a module
 * Worker (with Vite, `import Verifier from '<this file>?worker'` and `() => new Verifier()`) and
 * passes that factory to mountReader as `createWorker`. The page terminates it at the ceiling.
 */
import { serveVerifier } from './run';
import type { VerifierScope } from './verification';

serveVerifier(globalThis as unknown as VerifierScope);
