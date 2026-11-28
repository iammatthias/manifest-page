/**
 * The browser's image optimizer, satisfying core's MediaPort. It runs in a Worker when the host
 * gives one, so a 50-megapixel decode never blocks the page, and cancelling ends the Worker. A
 * host without Workers or OffscreenCanvas runs it on the page instead.
 */
import type { OptimizeRequest as Request } from './types';

// The page's own decoders and encoders load only when there is no Worker or it stopped, so the page's first JavaScript stays small.
const optimizeHere = async (request: Request, signal?: AbortSignal) => (await import('./canvas')).optimizeHere(request, signal);
export const stillPng = async (bytes: Uint8Array, type: string) => (await import('./canvas')).stillPng(bytes, type);
import type { OptimizeOutcome, OptimizeRequest } from './types';
import type { PlaceholderOutcome, TreatOutcome } from './treat';
import type { MediaWorkerReply, MediaWorkerRequest, StillOutcome } from './worker';
export type { ChoiceId, PlaceholderOutcome, Step, TreatOutcome, Variant } from './treat';

// The encoders load only where a picture is treated on the page itself (no Worker), so the page's first JavaScript stays small.
const treatHere = async (bytes: Uint8Array, type: string) => (await import('./treat')).treatHere(bytes, type);
const placeholderHere = async (bytes: Uint8Array, type: string) => (await import('./treat')).placeholderHere(bytes, type);

export { readSourceHeader } from './source';
export { MAX_EDGE, MIN_EDGE, search, sizeAt, type Picture, type SearchOptions } from './search';
export * from './types';
export type { StillOutcome } from './worker';

export interface BrowserMedia {
  optimize(request: OptimizeRequest, signal?: AbortSignal): Promise<OptimizeOutcome>;
  /**
   * A source the optimizer cannot take (HEIC) as a still PNG, where this browser decodes it: in the
   * Worker when it can, else on the page (Safari's image element reads HEIC).
   */
  still(bytes: Uint8Array, type: string): Promise<StillOutcome>;
  /** Every treatment of the picture, each step encoded (treat.ts). */
  treat(bytes: Uint8Array, type: string): Promise<TreatOutcome>;
  /** An external image's 64 pixel placeholder. */
  placeholder(bytes: Uint8Array, type: string): Promise<PlaceholderOutcome>;
}

type Source = { bytes: Uint8Array; type: string };
type Body = { request: OptimizeRequest } | { still: Source } | { treat: Source } | { placeholder: Source };

/** The message for `body`, with its own copy of the bytes, which the post transfers. */
function messageOf(id: number, body: Body): MediaWorkerRequest {
  if ('request' in body) return { id, request: { ...body.request, bytes: body.request.bytes.slice() } };
  if ('still' in body) return { id, still: { ...body.still, bytes: body.still.bytes.slice() } };
  if ('treat' in body) return { id, treat: { ...body.treat, bytes: body.treat.bytes.slice() } };
  return { id, placeholder: { ...body.placeholder, bytes: body.placeholder.bytes.slice() } };
}

/** `createWorker` makes a Worker running `./worker.ts`; the app owns its URL so the bundler emits it. */
export function browserMedia(createWorker?: () => Worker): BrowserMedia {
  const canWork = createWorker !== undefined && typeof OffscreenCanvas === 'function';
  if (!canWork) return { optimize: optimizeHere, still: stillPng, treat: treatHere, placeholder: placeholderHere };
  let worker: Worker | null = null;
  let next = 0;
  const waiting = new Map<number, (reply: MediaWorkerReply) => void>();
  const start = () => {
    const created = createWorker();
    created.onmessage = ({ data }: MessageEvent<MediaWorkerReply>) => waiting.get(data.id)?.(data);
    created.onerror = () => {
      for (const [id, settle] of waiting) settle({ id, error: 'the image worker stopped' });
    };
    return created;
  };
  function send<T>(body: Body, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    worker ??= start();
    const id = ++next;
    return new Promise<T>((resolve, reject) => {
      const abort = () => {
        // Ending the Worker is the only way to stop a decode; the next call starts a fresh one.
        worker?.terminate();
        worker = null;
        for (const [other, settle] of waiting) if (other !== id) settle({ id: other, error: 'cancelled' });
        waiting.clear();
        reject(signal!.reason);
      };
      signal?.addEventListener('abort', abort, { once: true });
      waiting.set(id, (reply) => {
        waiting.delete(id);
        signal?.removeEventListener('abort', abort);
        if ('outcome' in reply) resolve(reply.outcome as T);
        else reject(new Error(reply.error));
      });
      const message = messageOf(id, body);
      const bytes = 'request' in message ? message.request.bytes : 'still' in message ? message.still.bytes : 'treat' in message ? message.treat.bytes : message.placeholder.bytes;
      worker!.postMessage(message, [bytes.buffer]);
    });
  }
  /**
   * A Worker that stops (a phone that ran out of memory for it) is not the picture's fault: the
   * same work runs once more on the page, at the same bounded sizes. A cancel is not retried.
   */
  const orHere = <T>(work: Promise<T>, here: () => Promise<T>, signal?: AbortSignal) =>
    work.catch((error: unknown) => {
      if (signal?.aborted) throw error;
      return here();
    });
  return {
    optimize: (request, signal) => orHere(send<OptimizeOutcome>({ request }, signal), () => optimizeHere(request, signal), signal),
    treat: (bytes, type) => orHere(send<TreatOutcome>({ treat: { bytes, type } }), () => treatHere(bytes, type)),
    placeholder: (bytes, type) => orHere(send<PlaceholderOutcome>({ placeholder: { bytes, type } }), () => placeholderHere(bytes, type)),
    async still(bytes, type) {
      const outcome = await orHere(send<StillOutcome>({ still: { bytes, type } }), () => stillPng(bytes, type));
      // A Worker has no image element; the page may still read what the Worker could not.
      return outcome.kind === 'refused' && outcome.problem === 'undecodable' && typeof document !== 'undefined' ? stillPng(bytes, type) : outcome;
    },
  };
}
