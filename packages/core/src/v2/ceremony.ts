/**
 * A ceremony (DESIGN 24.12, 27): everything one passkey prompt needs, prepared before the person
 * taps, so the tap does nothing but call `navigator.credentials.get()` (or the CLI's signer). Core
 * keeps each one in the service's memory until it is committed or replaced; a reload prepares again.
 *
 * A head ceremony signs one publication's head with an identity key and writes the whole value in
 * the same get(). Deleting a published entry is a head ceremony whose head names the entry (MP2-216). A close signs the closing of one publication and writes the value. A save writes
 * the value and signs nothing.
 */
import type { WebAuthnProof2 } from '@manifest/protocol/v2';
import type { Covers } from './covers';
import type { PreparedWrite } from './value';

export type HeadCeremony = {
  ceremonyId: string;
  /** publish: edition.publish commits it. sign: ceremony.commit does (a rename, a head without its proof). */
  kind: 'publish' | 'sign';
  publicationId: string;
  /** The one credential allowed: a write never goes in a call that can resolve to more than one. */
  credentialId: string;
  /** Base64url of the WebAuthn challenge bytes. */
  challenge: string;
  input: { purpose: 'publication-head'; commitmentHash: string; keyId: string; nonce: string };
  /** The write the same get() carries, prepared and not sealed (the host adds the key check and the tag at the tap), or null when none is offered. */
  write: PreparedWrite | null;
  /** A delete ceremony (edition.prepareDelete, MP2-216): the entry its head newly names as deleted. Absent on every other ceremony. */
  deletes?: string;
  /**
   * What the signature covers that a person is shown before the prompt (29.3 item 9): the publication
   * by the name its signed record carries, what no proven head here covers, and the settings changed
   * here that the head signs for the first time. Core builds it beside the head; callers draw it with
   * `coverLines` and never rebuild it.
   */
  covers: Covers;
};

/**
 * Closing a publication (MP2-196): an identity key signs a `publication-close` proof over its
 * identity under the publisher's epoch 0 (MP2-212), and the same get() writes the value as it stands. ceremony.commit then deletes the
 * publication here. The value cannot hold the proof made in its own ceremony, so the close travels
 * in this browser's next write.
 */
export type CloseCeremony = Omit<HeadCeremony, 'kind' | 'input' | 'deletes' | 'covers'> & {
  kind: 'close';
  input: { purpose: 'publication-close'; commitmentHash: string; keyId: string; nonce: string };
};

/** A ceremony that signs: its proof answers `input`. */
export type SignedCeremony = HeadCeremony | CloseCeremony;

export type SaveCeremony = {
  ceremonyId: string;
  kind: 'save';
  publicationId: null;
  credentialId: string;
  /** Base64url of 32 random bytes: get() needs a challenge, and nothing it returns is kept. */
  challenge: string;
  input: null;
  write: PreparedWrite;
};

export type Ceremony = HeadCeremony | CloseCeremony | SaveCeremony;
export type CeremonyKind = Ceremony['kind'];

/** `proof`: the assertion of a head or close ceremony; null for a save, which signs nothing. `written`: the get()'s largeBlob.written, null when no write was asked or the host cannot tell. */
export type CommitParams = { projectId: string; ceremonyId: string; proof: WebAuthnProof2 | null; written: boolean | null };
