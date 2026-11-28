/**
 * The revision bound for input no signature covers (DESIGN 29.7, MP2-214). A head's revision and a
 * publication record's revision are at most REVISION_MAX in any signed record, and every signature
 * made here raises one of them by one. A head or record taken unproven at the top of that range
 * would leave nothing to sign over it, so the range a browser takes unproven stops half way: the
 * other half is headroom that only signatures can use.
 */
import { REVISION_MAX } from '@manifest/protocol/v2';
import { fail } from '../envelope';

/** The largest revision taken from a head, or the record a head names, that no counting proof covers and no signed head is near: 2^31 - 1. */
export const UNPROVEN_REVISION_MAX = 2_147_483_647;

/**
 * How far above a signed head's revisions an unproven head's may be and still be taken. An honest
 * head sits one revision above the head its writer signed over, and a value's proven base trails
 * it by one more for each browser that signed over a head it held without its proof (and one for a
 * fork it settled). 16 covers that many browsers taking turns; beyond it the head waits for a write
 * that carries a proof. Unsigned input gains at most this much for each real signature.
 */
export const UNPROVEN_STEP = 16;

/** A head an active key signed, with the record it names: only its revisions are read here. */
export type SignedRevisions = { head: { revision: number }; publication: { revision: number } };

/**
 * Whether a head and the publication record it names may be taken here. `proven` is whether a proof
 * that counts here covers the head (and through it the record). A proven pair is bounded by the
 * schema alone. An unproven one is taken while both revisions are at most UNPROVEN_REVISION_MAX, or
 * while both are within UNPROVEN_STEP of one pair in `signed`: the proven heads of this publication
 * the caller verified (the one held here, a value's base, a file's proven head). The step needs no
 * relation between the trees: it only says a signature already reached that revision.
 * The one function every boundary asks: a value, a link, a backup file.
 */
export const takeable = (head: { revision: number }, publication: { revision: number }, proven: boolean, signed: readonly (SignedRevisions | null | undefined)[]): boolean =>
  proven ||
  (head.revision <= UNPROVEN_REVISION_MAX && publication.revision <= UNPROVEN_REVISION_MAX) ||
  signed.some((s) => !!s && head.revision <= s.head.revision + UNPROVEN_STEP && publication.revision <= s.publication.revision + UNPROVEN_STEP);

/**
 * The revision after `revision`, for a head or a publication record about to be signed. Refused
 * before any ceremony is prepared when there is none: a proven head or record already at
 * REVISION_MAX was signed there by an active key, and nothing can follow it.
 */
export const nextRevision = (revision: number, what: 'head' | 'publication'): number =>
  revision < REVISION_MAX
    ? revision + 1
    : fail('INVALID_ARGUMENT', 'This publication cannot be signed again.', { fieldPath: '/params/publicationId', diagnosticCode: what === 'head' ? 'head-revision-exhausted' : 'publication-revision-exhausted' });
