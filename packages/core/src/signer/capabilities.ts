/**
 * The signer capability record (MP-ACT-005, api.schema.json `SignerCapabilities`). It reports what
 * the host's credential adapter is, who owns the credential, which approval policy applies, and
 * how much evidence stands behind it. A host builds one with the constructors below; each returns
 * a record that satisfies the schema's conditional rules, so a host cannot claim validated
 * unattended support it does not have.
 */

export type CredentialOwner = 'human' | 'agent' | 'unspecified';
export type ApprovalMode = 'unattended' | 'approval-required' | 'unavailable';
export type Availability = 'available' | 'interaction-required' | 'unavailable' | 'unverified';
export type UnattendedSupport = 'supported' | 'unsupported' | 'unverified';
export type EvidenceStatus = 'production-validated' | 'unverified' | 'test-only';
export type ExecutionContext = 'studio-browser' | 'mediated-studio-browser' | 'unavailable';

export type SignerCapabilities = {
  readonly adapterId: string | null;
  readonly adapterVersion: string | null;
  readonly credentialProfile: 'webauthn-es256-v1' | null;
  readonly credentialOwner: CredentialOwner;
  readonly approvalMode: ApprovalMode;
  readonly registrationAvailability: Availability;
  readonly assertionAvailability: Availability;
  readonly unattendedSupport: UnattendedSupport;
  readonly evidenceStatus: EvidenceStatus;
  readonly executionContext: ExecutionContext;
};

/** A host with no credential adapter: the reader, or a command line without a local credential. */
export const NO_SIGNER: SignerCapabilities = {
  adapterId: null,
  adapterVersion: null,
  credentialProfile: null,
  credentialOwner: 'unspecified',
  approvalMode: 'unavailable',
  registrationAvailability: 'unavailable',
  assertionAvailability: 'unavailable',
  unattendedSupport: 'unsupported',
  evidenceStatus: 'unverified',
  executionContext: 'unavailable',
};

export const BROWSER_PASSKEY_ADAPTER = 'manifest-studio-webauthn';
export const SOFTWARE_CREDENTIAL_ADAPTER = 'manifest-cli-software-credential';

/**
 * Studio's `navigator.credentials` adapter. Every registration and assertion shows the browser's
 * passkey prompt, so both need interaction, and the person (or agent) who answers it is unknown
 * to the page. No unattended provider is validated (HUMAN-AGENTS.md, current dependency state).
 */
export function browserPasskey(version: string, webAuthn: boolean): SignerCapabilities {
  if (!webAuthn) return NO_SIGNER;
  return {
    adapterId: BROWSER_PASSKEY_ADAPTER,
    adapterVersion: version,
    credentialProfile: 'webauthn-es256-v1',
    credentialOwner: 'unspecified',
    approvalMode: 'approval-required',
    registrationAvailability: 'interaction-required',
    assertionAvailability: 'interaction-required',
    unattendedSupport: 'unverified',
    evidenceStatus: 'unverified',
    executionContext: 'studio-browser',
  };
}

/**
 * The command line's signing key: a P-256 key this machine holds in the operating system's key
 * store, under the approval policy stored with it. `approvalMode` is that policy. The schema has
 * no execution context for a local process (only a Studio browser or none), and with none it
 * allows only approvalMode `unavailable`; reporting that would hide the policy the command
 * actually applies. So this record reports the real policy with executionContext `unavailable`,
 * and breaks that one conditional rule; capabilityProblems names it (factory/amendments.md needs
 * the row). Registration and assertion stay `unverified`, unattended support `unverified`, and
 * evidence `unverified`: it is never a platform passkey and never production evidence.
 */
export function softwareCredential(version: string, owner: CredentialOwner, policy: 'unattended' | 'approval-required'): SignerCapabilities {
  return {
    adapterId: SOFTWARE_CREDENTIAL_ADAPTER,
    adapterVersion: version,
    credentialProfile: 'webauthn-es256-v1',
    credentialOwner: owner,
    approvalMode: policy,
    registrationAvailability: 'unverified',
    assertionAvailability: 'unverified',
    unattendedSupport: 'unverified',
    evidenceStatus: 'unverified',
    executionContext: 'unavailable',
  };
}

/**
 * The schema's conditional rules as plain checks, for records a host assembles itself. Returns
 * the broken rules; an empty list means the record conforms.
 */
export function capabilityProblems(c: SignerCapabilities): string[] {
  const problems: string[] = [];
  const interactive = (a: Availability) => a === 'available' || a === 'interaction-required';
  const inStudio = c.executionContext !== 'unavailable';
  if (c.adapterId === null && (c.adapterVersion !== null || c.credentialProfile !== null || inStudio)) {
    problems.push('a record without an adapter has no version, profile or execution context');
  }
  if (!inStudio && (c.approvalMode !== 'unavailable' || interactive(c.registrationAvailability) || interactive(c.assertionAvailability))) {
    problems.push('without an execution context, approval and availability are unavailable or unverified');
  }
  if (c.unattendedSupport === 'supported' && (c.credentialProfile === null || c.evidenceStatus !== 'production-validated' || !inStudio)) {
    problems.push('supported unattended operation needs production-validated evidence in a Studio context');
  }
  if ((interactive(c.registrationAvailability) || interactive(c.assertionAvailability)) && (c.adapterId === null || c.adapterVersion === null || c.credentialProfile === null || !inStudio || c.approvalMode === 'unavailable')) {
    problems.push('an available signer names its adapter, profile, Studio context and approval mode');
  }
  return problems;
}
