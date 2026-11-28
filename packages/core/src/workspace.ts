/** publisher.read and the publication and draft operations over the revision-guarded store. */
import type { Draft, LocalPublication, ProjectStorePort } from './ports/store';
import { checkSourceBudget, defaultBranding } from '@manifest/content';
import { canonicalize, decodeBase64Url, encodeBase64Url, publicationIdOf, type JsonValue } from '@manifest/protocol';
import type { ExpirySeconds } from '@manifest/protocol/v2';
import { authorityChain, loadProject, projectOf, requirePublisher } from './author-state';
import { unwrap } from './boundary';
import { newLocalId, randomBase64Url, type Host } from './deps';
import { fail } from './envelope';
import { imageDiagnostics } from './assets';
import { compileDiagnostic } from './freeze';
import type { DraftCreateParams, DraftListParams, DraftReadParams, DraftWriteParams } from './ops/draft';
import type { PublicationCreateParams, PublicationListParams, PublicationUpdateParams } from './ops/publication';
import type { PublisherReadParams } from './ops/publisher';
import type {
  CurrentLocalPublication,
  Diagnostic,
  DraftListData,
  DraftResult,
  PublicationData,
  PublicationListData,
  PublisherReadData,
} from './wire';

const current = (publication: LocalPublication): CurrentLocalPublication => ({ ...publication, rssEnabled: publication.rssEnabled ?? false });

/** The store guards only the object's own revision, so a project-revision expectation is checked here first. */
async function expectProjectRevision(project: ProjectStorePort, expected: number) {
  const { metadata } = await loadProject(project);
  if (metadata.revision !== expected) {
    fail('STALE_REVISION', `the project is at revision ${metadata.revision}`, { fieldPath: '/params/expectedRevision', diagnosticCode: 'stale-revision' });
  }
}

export async function readPublisher(deps: Pick<Host, 'store'>, params: PublisherReadParams): Promise<PublisherReadData> {
  const { metadata, publisher } = await loadProject(projectOf(deps.store, params.projectId));
  return {
    publisher,
    selectedAuthorityChain: publisher ? await authorityChain(deps.store, publisher.selectedAuthorityHash) : [],
    projectRevision: metadata.revision,
  };
}

async function reloadPublication(project: ProjectStorePort, publicationId: string, projectRevision: number): Promise<PublicationData> {
  const stored = unwrap(await project.loadPublication(publicationId));
  if (!stored) return fail('INTERNAL_ERROR', 'saved publication is missing', { diagnosticCode: 'publication-missing' });
  return { publication: current(stored), projectRevision };
}

export async function createPublication(deps: Pick<Host, 'store' | 'random'>, params: PublicationCreateParams & { expiry?: ExpirySeconds | null }): Promise<PublicationData> {
  const project = projectOf(deps.store, params.projectId);
  const { publisher } = await requirePublisher(project);
  if (publisher.publisherId !== params.publisherId) {
    fail('INVALID_ARGUMENT', 'not the publisher of this project', { fieldPath: '/params/publisherId' });
  }
  await expectProjectRevision(project, params.expectedRevision);
  const seed = randomBase64Url(deps, 32);
  const publicationId = await publicationIdOf(publisher.publisherId, seed);
  const branding = params.branding ?? { ...(await defaultBranding(publicationId)) };
  const saved = unwrap(
    await project.savePublication(
      { publicationId, seed, title: params.title, description: params.description, branding, rssEnabled: params.rssEnabled ?? false, ...(params.expiry ? { expiry: params.expiry } : {}) },
      null,
    ),
  );
  return reloadPublication(project, publicationId, saved.projectRevision);
}

export async function updatePublication(deps: Pick<Host, 'store'>, params: PublicationUpdateParams): Promise<PublicationData> {
  const project = projectOf(deps.store, params.projectId);
  const stored = unwrap(await project.loadPublication(params.publicationId));
  if (!stored) return fail('INVALID_ARGUMENT', 'no such publication', { fieldPath: '/params/publicationId' });
  const { title, description, branding, rssEnabled } = params;
  const saved = unwrap(
    await project.savePublication({ publicationId: stored.publicationId, seed: stored.seed, title, description, branding, rssEnabled }, params.expectedRevision),
  );
  return reloadPublication(project, stored.publicationId, saved.projectRevision);
}

// ---- Cursors (MP-API-027): bound to the project revision, the list, its filter and an offset ----

type Cursor = { list: string; projectId: string; filter: string | null; revision: number; offset: number };

const encodeCursor = (cursor: Cursor) => encodeBase64Url(new TextEncoder().encode(canonicalize(cursor as unknown as JsonValue)));

function decodeCursor(token: string | null, expected: Omit<Cursor, 'offset'>): number {
  if (token === null) return 0;
  let cursor: Partial<Cursor>;
  try {
    cursor = JSON.parse(new TextDecoder().decode(decodeBase64Url(token)));
  } catch {
    return fail('INVALID_CURSOR', 'malformed cursor', { fieldPath: '/params/cursor' });
  }
  const matches = (Object.keys(expected) as (keyof typeof expected)[]).every((key) => cursor[key] === expected[key]);
  if (!matches || !Number.isSafeInteger(cursor.offset) || cursor.offset! < 0) {
    fail('INVALID_CURSOR', 'the cursor belongs to another list, filter or project revision', { fieldPath: '/params/cursor' });
  }
  return cursor.offset!;
}

export function page<T>(items: readonly T[], scope: Omit<Cursor, 'offset'>, token: string | null, limit: number) {
  const offset = decodeCursor(token, scope);
  const end = offset + limit;
  return { items: items.slice(offset, end), nextCursor: end < items.length ? encodeCursor({ ...scope, offset: end }) : null };
}

export async function listPublications(deps: Pick<Host, 'store'>, params: PublicationListParams): Promise<PublicationListData> {
  const project = projectOf(deps.store, params.projectId);
  const { metadata } = await loadProject(project);
  const all = unwrap(await project.listPublications());
  const scope = { list: 'publication', projectId: params.projectId, filter: null, revision: metadata.revision };
  return { ...page(all, scope, params.cursor, params.limit), projectRevision: metadata.revision };
}

// ---- Drafts ----

/**
 * A draft's validation summary without compiling it: the source budget, checked in linear time.
 * Saving never waits for the compiler. Preview and edition.prepare report the full diagnostics.
 */
function draftDiagnostics(draft: Draft): Diagnostic[] {
  const overBudget = checkSourceBudget(draft.markdown);
  return overBudget ? [compileDiagnostic(overBudget)] : imageDiagnostics(draft);
}

export async function draftResult(project: ProjectStorePort, draftId: string, projectRevision?: number): Promise<DraftResult> {
  const draft = unwrap(await project.loadDraft(draftId));
  if (!draft) return fail('INVALID_ARGUMENT', 'no such draft', { fieldPath: '/params/draftId', diagnosticCode: 'draft-not-found' });
  return { draft, projectRevision: projectRevision ?? (await loadProject(project)).metadata.revision, diagnostics: draftDiagnostics(draft) };
}

/** Refuses a publicationId this project does not hold. */
async function requirePublication(project: ProjectStorePort, publicationId: string) {
  if (!unwrap(await project.loadPublication(publicationId))) {
    fail('INVALID_ARGUMENT', 'no such publication', { fieldPath: '/params/publicationId', diagnosticCode: 'publication-not-found' });
  }
}

/** Creates a draft in a publication, or with publicationId null in none yet. */
export async function createDraft(deps: Pick<Host, 'store' | 'random'>, params: DraftCreateParams): Promise<DraftResult> {
  const project = projectOf(deps.store, params.projectId);
  await expectProjectRevision(project, params.expectedRevision);
  if (params.publicationId !== null) await requirePublication(project, params.publicationId);
  const id = newLocalId(deps);
  const input = { id, publicationId: params.publicationId, title: params.title, markdown: params.markdown, assetHashes: [] };
  const saved = unwrap(await project.saveDraft(input, null));
  return draftResult(project, id, saved.projectRevision);
}

export const readDraft = (deps: Pick<Host, 'store'>, params: DraftReadParams) => draftResult(projectOf(deps.store, params.projectId), params.draftId);

/** Saves a draft's text. A publicationId binds the draft to that publication, or moves it there. */
export async function writeDraft(deps: Pick<Host, 'store'>, params: DraftWriteParams): Promise<DraftResult> {
  const project = projectOf(deps.store, params.projectId);
  const stored = unwrap(await project.loadDraft(params.draftId));
  if (!stored) return fail('INVALID_ARGUMENT', 'no such draft', { fieldPath: '/params/draftId', diagnosticCode: 'draft-not-found' });
  if (params.publicationId !== undefined) await requirePublication(project, params.publicationId);
  const publicationId = params.publicationId ?? stored.publicationId;
  const input = { id: stored.id, publicationId, title: params.title, markdown: params.markdown, assetHashes: stored.assetHashes };
  const saved = unwrap(await project.saveDraft(input, params.expectedRevision));
  return draftResult(project, stored.id, saved.projectRevision);
}

export async function listDrafts(deps: Pick<Host, 'store'>, params: DraftListParams): Promise<DraftListData> {
  const project = projectOf(deps.store, params.projectId);
  const { metadata } = await loadProject(project);
  const drafts = unwrap(await project.listDrafts())
    .filter((d) => params.publicationId === null || d.publicationId === params.publicationId)
    .sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? 1 : -1))
    .map(({ id, publicationId, title, revision, updatedAt }) => ({ id, publicationId, title, revision, updatedAt }));
  const scope = { list: 'draft', projectId: params.projectId, filter: params.publicationId, revision: metadata.revision };
  return { ...page(drafts, scope, params.cursor, params.limit), projectRevision: metadata.revision };
}
