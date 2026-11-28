import { imageHostScope } from '../src/image-host';

(globalThis as unknown as { imageHost: unknown }).imageHost = { imageHostScope };
