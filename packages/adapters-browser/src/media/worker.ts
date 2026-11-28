/// <reference lib="webworker" />
// The optimizer's Worker entry: one request in, one outcome out, the output bytes transferred. It
// also turns a HEIC source into a still PNG where this browser's Worker can decode HEIC.
import { optimizeHere, stillPng } from './canvas';
import { placeholderHere, treatHere, type PlaceholderOutcome, type TreatOutcome } from './treat';
import type { OptimizeOutcome, OptimizeRequest, Refused } from './types';

export type StillOutcome = { kind: 'png'; bytes: Uint8Array } | Refused;
type Source = { bytes: Uint8Array; type: string };
export type MediaWorkerRequest =
  | { id: number; request: OptimizeRequest }
  | { id: number; still: Source }
  | { id: number; treat: Source }
  | { id: number; placeholder: Source };
export type MediaWorkerReply = { id: number; outcome: OptimizeOutcome | StillOutcome | TreatOutcome | PlaceholderOutcome } | { id: number; error: string };

async function run(data: MediaWorkerRequest) {
  if ('still' in data) return stillPng(data.still.bytes, data.still.type);
  if ('treat' in data) return treatHere(data.treat.bytes, data.treat.type);
  if ('placeholder' in data) return placeholderHere(data.placeholder.bytes, data.placeholder.type);
  return optimizeHere(data.request);
}

/** The buffers an outcome hands back to the page. */
function transfers(outcome: OptimizeOutcome | StillOutcome | TreatOutcome | PlaceholderOutcome): ArrayBuffer[] {
  if (outcome.kind === 'refused') return [];
  if (outcome.kind === 'treated') return outcome.variants.map((v) => v.bytes.buffer as ArrayBuffer);
  return [outcome.bytes.buffer as ArrayBuffer];
}

const scope = self as unknown as DedicatedWorkerGlobalScope;
scope.onmessage = async ({ data }: MessageEvent<MediaWorkerRequest>) => {
  try {
    const outcome = await run(data);
    scope.postMessage({ id: data.id, outcome } satisfies MediaWorkerReply, transfers(outcome));
  } catch (error) {
    scope.postMessage({ id: data.id, error: error instanceof Error ? error.message : String(error) } satisfies MediaWorkerReply);
  }
};
