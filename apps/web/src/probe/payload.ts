// The probe's test blob and its size search. Pure: no DOM, no WebAuthn.
//
// A blob is a 13-byte header (magic "MPLB", version, size and counter as big-endian u32) followed by
// bytes from a generator seeded by the header, so a blob does not compress and any device can
// check every byte it reads.

export const MAGIC = [0x4d, 0x50, 0x4c, 0x42] as const;
export const VERSION = 1;
export const HEADER_BYTES = 13;

function generator(version: number, size: number, counter: number): () => number {
  let state = (Math.imul(size, 0x9e3779b1) ^ Math.imul(counter + 1, 0x85ebca6b) ^ version) >>> 0;
  // mulberry32
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) & 0xff;
  };
}

export function makePayload(size: number, counter: number): Uint8Array {
  if (!Number.isInteger(size) || size < HEADER_BYTES) throw new RangeError(`size must be an integer of at least ${HEADER_BYTES}`);
  if (!Number.isInteger(counter) || counter < 0 || counter > 0xffffffff) throw new RangeError('counter must be a u32');
  const bytes = new Uint8Array(size);
  bytes.set(MAGIC, 0);
  const view = new DataView(bytes.buffer);
  view.setUint8(4, VERSION);
  view.setUint32(5, size);
  view.setUint32(9, counter);
  const next = generator(VERSION, size, counter);
  for (let i = HEADER_BYTES; i < size; i++) bytes[i] = next();
  return bytes;
}

export type Verdict =
  | { kind: 'valid'; size: number; counter: number }
  | { kind: 'empty' }
  | { kind: 'not-probe' }
  | { kind: 'unknown-version'; version: number }
  | { kind: 'wrong-length'; declared: number; actual: number; counter: number }
  | { kind: 'corrupt'; size: number; counter: number; firstBadByte: number };

export function verifyPayload(bytes: Uint8Array): Verdict {
  if (bytes.length === 0) return { kind: 'empty' };
  if (bytes.length < HEADER_BYTES || MAGIC.some((byte, i) => bytes[i] !== byte)) return { kind: 'not-probe' };
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const version = view.getUint8(4);
  if (version !== VERSION) return { kind: 'unknown-version', version };
  const declared = view.getUint32(5);
  const counter = view.getUint32(9);
  if (declared !== bytes.length) return { kind: 'wrong-length', declared, actual: bytes.length, counter };
  const next = generator(version, declared, counter);
  for (let i = HEADER_BYTES; i < declared; i++) {
    if (bytes[i] !== next()) return { kind: 'corrupt', size: declared, counter, firstBadByte: i };
  }
  return { kind: 'valid', size: declared, counter };
}

export function describeVerdict(verdict: Verdict): string {
  switch (verdict.kind) {
    case 'valid':
      return `verifies, ${verdict.size} bytes, counter ${verdict.counter}`;
    case 'empty':
      return 'empty (0 bytes)';
    case 'not-probe':
      return 'not a probe blob';
    case 'unknown-version':
      return `probe blob of unknown version ${verdict.version}`;
    case 'wrong-length':
      return `does not verify: header says ${verdict.declared} bytes, got ${verdict.actual}, counter ${verdict.counter}`;
    case 'corrupt':
      return `does not verify: byte ${verdict.firstBadByte} differs, ${verdict.size} bytes, counter ${verdict.counter}`;
  }
}

// The search for the largest blob a passkey takes: double from SEARCH_START until a write is
// refused or SEARCH_CAP is written, then bisect between the largest written and the smallest
// refused, to RESOLUTION bytes or 1/32 of the largest written, whichever is more (so a limit in
// the megabytes takes about five more prompts, not fifteen).

export const SEARCH_START = 64;
/** 4 MiB: an iPhone with iCloud Keychain took 131,072 bytes, the earlier ceiling, without a refusal (2026-11-22). */
export const SEARCH_CAP = 4_194_304;
export const RESOLUTION = 64;
const STEP = 16;

/** How close the search brackets a limit above `low`. */
export const resolutionAt = (low: number) => Math.max(RESOLUTION, Math.floor(low / 32));

export interface Bounds {
  written: number | null;
  refused: number | null;
}

export function nextSize({ written, refused }: Bounds): number | null {
  if (refused === null) {
    const size = written === null ? SEARCH_START : written * 2;
    return size > SEARCH_CAP ? null : size;
  }
  const low = written ?? HEADER_BYTES;
  if (refused - low <= resolutionAt(low)) return null;
  const middle = Math.floor((low + refused) / 2 / STEP) * STEP;
  return middle > low && middle < refused ? middle : null;
}

export function recordWrite(bounds: Bounds, size: number, written: boolean): Bounds {
  return written ? { ...bounds, written: Math.max(bounds.written ?? 0, size) } : { ...bounds, refused: Math.min(bounds.refused ?? Infinity, size) };
}

/** The most write prompts the search can take, whatever the passkey's limit. */
export function maxSearchWrites(): number {
  let most = 0;
  // Every limit to 64 KiB, then every 1 KiB: past that the count only grows with the doubling steps.
  for (let limit = 0; limit <= SEARCH_CAP; limit += limit < 65_536 ? STEP : 1024) {
    let bounds: Bounds = { written: null, refused: null };
    let writes = 0;
    for (let size = nextSize(bounds); size !== null; size = nextSize(bounds)) {
      writes++;
      bounds = recordWrite(bounds, size, size <= limit);
    }
    most = Math.max(most, writes);
  }
  return most;
}

// Which passkeys the probe may write to or ask to delete: only one it created itself, and never one
// whose blob was read back as something other than a probe blob (a Studio passkey's value, say). A
// passkey picked at "Read with any passkey" is read, never written.

export type WriteTarget = { credentialId: string; source: 'created' | 'adopted' };

/** Why the probe will not write to (or signal) `target`, or null when it may. */
export function writeRefusal(target: WriteTarget, foreign: ReadonlySet<string>): string | null {
  if (target.source !== 'created') return 'not created by this probe, so it is only read here';
  if (foreign.has(target.credentialId)) return 'it holds a value that is not a probe blob, so the probe does not write to it';
  return null;
}
