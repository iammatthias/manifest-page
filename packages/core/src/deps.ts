/**
 * What the service can take from its host (MP-ARC-002): storage, the credential provider, the
 * Markdown compiler, the verifier profile, the reader origin for share links, the clock and
 * randomness. Each domain picks what it needs, and service.ts derives AuthorServiceDeps from the
 * picks.
 */
import type { StudioStorePort } from './ports/store';
import { encodeBase64Url, type ChallengeInput, type VerifierProfile, type WebAuthnProof } from '@manifest/protocol';
import type { Compile } from './compile';
import type { PublishState } from './publish-state';

/**
 * The frozen preparation one signature is for (HUMAN-AGENTS.md MP-ACT-004): everything an
 * approval binds. The service builds it from the stored preparation; it is frozen and repeats the
 * challenge's commitment and key, so a signer can refuse a challenge for anything else.
 */
export type SnapshotSigningRequest = {
  readonly operation: 'edition.publish';
  readonly projectId: string;
  readonly preparationId: string;
  readonly publisherId: string;
  readonly publicationId: string;
  readonly editionId: string;
  readonly snapshotHash: string;
  readonly authorityHash: string;
  readonly keyId: string;
  readonly outputFormat: 'url' | 'file';
};

export type SigningRequest = SnapshotSigningRequest;

/** A challenge: version 1's ChallengeInput. Version 2 never asks the signer: every signature is a ceremony the caller performs (v2/ceremony.ts). */
export type SigningInput = ChallengeInput;

/**
 * Authorizes one exact snapshot commitment (version 1). The host passes `challengeFor(input)` to
 * its credential provider and returns the assertion as a WebAuthnProof carrying the same input.
 * `request` names what the commitment belongs to, for a signer that applies an approval policy.
 * Throw SignerError to report cancellation, a needed interaction that could not happen, or an
 * unavailable credential.
 */
export type Signer = {
  // Declared as a method so its parameters are bivariant.
  sign(input: ChallengeInput, request: SigningRequest): Promise<WebAuthnProof>;
}['sign'];

export class SignerError extends Error {
  constructor(
    readonly reason: 'cancelled' | 'unavailable' | 'interaction-required',
    detail: string = reason,
  ) {
    super(detail);
    this.name = 'SignerError';
  }
}

/**
 * What the host's own passkey read left (DESIGN 32.16, 32.19, 32.20): the passkey that was read, which
 * key this tab holds for it, and the name of the value the passkey held then or was last given by this
 * session. One immutable value, so a prepare cannot take its parts from two sessions.
 */
export type SessionSnapshot = {
  /** Names the session: 16 random bytes the host drew at the read, base64url. A prepared write carries it, and a commit compares it. */
  readonly id: string;
  readonly credentialId: string;
  readonly keyId: string;
  /** The check value of the key the read derived from the passkey's PRF output. The key itself never crosses this port. */
  readonly keyCheck: Uint8Array;
  /** The basis: what the next write names as `previous`. */
  readonly digest: Uint8Array;
};

/**
 * The host's session for one project (DESIGN 32.16, 33.2): a host may hold several accounts, each a
 * project with a session of its own, so every call names the project it is for. `session(projectId)`
 * is null when that project has none, its read no longer counts (the host decides: MP2-227), or the
 * host holds no key for it. Only the host's own passkey read makes one; no operation can. `verify`
 * checks a tag under the key of that project's session and is false with none. The host makes the
 * tag itself, at the tap.
 */
export type SessionPort = { session(projectId: string): SessionSnapshot | null; verify(projectId: string, input: Uint8Array, tag: Uint8Array): Promise<boolean> };

export interface Host {
  store: StudioStorePort;
  signer: Signer;
  /** Compiles drafts for edition.prepare, off the page's thread in a browser. */
  compile: Compile;
  /** Studio origin and RP ID the proofs must be bound to. */
  profile: VerifierProfile;
  /** Origin of the reader that share links open, such as https://manifest.page. */
  readerOrigin: string;
  /** UTC timestamp in YYYY-MM-DDTHH:mm:ss.SSSZ form. */
  now: () => string;
  /** Cryptographically secure random bytes. */
  random: (length: number) => Uint8Array;
  /** Observes each publish transaction state for status display. */
  onPublishState?: (preparationId: string, state: PublishState) => void;
  /**
   * Which protocol the publishing operations speak (factory/protocol-v2/DESIGN.md). 2, the
   * default: publication logs, signed heads and version 2 links, through the store's `log()`;
   * operations reshaped for version 2 replace their version 1 definitions by name, and the version 2
   * operations are added. 1: the older snapshots and bundles, kept for the spec's conformance
   * fixtures and for migrating older projects.
   */
  format?: 1 | 2;
  /**
   * Version 2: the most bytes of passkey value a ceremony offers to write to the passkey with this
   * credential id (section 23.3, 27.6): a number, or the capacity this host has learned for that
   * passkey. Absent: POINTER_BUDGET in v2/value.ts. 0 or less: no write is offered, and the copy is `unsupported` (MP2-193 rule 6 is the host's: it answers 0 when its offer is smaller than the value it last read from that passkey).
   */
  pointerBudget?: number | ((credentialId: string) => number);
  /**
   * Version 2: the host's session (DESIGN 32.16). A host with none is offered no write at all: its
   * ceremonies sign and carry `write: null`. A host with one is offered a write only under a snapshot
   * for the passkey the ceremony is for.
   */
  session?: SessionPort;
}

export const randomBase64Url = (deps: Pick<Host, 'random'>, length: number) => encodeBase64Url(deps.random(length));

/** A lowercase UUIDv4 (MP-LOC-001) from the injected random source. */
export function newLocalId(deps: Pick<Host, 'random'>): string {
  const bytes = deps.random(16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
