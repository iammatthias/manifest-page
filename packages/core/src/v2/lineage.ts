/**
 * What a read tells a browser about the write it found (DESIGN 32.16, MP2-228), from the names it
 * remembers for that passkey. Each value names the one it was built on, under the session signature,
 * so a provider cannot forge the chain. The memory is advisory: it picks the line home shows. It
 * never decides whether a value is taken.
 */

/**
 *   first          nothing is remembered for this passkey
 *   same           the value last seen
 *   next           built on the value last seen
 *   rolled-back    a value seen before and seen replaced: put back
 *   replaced       built on an older value this browser knew: the writer had not seen the last one
 *   unknown        built on a value never seen, or bytes with no readable envelope
 */
export type Lineage = 'first' | 'same' | 'next' | 'rolled-back' | 'replaced' | 'unknown';

/** What a browser remembers of one passkey's value: the name last seen, whether it was taken, and the names seen before it, newest last. */
export type ValueMemory = { readonly last: string; readonly taken: boolean; readonly seen: readonly string[] };
/** The memory as stored. */
export type StoredMemory = { last: string; taken: boolean; seen: string[] };

/** The most earlier names kept for one passkey. */
export const SEEN_MAX = 64;

export function lineageOf(value: { name: string; previous: string } | null, memory: ValueMemory | null): Lineage {
  if (memory === null) return 'first';
  if (value === null) return 'unknown';
  if (value.name === memory.last) return 'same';
  if (value.previous === memory.last) return 'next';
  if (memory.seen.includes(value.name)) return 'rolled-back';
  if (memory.seen.includes(value.previous)) return 'replaced';
  return 'unknown';
}

/** The memory after a value named `name` was read or written. `taken`: it was taken whole (or written here). The name seen before it joins `seen` when it was taken; the same name again only moves `taken`. */
export function remember(memory: ValueMemory | null, name: string, taken: boolean): StoredMemory {
  if (memory === null) return { last: name, taken, seen: [] };
  if (memory.last === name) return { last: name, taken: memory.taken || taken, seen: [...memory.seen] };
  // Only a value that was taken whole joins the names seen before: `rolled-back` then always means everything in it is already held.
  const before = memory.seen.filter((n) => n !== name && n !== memory.last);
  return { last: name, taken, seen: (memory.taken ? [...before, memory.last] : before).slice(-SEEN_MAX) };
}
