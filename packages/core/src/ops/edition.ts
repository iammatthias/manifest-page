/**
 * The edition domain: edition.prepare, preparation.read, edition.discardPreparation and
 * edition.publish. Publishing goes through the service's shared transaction coordinator.
 */
import type { Host } from '../deps';
import { discardPreparation, prepareEdition, readPreparation } from '../editions';
import { array, boolean, hash, localId, nullable, object, oneOf, outputFormat, revision, type Parsed } from '../params';
import { defineOperation, type ServiceScope } from '../registry';

export type EditionContext = Pick<Host, 'store' | 'compile' | 'now' | 'readerOrigin'> & ServiceScope;
const op = defineOperation<EditionContext>();

const selection = object({
  publications: array(object({ publicationId: hash, editionIds: array(hash, 2048), contentEditionIds: array(hash, 2048), head: nullable(hash) }), 64),
  featuredEditionId: nullable(hash),
  newEdition: nullable(object({ position: oneOf(['first', 'last'] as const), featured: boolean })),
  includeExistingSources: boolean,
});
const prepareParams = object({ projectId: localId, draftId: localId, expectedRevision: revision, selection, includeSource: boolean, outputFormat });
const preparationParams = object({ projectId: localId, preparationId: hash });

export type ShareSelection = Parsed<typeof selection>;
export type EditionPrepareParams = Parsed<typeof prepareParams>;
export type PreparationReadParams = Parsed<typeof preparationParams>;
export type DiscardPreparationParams = PreparationReadParams;

const local = { surfaces: ['studio'], requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;

export const editionOperations = [
  op({ name: 'edition.prepare', meta: { ...local, persistentMutation: false }, params: prepareParams, run: (ctx, params) => prepareEdition(ctx, params) }),
  op({
    name: 'preparation.read',
    meta: { ...local, persistentMutation: false },
    params: preparationParams,
    run: (ctx, params) => readPreparation(ctx, ctx.transactions, params),
  }),
  op({
    name: 'edition.discardPreparation',
    meta: { ...local, persistentMutation: true },
    params: preparationParams,
    run: (ctx, params) => discardPreparation(ctx, ctx.transactions, params),
  }),
  op({
    name: 'edition.publish',
    meta: { surfaces: ['studio'], persistentMutation: true, requiresUserGesture: false, requiresPasskey: true, interactionRequirement: 'signer-policy' },
    params: preparationParams,
    // requestId is the idempotence key (MP-API-013).
    run: (ctx, params, call) => ctx.transactions.publish(params.projectId, params.preparationId, call.requestId),
  }),
] as const;
