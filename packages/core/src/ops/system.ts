/**
 * The system domain: system.describe (API.md MP-API-006, HUMAN-AGENTS.md MP-ACT-005).
 *
 * The wire result follows `system_describe_Data`, which is closed: it names the operations this
 * host can run, but has no field for per-operation metadata or the reason an operation is
 * missing. `operationStatus` gives that detail to the command line, the browser bridge and the
 * documentation, all from the same registry.
 *
 * system.cancel is not registered. Cancelling needs the dispatcher to track in-flight requests
 * and hand each handler an abort signal; the dispatcher (service.ts) does neither yet.
 */
import { LIMITS, SOURCE_IMAGE_LIMITS } from '@manifest/protocol';
import { POLICY_VERSION } from '../freeze';
import { object } from '../params';
import { defineOperation, type OperationDescription, type OperationMeta, type ServiceScope, type Surface } from '../registry';
import { NO_SIGNER, type SignerCapabilities } from '../signer/capabilities';

/** What the host knows about itself. Hosts that omit it are described conservatively. */
export type HostDescription = {
  readonly surface: Surface;
  readonly persistentStorage: boolean;
  readonly webAuthn: boolean;
  readonly userVerification: 'available' | 'unavailable' | 'unknown';
  readonly offlineAssetsReady: boolean;
  readonly signer: SignerCapabilities;
};

export type SystemContext = Pick<ServiceScope, 'operations'> & {
  /** Host facts for system.describe. */
  describeHost?: () => HostDescription;
  /** Operations the host serves from other packages, such as the reader's, beside core's registry. */
  hostOperations?: () => readonly OperationDescription[];
  /**
   * Operations this host runs although spec/operations.json does not list its surface for them,
   * such as the command line's authoring operations. Reported, never hidden: see operationStatus.
   */
  beyondSurface?: () => readonly string[];
};

const op = defineOperation<SystemContext>();

/** The machine-readable operation index the documentation site serves. */
export const OPERATION_CATALOG_URL = 'https://manifest.page/docs/operations.json';
export const SCHEMA_BASE = 'https://manifest.page/schemas/v1/';

const LIMIT_VALUES = {
  ...LIMITS,
  documentNodes: 20_000,
  elementDepth: 32,
  sourceImageBytes: SOURCE_IMAGE_LIMITS.bytes,
  sourceImagePixels: SOURCE_IMAGE_LIMITS.pixels,
  backupDecodedBytes: 33_554_432,
  backupCompressedBytes: 41_943_040,
  backupRecords: 65_536,
  backupSnapshots: 4_096,
  backupDrafts: 4_096,
  backupPublications: 1_024,
  collectionItems: 4_096,
  catalogPageDefault: 12,
  catalogPageMaximum: 50,
  autosaveQuietMilliseconds: 300,
  imageOptimizationAttempts: SOURCE_IMAGE_LIMITS.attempts,
} as const;

const CONSERVATIVE: HostDescription = {
  surface: 'studio',
  persistentStorage: false,
  webAuthn: false,
  userVerification: 'unknown',
  offlineAssetsReady: false,
  signer: NO_SIGNER,
};

export type SystemDescribeData = {
  apiVersion: 1;
  protocolVersions: number[];
  policyVersion: typeof POLICY_VERSION;
  limits: typeof LIMIT_VALUES;
  capabilities: HostDescription & { operations: string[] };
  operationCatalog: string;
  schemaBase: typeof SCHEMA_BASE;
};

/** The system.describe result for any host: the surface's runnable operations plus the host facts. */
export function describeSystem(host: HostDescription, operations: readonly OperationDescription[], beyondSurface: readonly string[] = []): SystemDescribeData {
  const runnable = operations.filter((o) => o.available && (o.surfaces.includes(host.surface) || beyondSurface.includes(o.name))).map((o) => o.name);
  return {
    apiVersion: 1,
    protocolVersions: [1],
    policyVersion: POLICY_VERSION,
    limits: LIMIT_VALUES,
    capabilities: { ...host, operations: [...new Set(runnable)] },
    operationCatalog: OPERATION_CATALOG_URL,
    schemaBase: SCHEMA_BASE,
  };
}

/** Why an operation can or cannot run on a surface. */
export type OperationState =
  | { state: 'available' }
  | { state: 'not-built' }
  | { state: 'other-surface'; surfaces: readonly Surface[] }
  | { state: 'host-lacks-capability' }
  | { state: 'needs-signer' };

/** `beyondSurface` is true when the host runs an operation outside the surfaces the spec lists for it. */
export type OperationStatus = { name: string; meta: OperationMeta; beyondSurface: boolean } & OperationState;

/**
 * Each operation of the spec catalog on one host: runnable, or why not. `registered` is every
 * operation the host's registries define, with whether this host can run it.
 */
export function operationStatus(
  catalog: readonly ({ name: string } & OperationMeta)[],
  registered: readonly OperationDescription[],
  host: Pick<HostDescription, 'surface' | 'signer'>,
  beyondSurface: readonly string[] = [],
): OperationStatus[] {
  const byName = new Map(registered.map((o) => [o.name, o]));
  return catalog.map(({ name, ...meta }) => {
    const found = byName.get(name);
    const outside = !meta.surfaces.includes(host.surface) && beyondSurface.includes(name);
    const state: OperationState = !found
      ? { state: 'not-built' }
      : !meta.surfaces.includes(host.surface) && !outside
        ? { state: 'other-surface', surfaces: meta.surfaces }
        : !found.available
          ? { state: 'host-lacks-capability' }
          : meta.requiresPasskey && host.signer.adapterId === null
            ? { state: 'needs-signer' }
            : { state: 'available' };
    return { name, meta, beyondSurface: found !== undefined && outside, ...state };
  });
}

const read = { surfaces: ['studio', 'reader', 'cli'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;

export const systemOperations = [
  op({
    name: 'system.describe',
    meta: read,
    params: object({}),
    run: async (ctx) => describeSystem(ctx.describeHost?.() ?? CONSERVATIVE, [...ctx.operations(), ...(ctx.hostOperations?.() ?? [])], ctx.beyondSurface?.() ?? []),
  }),
] as const;
