// Bundled into Chromium by links-chromium.test.ts.
import { checkLink } from '../src/policy';

(globalThis as { policy?: unknown }).policy = { checkLink };
