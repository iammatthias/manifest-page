/**
 * The author service (MP-API-001): one object every Studio surface calls. It dispatches each API
 * version 1 call envelope to the registered operation and resolves to its result envelope. The
 * operations themselves live in ops/; this file knows none of them by name.
 */
import { respond } from './boundary';
import type { Host } from './deps';
import { continuingSelection } from './editions';
import { fail, type ApiError, type Response } from './envelope';
import { DOMAINS } from './ops';
import { DOMAINS2 } from './ops/v2';
import type { ShareSelection } from './ops/edition';
import { Publisher } from './publish';
import { ceremonyCurrent } from './v2/edition';
import type {
  AnyOperation,
  ContextOf,
  DataOfDefinition,
  OperationDescription,
  ParamsOfDefinition,
  ServiceScope,
  UnionToIntersection,
} from './registry';

type Registered = (typeof DOMAINS)[number][number];
type Definition<Op extends OperationName> = Extract<Registered, { name: Op }>;
/** Version 2 definitions (Host.format 2): each replaces the version 1 definition of its name, or adds one. */
type Registered2 = (typeof DOMAINS2)[number][number];
type Definition2<Op extends OperationName2> = Extract<Registered2, { name: Op }> extends never ? Definition<Op & OperationName> : Extract<Registered2, { name: Op }>;

export type OperationName = Registered['name'];
export type ParamsOf<Op extends OperationName> = ParamsOfDefinition<Definition<Op>>;
export type DataOf = { [Op in OperationName]: DataOfDefinition<Definition<Op>> };
export type ResponseOf<Op extends OperationName> = Response<Op, DataOf[Op]>;

/** The operations a format 2 service runs: version 1's, overlaid by name with version 2's. */
export type OperationName2 = OperationName | Registered2['name'];
export type ParamsOf2<Op extends OperationName2> = ParamsOfDefinition<Definition2<Op>>;
export type DataOf2 = { [Op in OperationName2]: DataOfDefinition<Definition2<Op>> };
export type ResponseOf2<Op extends OperationName2> = Response<Op, DataOf2[Op]>;
export type CallOf2<Op extends OperationName2> = { apiVersion: 1; operation: Op; requestId: string; params: ParamsOf2<Op> };

/** The call shape a host sends; params are checked strictly at the boundary. */
export type CallOf<Op extends OperationName> = { apiVersion: 1; operation: Op; requestId: string; params: ParamsOf<Op> };

/**
 * What the host must supply: the Host vocabulary plus anything a domain's context adds. A
 * domain that needs a new capability declares it in its own context type, and it appears here.
 */
export type AuthorServiceDeps = Host & Omit<UnionToIntersection<ContextOf<Registered | Registered2>>, keyof ServiceScope>;

function byName(definitions: readonly AnyOperation[]) {
  const map = new Map<string, AnyOperation>();
  for (const definition of definitions) {
    if (map.has(definition.name)) throw new Error(`operation ${definition.name} is registered twice`);
    map.set(definition.name, definition);
  }
  return map;
}

const OPERATIONS: readonly AnyOperation[] = DOMAINS.flat();
const BY_NAME = byName(OPERATIONS);
const V2_ONLY = byName(DOMAINS2.flat());
/** Format 2's registry: version 1's order with replacements in place, then the added operations. */
const OPERATIONS2: readonly AnyOperation[] = [
  ...OPERATIONS.map((definition) => V2_ONLY.get(definition.name) ?? definition),
  ...[...V2_ONLY.values()].filter((definition) => !BY_NAME.has(definition.name)),
];
const BY_NAME2 = byName(OPERATIONS2);

export class AuthorService {
  private readonly context: AuthorServiceDeps & ServiceScope;

  /**
   * A local helper, not an API operation: the edition.prepare selection that keeps the current
   * signed catalog and appends the new edition.
   */
  readonly continuingSelection: (projectId: string, options: { includeContent: boolean }) => Promise<ShareSelection>;

  /**
   * A local helper, not an API operation: null while the ceremony `ceremonyId` (for a publish, of
   * `preparationId`) is one a commit would take, else its STALE_PREPARATION error. A signer that asks
   * a person first calls it between the approval and the assertion.
   */
  readonly ceremonyCurrent: (projectId: string, ceremonyId: string, preparationId: string | null) => Promise<ApiError | null>;

  constructor(given: AuthorServiceDeps) {
    const deps = { ...given, format: given.format ?? 2 };
    this.context = { ...deps, transactions: new Publisher(deps), operations: () => this.describe() };
    this.continuingSelection = (projectId, options) => continuingSelection(deps, projectId, options);
    this.ceremonyCurrent = (projectId, ceremonyId, preparationId) => ceremonyCurrent(deps, this.context.transactions, projectId, ceremonyId, preparationId);
  }

  /** The operations this service implements. */
  static readonly operations = OPERATIONS.map((definition) => definition.name) as OperationName[];
  /** The operations a format 2 service implements. */
  static readonly operations2 = OPERATIONS2.map((definition) => definition.name) as OperationName2[];
  /** The names whose format 2 definition differs from format 1's, or exists only in format 2. */
  static readonly reshaped2 = [...V2_ONLY.keys()] as OperationName2[];

  private get registry() {
    return this.context.format === 2 ? { list: OPERATIONS2, byName: BY_NAME2 } : { list: OPERATIONS, byName: BY_NAME };
  }

  /** Every registered operation with its spec metadata and whether this host can run it. Handlers reach it as ctx.operations. */
  describe(): OperationDescription[] {
    return this.registry.list.map((definition) => ({ name: definition.name, ...definition.meta, available: definition.available?.(this.context) ?? true }));
  }

  /** Runs one call. An unknown operation name fails as INVALID_ARGUMENT. */
  call<Op extends OperationName>(request: CallOf<Op>): Promise<ResponseOf<Op>>;
  call(request: unknown): Promise<Response<string, unknown>>;
  call(request: unknown): Promise<Response<string, unknown>> {
    const operation = typeof request === 'object' && request !== null && 'operation' in request ? String(request.operation) : '';
    const definition = this.registry.byName.get(operation);
    if (!definition) return respond(operation, request, async () => fail('INVALID_ARGUMENT', 'unknown operation', { fieldPath: '/operation' }));
    return respond(definition.name, request, (params, requestId) => definition.run(this.context, definition.params(params, '/params'), { requestId }));
  }

  /** A call to a format 2 service, typed by format 2's definitions. */
  call2<Op extends OperationName2>(request: CallOf2<Op>): Promise<ResponseOf2<Op>> {
    return this.call(request as unknown) as Promise<ResponseOf2<Op>>;
  }
}
