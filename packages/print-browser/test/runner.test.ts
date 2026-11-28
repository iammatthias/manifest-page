import { describe, expect, test } from 'bun:test';
import { PRINT_POLICY } from '@manifest/print';
import { workerRunner, type FromPrintWorker, type PrintWorker, type ToPrintWorker } from '../src/runner';

/** A Worker stand-in that records messages and never answers unless told to. */
function fakeWorker() {
  const sent: ToPrintWorker[] = [];
  const worker: PrintWorker & { terminated: boolean; answer(m: FromPrintWorker): void; crash(): void } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage: (m) => void sent.push(m),
    terminate() {
      this.terminated = true;
    },
    answer(m) {
      this.onmessage?.({ data: m } as MessageEvent<FromPrintWorker>);
    },
    crash() {
      this.onerror?.({} as ErrorEvent);
    },
  };
  return { worker, sent };
}

const input = { kind: 'proof' as const, settings: {} };
const done = (id: number): FromPrintWorker => ({ type: 'done', id, output: { ok: false, error: { code: 'INVALID_ARGUMENT', message: 'x', retryable: false, fieldPath: null, diagnosticCode: null, resolution: null, limitDetails: null } } });

describe('the Worker runner', () => {
  test('an abort answers CANCELLED at once and replaces a Worker that stays silent past 500 ms', async () => {
    const { worker, sent } = fakeWorker();
    const run = workerRunner(() => worker);
    const controller = new AbortController();
    const pending = run(input, controller.signal);
    const started = performance.now();
    controller.abort();
    expect(await pending).toMatchObject({ ok: false, error: { code: 'CANCELLED' } });
    expect(performance.now() - started).toBeLessThan(50);
    expect(sent.map((m) => m.type)).toEqual(['run', 'cancel']);
    expect(worker.terminated).toBe(false);
    await Bun.sleep(PRINT_POLICY.cancelAckMs + 50);
    expect(worker.terminated).toBe(true);
  });

  test('a Worker that stops at a boundary after a cancel is kept for the next job', async () => {
    let created = 0;
    const { worker } = fakeWorker();
    const run = workerRunner(() => (created++, worker));
    const controller = new AbortController();
    const first = run(input, controller.signal);
    controller.abort();
    await first;
    worker.answer(done(1));
    await Bun.sleep(PRINT_POLICY.cancelAckMs + 50);
    expect(worker.terminated).toBe(false);
    const second = run(input, new AbortController().signal);
    worker.answer(done(2));
    expect((await second).ok).toBe(false);
    expect(created).toBe(1);
  });

  test('the ceiling stops the job with PROCESSING_LIMIT and ends the Worker', async () => {
    const { worker } = fakeWorker();
    const result = await workerRunner(() => worker, 30)(input, new AbortController().signal);
    expect(result).toMatchObject({ ok: false, error: { code: 'PROCESSING_LIMIT', diagnosticCode: 'PRINT_DEADLINE' } });
    expect(worker.terminated).toBe(true);
  });

  test('a Worker error is a typed failure, and a Worker that cannot start is an unsupported host', async () => {
    const { worker } = fakeWorker();
    const pending = workerRunner(() => worker)(input, new AbortController().signal);
    worker.crash();
    expect(await pending).toMatchObject({ ok: false, error: { code: 'INTERNAL_ERROR', diagnosticCode: 'PRINT_WORKER_FAILED' } });
    expect(worker.terminated).toBe(true);
    const unsupported = await workerRunner(() => {
      throw new Error('no Worker');
    })(input, new AbortController().signal);
    expect(unsupported).toMatchObject({ ok: false, error: { diagnosticCode: 'PRINT_HOST_UNSUPPORTED' } });
  });
});
