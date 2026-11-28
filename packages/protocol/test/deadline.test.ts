// SOFTWARE-KEY FIXTURES. C3: the processing ceiling and cancellation cover every awaited step,
// decompression and the final result. A deadline or abort yields PROCESSING_LIMIT, never a late verdict.
import { afterEach, describe, expect, setSystemTime, spyOn, test } from 'bun:test';
import { gzipSync } from 'node:zlib';
import { gunzipBounded, LIMITS, ProtocolError, type ContentPolicy, type RecordCache } from '../src';
import { cacheOf, inspect, without, world } from './world';

const never = () => new Promise<never>(() => {});

describe('processing limits', async () => {
  const w = await world();
  const config = await w.publication();
  const text = w.document('<p>Deadline</p>');
  const edition = await w.edition(config, 'One', text);
  const bundle = await w.build(w.manifest([await w.listing(config, [edition])]), [config, edition, text]);
  const sparse = without(bundle, text);
  const store = cacheOf(bundle);
  const allow: ContentPolicy = () => ({ ok: true });
  const limited = (result: Awaited<ReturnType<typeof inspect>>) =>
    result.status === 'rejected' ? { code: result.error.code, retryable: result.error.retryable } : result.status;
  const PROCESSING_LIMIT = { code: 'PROCESSING_LIMIT', retryable: true } as const;

  afterEach(() => setSystemTime());

  test('an abort during a cache lookup returns PROCESSING_LIMIT', async () => {
    const controller = new AbortController();
    const cache: RecordCache = {
      get(hash) {
        controller.abort();
        return store.get(hash);
      },
    };
    expect(limited(await inspect(sparse, { cache, contentPolicy: allow, signal: controller.signal }))).toEqual(PROCESSING_LIMIT);
  });

  test('a cache lookup that never settles is cut off at the ceiling', async () => {
    const started = performance.now();
    const cache: RecordCache = { get: never };
    expect(limited(await inspect(sparse, { cache, contentPolicy: allow, processingMilliseconds: 50 }))).toEqual(PROCESSING_LIMIT);
    expect(performance.now() - started).toBeLessThan(2_000);
  }, 5_000);

  test('a content policy that never settles is cut off when the caller aborts', async () => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 20);
    expect(limited(await inspect(bundle, { contentPolicy: never, signal: controller.signal }))).toEqual(PROCESSING_LIMIT);
  }, 5_000);

  test('a rejecting verdict that arrives after an abort is PROCESSING_LIMIT, not a policy failure', async () => {
    const controller = new AbortController();
    const reject: ContentPolicy = () => {
      controller.abort();
      return { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'late' };
    };
    expect(limited(await inspect(bundle, { contentPolicy: reject, signal: controller.signal }))).toEqual(PROCESSING_LIMIT);
  });

  test('a result reached after ten seconds of wall-clock time is PROCESSING_LIMIT', async () => {
    const cache: RecordCache = {
      get(hash) {
        setSystemTime(new Date(Date.now() + LIMITS.bundleProcessingMilliseconds + 1_000));
        return store.get(hash);
      },
    };
    expect(limited(await inspect(sparse, { cache, contentPolicy: allow }))).toEqual(PROCESSING_LIMIT);
  });

  test('the default ceiling is ten seconds', async () => {
    const started = performance.now();
    const cache: RecordCache = { get: never };
    expect(limited(await inspect(sparse, { cache, contentPolicy: allow }))).toEqual(PROCESSING_LIMIT);
    expect(performance.now() - started).toBeGreaterThanOrEqual(LIMITS.bundleProcessingMilliseconds - 50);
  }, 15_000);

  test('an aborted signal stops gzip decoding before it inflates anything', async () => {
    const bytes = new Uint8Array(gzipSync(new Uint8Array(LIMITS.bundleDecodedBytes)));
    const failure = await gunzipBounded(bytes, LIMITS.bundleDecodedBytes, AbortSignal.abort()).then(
      () => 'inflated',
      (error: unknown) => (error instanceof ProtocolError ? error.code : String(error)),
    );
    expect(failure).toBe('PROCESSING_LIMIT');
  });

  // C3 residual: a WebCrypto call that does not settle is held until well past the ceiling. The
  // inspection must settle at the ceiling, not when the held call is finally released.
  const methods = ['digest', 'importKey', 'verify'] as const;
  for (const method of methods) {
    // Digest 37 of the sparse run is the hash that authenticates the cached document.
    for (const nth of method === 'verify' ? [1, 2] : method === 'digest' ? [1, 5, 37] : [1, 5]) {
      for (const [label, run] of [
        ['a full bundle', () => inspect(bundle, { contentPolicy: allow, processingMilliseconds: 40 })],
        ['a sparse bundle with a cache', () => inspect(sparse, { cache: store, contentPolicy: allow, processingMilliseconds: 40 })],
      ] as const) {
        test(`${label}: a held ${method} call number ${nth} is cut off at the ceiling`, async () => {
          const native = crypto.subtle[method].bind(crypto.subtle) as (...args: unknown[]) => Promise<unknown>;
          // An inspection abandoned by an earlier test keeps calling WebCrypto for a moment. Under
          // load one of its calls can take the held slot, and this run then finishes normally. Such
          // an attempt proves nothing either way, so it is repeated once the stray work has drained.
          const attempt = async () => {
            let calls = 0;
            let release = () => {};
            const spy = spyOn(crypto.subtle, method).mockImplementation(((...args: unknown[]) => {
              if (++calls !== nth) return native(...args);
              return new Promise((resolve, reject) => {
                release = () => void native(...args).then(resolve, reject);
              });
            }) as never);
            try {
              const started = performance.now();
              let settledAt: number | null = null;
              const pending = run().then((result) => {
                settledAt = performance.now() - started;
                return result;
              });
              await Bun.sleep(400);
              release();
              return { outcome: limited(await pending), calls, settledAt: settledAt! };
            } finally {
              spy.mockRestore();
            }
          };
          let result = await attempt();
          for (let retry = 0; retry < 4 && result.outcome === 'verified'; retry++) {
            await Bun.sleep(250);
            result = await attempt();
          }
          expect(result.calls).toBeGreaterThanOrEqual(nth);
          expect(result.outcome).toEqual(PROCESSING_LIMIT);
          expect(result.settledAt).toBeLessThan(300);
        }, 10_000);
      }
    }
  }

  test('a pre-aborted signal leaves no unhandled rejection behind', async () => {
    const unhandled: unknown[] = [];
    const listener = (reason: unknown) => unhandled.push(reason);
    process.on('unhandledRejection', listener);
    try {
      expect(limited(await inspect(bundle, { contentPolicy: allow, signal: AbortSignal.abort() }))).toEqual(PROCESSING_LIMIT);
      const store: RecordCache = { get: () => Promise.reject(new Error('late cache failure')) };
      const controller = new AbortController();
      const cache: RecordCache = { get: (hash) => (controller.abort(), store.get(hash)) };
      expect(limited(await inspect(sparse, { cache, contentPolicy: allow, signal: controller.signal }))).toEqual(PROCESSING_LIMIT);
      await Bun.sleep(20);
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', listener);
    }
  });
});
