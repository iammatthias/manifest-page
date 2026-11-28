// The reference model in factory/protocol-v2 (DESIGN.md's measurement code), loaded for differential
// checks only. It is imported dynamically because it does not type-check under this package's strict
// settings, and it is never imported by src/.
import { join } from 'node:path';

const MODEL = join(import.meta.dir, '../../../../factory/protocol-v2');

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Loose = any;

/** factory/protocol-v2/v2.ts, which also re-exports the model's tree helpers. */
export const modelV2 = (): Promise<Loose> => import(join(MODEL, 'v2.ts'));
/** factory/protocol-v2/es256.ts, the deterministic software-key signer the vectors were made with. */
export const modelSigner = (): Promise<Loose> => import(join(MODEL, 'es256.ts'));
/** factory/protocol-v2/tree.ts. */
export const modelTree = (): Promise<Loose> => import(join(MODEL, 'tree.ts'));
