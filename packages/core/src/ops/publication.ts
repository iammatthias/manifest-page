/** The publication domain: publication.create, publication.update and publication.list. */
import type { Host } from '../deps';
import { boolean, branding, cursor, hash, integer, localId, nullable, object, revision, text, type Parsed } from '../params';
import { defineOperation } from '../registry';
import { createPublication, listPublications, updatePublication } from '../workspace';

export type PublicationContext = Pick<Host, 'store' | 'random'>;
const op = defineOperation<PublicationContext>();

export const createParams = object(
  {
    projectId: localId,
    expectedRevision: revision,
    publisherId: hash,
    title: text(1, 160),
    description: text(0, 1024),
    branding: nullable(branding),
  },
  { rssEnabled: boolean },
);
const updateParams = object({
  projectId: localId,
  publicationId: hash,
  expectedRevision: revision,
  title: text(1, 160),
  description: text(0, 1024),
  branding,
  rssEnabled: boolean,
});
const listParams = object({ projectId: localId, cursor, limit: integer(1, 50) });

export type PublicationCreateParams = Parsed<typeof createParams>;
export type PublicationUpdateParams = Parsed<typeof updateParams>;
export type PublicationListParams = Parsed<typeof listParams>;

export const mutation = { surfaces: ['studio'], persistentMutation: true, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;

export const publicationOperations = [
  op({ name: 'publication.create', meta: mutation, params: createParams, run: (ctx, params) => createPublication(ctx, params) }),
  op({ name: 'publication.update', meta: mutation, params: updateParams, run: (ctx, params) => updatePublication(ctx, params) }),
  op({
    name: 'publication.list',
    meta: { surfaces: ['studio'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' },
    params: listParams,
    run: (ctx, params) => listPublications(ctx, params),
  }),
] as const;
