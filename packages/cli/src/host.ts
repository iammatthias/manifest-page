/**
 * The command line's host for the author service: the project directory as the store, the
 * in-process Markdown compiler, and the host facts that system.describe reports. Nothing here
 * opens a network connection.
 *
 * Core never asks a signer on version 2 (DESIGN 24.12): each signature is a ceremony it prepares,
 * which `sign` performs with the key in the vault that the ceremony names. The identity key signs
 * every head (DESIGN 27.2). The command has no stored value, so it never saves.
 */
import { AuthorService, SignerError, type SignedCeremony } from '@manifest/core';
import { compileInProcess } from '@manifest/core/in-process';
import { ceremonySigner, credentialPolicy, NO_SIGNER, softwareCredential, type Approver, type KeyVault, type SoftwarePolicy } from '@manifest/core/signer';
import type { HostDescription } from '@manifest/core/system';
import { ORIGINS } from '@manifest/protocol';
import type { WebAuthnProof2 } from '@manifest/protocol/v2';
import { approvalView, type ApprovalAnswer, type ApprovalRequest } from './review';
import { ProjectDirectory, profileFor, readerFor, type SignerReference } from './store';
import { BEYOND_SURFACE } from './surface';

export const CLI_VERSION = '0.1.0';

/**
 * The key this project signs with, as the command line reports it beside the schema's record: the
 * identity key of the project's publisher, a software credential in this machine's key store. It is
 * unverified and not a passkey.
 */
export type LocalSigner =
  | { kind: 'none'; reason: 'no-publisher' | 'no-vault' }
  | { kind: 'software-credential'; vault: string; policy: SoftwarePolicy; owner: 'human' | 'agent' | 'unspecified'; rpId: string; origin: string; credentialId: string }
  | { kind: 'missing-key'; vault: string; credentialId: string };

/** Shows a person the review and returns their answer. The terminal prompt in terminal.ts, or a test's stand-in. */
export type Present = (request: ApprovalRequest) => Promise<ApprovalAnswer>;

async function localSigner(reference: SignerReference | null, vault: KeyVault | null): Promise<LocalSigner> {
  if (!reference) return { kind: 'none', reason: 'no-publisher' };
  if (!vault) return { kind: 'none', reason: 'no-vault' };
  const stored = await credentialPolicy(vault, reference.credentialId);
  if (!stored) return { kind: 'missing-key', vault: vault.kind, credentialId: reference.credentialId };
  return { kind: 'software-credential', vault: vault.kind, ...stored, origin: profileFor(reference.profile).origin, credentialId: reference.credentialId };
}

export type Host = {
  service: AuthorService;
  directory: ProjectDirectory;
  signer: LocalSigner;
  /** Applies the review to an approval subject: shows it and returns the person's answer. */
  approver: Approver;
  /**
   * Performs one ceremony with the key it names, under that key's stored policy. Rejects with a
   * SignerError: `unavailable` when the vault has no such key, `cancelled` or
   * `interaction-required` when the approval was declined or nobody could be asked. Rejects with an
   * ApiFailure (STALE_PREPARATION) when the ceremony was replaced or what it signs changed, approval included.
   */
  sign: (projectId: string, ceremony: SignedCeremony, preparationId: string | null) => Promise<WebAuthnProof2>;
  /** The relying party and origin the project's keys sign for. */
  profile: { origin: string; rpId: string };
  /** The protocol version this host speaks. */
  format: 1 | 2;
};

const random = (length: number) => crypto.getRandomValues(new Uint8Array(length));

/** Version 2 never calls it; version 1 (a test's older-format project) has no signer here. */
const NO_SIGNING = async (): Promise<never> => {
  throw new SignerError('unavailable');
};

/**
 * The author service over a project directory. A directory without a project gets a service
 * whose store reports that. Every approval a key's policy asks for is shown through `present`.
 */
export async function openHost(directory: ProjectDirectory, vault: KeyVault | null, present: Present, format: 1 | 2 = 2): Promise<Host> {
  const reference = directory.exists() ? await directory.signer() : null;
  const signerReference = reference?.kind === 'ok' ? reference.value : null;
  const signer = await localSigner(signerReference, vault);
  const profile = signerReference ? profileFor(signerReference.profile) : { origin: ORIGINS.studio, rpId: ORIGINS.rpId };
  const describeHost = (): HostDescription => ({
    surface: 'cli',
    persistentStorage: directory.exists(),
    webAuthn: false,
    userVerification: 'unavailable',
    offlineAssetsReady: true,
    signer: signer.kind === 'software-credential' ? softwareCredential(CLI_VERSION, signer.owner, signer.policy) : NO_SIGNER,
  });
  // The approver reads what it shows through the service it signs for.
  let service!: AuthorService;
  const approver: Approver = async (subject) => {
    const view = await approvalView(service, subject);
    return view ? present(view) : 'denied';
  };
  service = new AuthorService({
    store: directory,
    signer: NO_SIGNING,
    compile: compileInProcess,
    profile,
    readerOrigin: signerReference ? readerFor(signerReference.profile) : ORIGINS.reader,
    now: () => new Date().toISOString(),
    random,
    describeHost,
    beyondSurface: () => BEYOND_SURFACE,
    format,
  });
  const sign: Host['sign'] = async (projectId, ceremony, preparationId) => {
    if (!vault) throw new SignerError('unavailable', 'this system has no key store this build can use');
    // After the approval the service is asked again whether this ceremony is current (CP-02): a stale or replaced one is never signed.
    const current = (request: { projectId: string; ceremony: SignedCeremony; preparationId: string | null }) => service.ceremonyCurrent(request.projectId, request.ceremony.ceremonyId, request.preparationId);
    return ceremonySigner({ vault, credentialId: ceremony.credentialId, profile, store: directory, approver, current })({ projectId, ceremony, preparationId });
  };
  return { service, directory, signer, approver, sign, profile, format };
}
