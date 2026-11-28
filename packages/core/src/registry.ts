/**
 * The operation registry (MP-API-001, MP-API-006). Each operation is one definition: its name,
 * its params parser, its handler, and its entry in spec/operations.json. Domain modules in ops/
 * export arrays of definitions; ops/index.ts lists the domains; service.ts dispatches.
 */
import type { Parser } from './params';
import type { Publisher } from './publish';

export type Surface = 'studio' | 'reader' | 'cli';
export type InteractionRequirement = 'none' | 'browser-activation' | 'signer-policy';

/** An operation's entry in spec/operations.json without its schema references. test/registry.test.ts compares them. */
export type OperationMeta = {
  readonly surfaces: readonly Surface[];
  readonly persistentMutation: boolean;
  readonly requiresUserGesture: boolean;
  readonly requiresPasskey: boolean;
  readonly interactionRequirement: InteractionRequirement;
};

/** What a handler knows about its call besides the params. */
export type CallInfo = { readonly requestId: string };

/**
 * State the service creates once and shares between domains. `transactions` owns request
 * replay and the one-ceremony-per-project queue, so every publishing operation goes through it.
 * `operations` enumerates the registry for system.describe.
 */
export type ServiceScope = { readonly transactions: Publisher; readonly operations: () => OperationDescription[] };

export interface Operation<Name extends string = string, Ctx = never, P = unknown, D = unknown> {
  readonly name: Name;
  readonly meta: OperationMeta;
  /** The boundary: external params become P, or the call fails INVALID_ARGUMENT with a field path. */
  readonly params: Parser<P>;
  /** Runs on parsed params. Throw ApiFailure (envelope.ts `fail`) or ProtocolError for expected failures. */
  run(ctx: Ctx, params: P, call: CallInfo): Promise<D>;
  /** Whether this host supplied what the operation needs. Omitted means always available. */
  available?(ctx: Ctx): boolean;
}

/** Any definition, with its own types erased. */
export type AnyOperation = Operation<string, any, any, any>;

/**
 * Binds a domain's context type, then checks each definition against it:
 * `const op = defineOperation<MyContext>(); export const myOperations = [op({...})] as const;`
 */
export const defineOperation =
  <Ctx>() =>
  <const Name extends string, P, D>(definition: Operation<Name, Ctx, P, D>): Operation<Name, Ctx, P, D> =>
    definition;

export type ContextOf<O> = O extends Operation<string, infer C, any, any> ? C : never;
export type ParamsOfDefinition<O> = O extends Operation<string, any, infer P, any> ? P : never;
export type DataOfDefinition<O> = O extends Operation<string, any, any, infer D> ? D : never;

/** `A | B` to `A & B`, so the host must supply what every domain needs. */
export type UnionToIntersection<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;

/** One registered operation as system.describe will report it. */
export type OperationDescription = OperationMeta & { readonly name: string; readonly available: boolean };
