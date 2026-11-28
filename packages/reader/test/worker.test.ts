// SOFTWARE-KEY FIXTURES: links here are signed by test/support/entry.ts, never by a passkey.
// C3: verification runs in a Worker the page terminates at the ceiling.
import { describe, expect, test } from 'bun:test';
import { ProtocolError, type Digest } from '@manifest/protocol';
import { encodeLinkFile } from '@manifest/protocol/v2';
import { serveVerifier, verifySource, type CreateVerifierWorker, type FromVerifier, type ToVerifier, type VerifierScope, type VerifierWorker } from '../src';
import { cloneLink, signEntry } from './support/entry';
import { PROFILE } from './support/sign';

const signed = await signEntry({ title: 'Kept', html: '<p>Checked in a Worker.</p>' });
const url = signed.url;

/** Runs serveVerifier on this thread, cloning every message both ways as postMessage would. */
function clonedWorker(seen: FromVerifier[] = []): VerifierWorker & { terminated: boolean } {
  const page: VerifierWorker & { terminated: boolean } = {
    terminated: false,
    onmessage: null,
    onerror: null,
    postMessage(message: ToVerifier) {
      const data = structuredClone(message);
      queueMicrotask(() => scope.onmessage?.({ data } as MessageEvent<ToVerifier>));
    },
    terminate() {
      page.terminated = true;
    },
  };
  const scope: VerifierScope = {
    onmessage: null,
    postMessage(message) {
      seen.push(message);
      if (page.terminated) return;
      const data = structuredClone(message);
      queueMicrotask(() => page.onmessage?.({ data } as MessageEvent<FromVerifier>));
    },
  };
  serveVerifier(scope);
  return page;
}

/** Throws on anything structured cloning would change: functions, class instances, symbols. Parsed protocol JSON has null prototypes. */
function assertPlain(value: unknown, path = '$'): void {
  if (value === null || ['string', 'number', 'boolean', 'undefined'].includes(typeof value)) return;
  if (typeof value !== 'object') throw new Error(`${path} is a ${typeof value}`);
  const prototype = Object.getPrototypeOf(value);
  if (value instanceof Uint8Array && prototype === Uint8Array.prototype) return;
  if (prototype === Map.prototype) {
    for (const [key, member] of value as Map<unknown, unknown>) {
      assertPlain(key, `${path}.key`);
      assertPlain(member, `${path}.get(${String(key)})`);
    }
    return;
  }
  if (prototype !== null && prototype !== Object.prototype && prototype !== Array.prototype) throw new Error(`${path} has prototype ${prototype?.constructor?.name}`);
  for (const [key, member] of Object.entries(value)) assertPlain(member, `${path}.${key}`);
}

const bunWorker = (path: string): CreateVerifierWorker => () => new Worker(new URL(path, import.meta.url).href, { type: 'module' });

describe('verification in a Worker', () => {
  test('a Worker run settles exactly like an in-process run, from plain structured data', async () => {
    const seen: FromVerifier[] = [];
    const remote = await verifySource({ kind: 'url', url }, { profile: PROFILE, createWorker: () => clonedWorker(seen) });
    const local = await verifySource({ kind: 'url', url }, { profile: PROFILE });
    expect(remote.kind).toBe('verified');
    if (remote.kind !== 'verified' || local.kind !== 'verified') throw new Error('not verified');
    expect(remote.session.opened).toEqual(local.session.opened);
    const documentHash = (remote.session.opened.records.get(remote.edition) as { documentHash: Digest }).documentHash;
    expect(remote.session.content.document(documentHash)).toEqual(local.session.content.document(documentHash)!);
    const result = seen.find((message) => message.type === 'result');
    expect(result).toBeDefined();
    assertPlain(result);
  });

  test('a version 2 link crosses as plain data too, and settles exactly like an in-process run', async () => {
    const { vectors } = (await Bun.file(new URL('../../../factory/protocol-v2/vectors/link.json', import.meta.url)).json()) as { vectors: Array<{ expect: string; url?: string }> };
    const url = vectors.find((v) => v.expect === 'valid' && v.url)!.url!;
    const seen: FromVerifier[] = [];
    const remote = await verifySource({ kind: 'url', url }, { profile: PROFILE, createWorker: () => clonedWorker(seen) });
    const local = await verifySource({ kind: 'url', url }, { profile: PROFILE });
    if (remote.kind !== 'verified' || local.kind !== 'verified') throw new Error(`not verified: ${remote.kind}`);
    expect(remote.session.opened).toEqual(local.session.opened);
    assertPlain(seen.find((message) => message.type === 'result'));
  });

  test('a rejection crosses as plain fields and comes back as the same ProtocolError', async () => {
    const tampered = cloneLink(signed.link);
    tampered.authorization.signature = (tampered.authorization.signature[0] === 'A' ? 'B' : 'A') + tampered.authorization.signature.slice(1);
    const seen: FromVerifier[] = [];
    const file = { kind: 'file' as const, bytes: await encodeLinkFile(tampered) };
    const remote = await verifySource(file, { profile: PROFILE, createWorker: () => clonedWorker(seen) });
    const local = await verifySource(file, { profile: PROFILE });
    expect(remote.kind).toBe('rejected');
    if (remote.kind !== 'rejected' || local.kind !== 'rejected') throw new Error('not rejected');
    expect(remote.error).toBeInstanceOf(ProtocolError);
    expect(remote.error.code).toBe('INVALID_SIGNATURE');
    expect({ ...remote.error, message: remote.error.message }).toEqual({ ...local.error, message: local.error.message });
    assertPlain(seen.find((message) => message.type === 'result'));
  });

  test('the module Worker entry verifies a link in a real Worker', async () => {
    const workers: VerifierWorker[] = [];
    const start = bunWorker('../src/worker.ts');
    const state = await verifySource(
      { kind: 'url', url },
      { profile: PROFILE, createWorker: () => (workers.push(start()), workers.at(-1)!) },
    );
    expect(state.kind).toBe('verified');
    expect(workers).toHaveLength(1);
  });

  test('a Worker stuck in synchronous work is terminated at the ceiling with a retryable PROCESSING_LIMIT', async () => {
    let terminated = 0;
    const start = bunWorker('./support/spin-worker.ts');
    const createWorker = () => {
      const worker = start();
      const terminate = worker.terminate.bind(worker);
      worker.terminate = () => (terminated++, terminate());
      return worker;
    };
    const began = performance.now();
    const state = await verifySource({ kind: 'url', url }, { profile: PROFILE, processingMilliseconds: 150, createWorker });
    expect(performance.now() - began).toBeLessThan(2_000);
    expect(state.kind).toBe('rejected');
    if (state.kind === 'rejected') expect({ code: state.error.code, retryable: state.error.retryable }).toEqual({ code: 'PROCESSING_LIMIT', retryable: true });
    expect(terminated).toBe(1);
  });

  test('cancelling terminates the Worker', async () => {
    const controller = new AbortController();
    const worker = clonedWorker();
    worker.postMessage = () => controller.abort();
    const state = await verifySource({ kind: 'url', url }, { profile: PROFILE, signal: controller.signal, createWorker: () => worker });
    expect(state.kind === 'rejected' && state.error.code).toBe('PROCESSING_LIMIT');
    expect(worker.terminated).toBe(true);
  });
});
