// What Studio signs that no signature held here covers (DESIGN 29.3 items 4 and 9, 29.11). Core answers
// a prepare that would sign such input with `unsigned` and `accept` in place of a ceremony, and signs
// only once the caller prepares again with `acceptUnsigned`. Studio passes `acceptUnsigned` in one
// place, `prepareShown`, and the ceremony that comes back carries what it covers (`covers`). The
// screen draws that with Covers.svelte, and passkey.ts makes no prompt for a head ceremony whose
// covers are not drawn (shown.ts). So accepting here signs nothing: the showing stands between the
// acceptance and the prompt, in one place, for every surface.
import type { Ceremony, HeadCeremony, ParamsOf2, UnsignedInput } from '@manifest/core';
import { AuthorCallError, type Author } from './author';

/** The mark on a row on home whose entry or publication no signature here covers. */
export const NOT_SIGNED_HERE = 'Not signed here';

const moved = (error: unknown) => error instanceof AuthorCallError && error.error.code === 'STALE_PREPARATION' && error.error.diagnosticCode === 'unsigned-moved';

/**
 * The one way Studio accepts unsigned input: prepare, and when the answer lists unsigned input,
 * prepare again with that answer's `accept`. When the head moved in between, the new answer is
 * accepted in its place. Null when it keeps moving. Nothing here makes a prompt: the ceremony that
 * comes back says what it covers, and only a screen that has drawn that can sign it.
 */
export async function prepareShown<A>(prepare: (acceptUnsigned?: string) => Promise<A>, unsignedOf: (answer: A) => UnsignedInput | null): Promise<A | null> {
  let answer = await prepare();
  for (let round = 0; round < 3; round++) {
    const input = unsignedOf(answer);
    if (input === null) return answer;
    try {
      answer = await prepare(input.accept);
    } catch (error) {
      if (!moved(error)) throw error;
      answer = await prepare();
    }
  }
  return unsignedOf(answer) === null ? answer : null;
}

type Signing = { ceremony: Ceremony | null } | ({ ceremony: null } & UnsignedInput);
const listed = (answer: Signing): UnsignedInput | null => ('accept' in answer ? { unsigned: answer.unsigned, accept: answer.accept } : null);

/** publication.prepareSign, edition.prepareDelete or value.prepareSave through prepareShown. No ceremony when nothing waits. */
export function prepareSigning(author: Author, operation: 'publication.prepareSign', params: ParamsOf2<'publication.prepareSign'>): Promise<{ ceremony: HeadCeremony | null }>;
export function prepareSigning(author: Author, operation: 'edition.prepareDelete', params: ParamsOf2<'edition.prepareDelete'>): Promise<{ ceremony: HeadCeremony | null }>;
export function prepareSigning(author: Author, operation: 'value.prepareSave', params: ParamsOf2<'value.prepareSave'>): Promise<{ ceremony: Ceremony | null }>;
export async function prepareSigning(author: Author, operation: 'publication.prepareSign' | 'edition.prepareDelete' | 'value.prepareSave', params: { acceptUnsigned?: string }): Promise<{ ceremony: Ceremony | null }> {
  const prepare = (acceptUnsigned?: string) => author.call2(operation, { ...params, ...(acceptUnsigned === undefined ? {} : { acceptUnsigned }) } as never) as Promise<Signing>;
  return { ceremony: (await prepareShown(prepare, listed))?.ceremony ?? null };
}

/** edition.prepare through prepareShown: its answer once nothing unsigned is left unaccepted, or null when the head keeps moving. */
export const prepareEntry = (author: Author, params: ParamsOf2<'edition.prepare'>) =>
  prepareShown(
    (acceptUnsigned?: string) => author.call2('edition.prepare', { ...params, ...(acceptUnsigned === undefined ? {} : { acceptUnsigned }) }),
    (answer) => (answer.state === 'unsigned' ? { unsigned: answer.unsigned, accept: answer.accept } : null),
  );
