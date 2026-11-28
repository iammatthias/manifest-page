/**
 * project.list, project.open and project.delete (MP-API-022, MP-API-027, MP-LOC-008).
 * project.open's scopeDigest names exactly what a deletion removes; project.delete recomputes
 * it and requires the same revision, so a confirmation shown for one state cannot delete another.
 */
import type { ProjectArchive } from '../ports/custody';
import { canonicalize, decodeBase64Url, encodeBase64Url, sha256, type JsonValue } from '@manifest/protocol';
import { unwrap } from '../boundary';
import { fail } from '../envelope';
import { describeSystem, type HostDescription, type SystemContext } from '../ops/system';
import type { ServiceScope } from '../registry';
import { NO_SIGNER } from '../signer/capabilities';
import { readArchive, type CustodyStore } from './export';

export type Capabilities = HostDescription & { operations: string[] };

export type ProjectSummary = {
  projectId: string;
  revision: number;
  label: string;
  publisherId: string | null;
  selectedSnapshotHash: string | null;
  publicationCount: number;
  draftCount: number;
  snapshotCount: number;
  scopeDigest: string;
  capabilities: Capabilities;
};

export type ProjectListData = { items: ProjectSummary[]; revision: number; nextCursor: string | null };

export type ProjectsContext = { store: CustodyStore } & Pick<SystemContext, 'describeHost' | 'hostOperations' | 'beyondSurface'> & Pick<ServiceScope, 'operations'>;

const CONSERVATIVE: HostDescription = {
  surface: 'studio',
  persistentStorage: false,
  webAuthn: false,
  userVerification: 'unknown',
  offlineAssetsReady: false,
  signer: NO_SIGNER,
};

const capabilitiesOf = (ctx: ProjectsContext): Capabilities =>
  describeSystem(ctx.describeHost?.() ?? CONSERVATIVE, [...ctx.operations(), ...(ctx.hostOperations?.() ?? [])], ctx.beyondSurface?.() ?? []).capabilities;

/** DATA.md: Base64url SHA-256 of `manifest:deletion:1`, NUL and the JCS scope. */
async function scopeDigest(archive: ProjectArchive): Promise<string> {
  const scope = {
    projectId: archive.metadata.id,
    revision: archive.metadata.revision,
    publisherId: archive.publisher?.publisherId ?? null,
    publicationCount: archive.publications.length,
    draftCount: archive.drafts.length,
    snapshotCount: archive.snapshots.length,
  };
  return encodeBase64Url(await sha256(new TextEncoder().encode(`manifest:deletion:1\u0000${canonicalize(scope)}`)));
}

async function summaryOf(ctx: ProjectsContext, archive: ProjectArchive): Promise<ProjectSummary> {
  return {
    projectId: archive.metadata.id,
    revision: archive.metadata.revision,
    label: archive.metadata.label,
    publisherId: archive.publisher?.publisherId ?? null,
    selectedSnapshotHash: archive.metadata.selectedSnapshotHash,
    publicationCount: archive.publications.length,
    draftCount: archive.drafts.length,
    snapshotCount: archive.snapshots.length,
    scopeDigest: await scopeDigest(archive),
    capabilities: capabilitiesOf(ctx),
  };
}

export const openProject = async (ctx: ProjectsContext, params: { projectId: string }) => summaryOf(ctx, await readArchive(ctx.store, params.projectId));

// The list cursor binds the exact set of projects and their revisions, so any change invalidates it.
type Cursor = { list: 'project'; state: string; offset: number };

const encodeCursor = (cursor: Cursor) => encodeBase64Url(new TextEncoder().encode(canonicalize(cursor as unknown as JsonValue)));

function decodeCursor(token: string | null, state: string): number {
  if (token === null) return 0;
  let cursor: Partial<Cursor>;
  try {
    cursor = JSON.parse(new TextDecoder().decode(decodeBase64Url(token)));
  } catch {
    return fail('INVALID_CURSOR', 'malformed cursor', { fieldPath: '/params/cursor' });
  }
  if (cursor.list !== 'project' || cursor.state !== state || !Number.isSafeInteger(cursor.offset) || cursor.offset! < 0) {
    fail('INVALID_CURSOR', 'the projects changed since this cursor was made', { fieldPath: '/params/cursor' });
  }
  return cursor.offset!;
}

/** Most recently changed first. `revision` is the sum of the project revisions, a number that grows with every authoring write. */
export async function listProjects(ctx: ProjectsContext, params: { cursor: string | null; limit: number }): Promise<ProjectListData> {
  const projects = unwrap(await ctx.store.listProjects()).sort((a, b) => (a.updatedAt === b.updatedAt ? (a.id < b.id ? -1 : 1) : a.updatedAt < b.updatedAt ? 1 : -1));
  const state = encodeBase64Url(await sha256(new TextEncoder().encode(canonicalize(projects.map((p) => [p.id, p.revision])))));
  const offset = decodeCursor(params.cursor, state);
  const end = offset + params.limit;
  const items: ProjectSummary[] = [];
  for (const project of projects.slice(offset, end)) {
    const archive = unwrap(await ctx.store.readArchive(project.id));
    if (archive) items.push(await summaryOf(ctx, archive));
  }
  return {
    items,
    revision: projects.reduce((sum, p) => sum + p.revision, 0),
    nextCursor: end < projects.length ? encodeCursor({ list: 'project', state, offset: end }) : null,
  };
}

export async function deleteProject(ctx: ProjectsContext, params: { projectId: string; expectedRevision: number; scopeDigest: string }) {
  const archive = await readArchive(ctx.store, params.projectId);
  if (archive.metadata.revision !== params.expectedRevision) {
    fail('STALE_REVISION', `the project is at revision ${archive.metadata.revision}`, { fieldPath: '/params/expectedRevision', diagnosticCode: 'stale-revision' });
  }
  if ((await scopeDigest(archive)) !== params.scopeDigest) {
    fail('INVALID_ARGUMENT', 'the scope digest does not describe this project; open it again', { fieldPath: '/params/scopeDigest', diagnosticCode: 'scope-mismatch', resolution: 'reopen' });
  }
  const { reclaimedBytes } = unwrap(await ctx.store.deleteProject(params.projectId, params.expectedRevision));
  return { removed: true, reclaimedBytes };
}
