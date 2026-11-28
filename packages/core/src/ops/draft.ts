/** The draft domain: draft.create, draft.read, draft.write, draft.list and draft.delete. */
import { deleteDraft, type AssetContext } from '../assets';
import type { Host } from '../deps';
import { cursor, hash, integer, localId, nullable, object, revision, text, type Parsed } from '../params';
import { defineOperation } from '../registry';
import { createDraft, listDrafts, readDraft, writeDraft } from '../workspace';

export type DraftContext = Pick<Host, 'store' | 'random'>;
const op = defineOperation<DraftContext>();
const deleteOp = defineOperation<Pick<AssetContext, 'store'> & Pick<Host, 'random'>>();

// publicationId null and the optional draft.write publicationId are amendments (amendments.md, 2026-11-21).
const createParams = object({ projectId: localId, publicationId: nullable(hash), expectedRevision: revision, title: text(0, 160), markdown: text(0, 1048576) });
const readParams = object({ projectId: localId, draftId: localId });
const writeParams = object(
  { projectId: localId, draftId: localId, expectedRevision: revision, title: text(0, 160), markdown: text(0, 1048576) },
  { publicationId: hash },
);
const deleteParams = object({ projectId: localId, draftId: localId, expectedRevision: revision });
const listParams = object({ projectId: localId, publicationId: nullable(hash), cursor, limit: integer(1, 50) });

export type DraftCreateParams = Parsed<typeof createParams>;
export type DraftReadParams = Parsed<typeof readParams>;
export type DraftWriteParams = Parsed<typeof writeParams>;
export type DraftDeleteParams = Parsed<typeof deleteParams>;
export type DraftListParams = Parsed<typeof listParams>;

const read = { surfaces: ['studio'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;
const mutation = { ...read, persistentMutation: true } as const;

export const draftOperations = [
  op({ name: 'draft.create', meta: mutation, params: createParams, run: (ctx, params) => createDraft(ctx, params) }),
  op({ name: 'draft.read', meta: read, params: readParams, run: (ctx, params) => readDraft(ctx, params) }),
  op({ name: 'draft.write', meta: mutation, params: writeParams, run: (ctx, params) => writeDraft(ctx, params) }),
  deleteOp({ name: 'draft.delete', meta: mutation, params: deleteParams, run: (ctx, params) => deleteDraft(ctx, params) }),
  op({ name: 'draft.list', meta: read, params: listParams, run: (ctx, params) => listDrafts(ctx, params) }),
] as const;
