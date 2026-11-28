// Saves release-review finding R2: Studio reads an external image's whole body before it checks the size. A stub fetch serves synthetic bytes with no Content-Length.
import { afterAll, beforeAll, expect, test } from 'bun:test';
import type { BrowserMedia } from '../../packages/adapters-browser/src/media/index';
import { TREATMENT_LIMITS } from '../../packages/protocol/src/index';
import { EXTERNAL_REFUSALS, externalAsset } from '../../apps/web/src/studio/treatments';

const LIMIT = TREATMENT_LIMITS.externalBytes;
const CHUNK = 256 * 1024;
const SERVED = LIMIT + 16 * 1024 * 1024;

let pulled = 0;
let result: Awaited<ReturnType<typeof externalAsset>> | null = null;
const realFetch = globalThis.fetch;

beforeAll(async () => {
  const body = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        if (pulled >= SERVED) return controller.close();
        pulled += CHUNK;
        controller.enqueue(new Uint8Array(CHUNK));
      },
    },
    { highWaterMark: 0 },
  );
  globalThis.fetch = (async () => new Response(body, { status: 200 })) as unknown as typeof fetch;
  // The size refusal comes before any decode, so no media adapter is reached.
  result = await externalAsset('https://images.example.com/huge.png', {} as BrowserMedia);
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

test('R2: a body over 20 MB with no Content-Length is refused as too large', () => {
  expect(result).toEqual({ refused: EXTERNAL_REFUSALS.large });
});

test('R2: Studio stops reading an external image within 1 MB past the 20 MB limit', () => {
  expect(pulled).toBeLessThanOrEqual(LIMIT + 1024 * 1024);
});
