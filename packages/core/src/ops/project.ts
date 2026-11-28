/**
 * The project domain: project.list, project.open, project.export, project.import and
 * project.delete (DATA.md, API.md MP-API-005, MP-API-022, MP-API-027). The work lives in
 * src/backup/.
 */
import type { CustodyStorePort } from '../ports/custody';
import type { StudioStorePort } from '../ports/store';
import { exportProject } from '../backup/export';
import { deleteProject, listProjects, openProject, type ProjectsContext } from '../backup/projects';
import type { Host } from '../deps';
import { fail } from '../envelope';
import { base64url, cursor, hash, integer, localId, nullable, object, oneOf, revision, type Parsed, type Parser } from '../params';
import { defineOperation } from '../registry';

export type ProjectContext = Pick<Host, 'profile' | 'now' | 'random'> & ProjectsContext & { store: StudioStorePort & CustodyStorePort };
const op = defineOperation<ProjectContext>();

const listParams = object({ cursor, limit: integer(1, 50) });
const openParams = object({ projectId: localId });
const exportParams = object({ projectId: localId, expectedRevision: revision });
const deleteParams = object({ projectId: localId, expectedRevision: revision, scopeDigest: hash });

const importFields = object({
  bytes: base64url(55_924_054),
  mode: oneOf(['preview', 'apply'] as const),
  destinationProjectId: nullable(localId),
  expectedRevision: revision,
  previewDigest: nullable(hash),
  strategy: oneOf(['new', 'merge'] as const),
});

/** ImportParams' three if/then rules, each failing at the member it constrains. */
const importParams: Parser<Parsed<typeof importFields>> = (value, path) => {
  const params = importFields(value, path);
  const at = (member: string, message: string) => fail('INVALID_ARGUMENT', message, { fieldPath: `${path}/${member}` });
  if (params.mode === 'apply' && params.previewDigest === null) at('previewDigest', 'apply needs the preview digest');
  if (params.strategy === 'merge' && params.destinationProjectId === null) at('destinationProjectId', 'merge needs a destination project');
  if (params.strategy === 'new' && params.destinationProjectId !== null) at('destinationProjectId', 'a new project has no destination yet');
  if (params.strategy === 'new' && params.expectedRevision !== 0) at('expectedRevision', 'a new project starts at revision 0');
  return params;
};

export type ProjectImportParams = Parsed<typeof importParams>;

const read = { surfaces: ['studio'], persistentMutation: false, requiresUserGesture: false, requiresPasskey: false, interactionRequirement: 'none' } as const;
const mutation = { ...read, persistentMutation: true } as const;

export const projectOperations = [
  op({ name: 'project.list', meta: read, params: listParams, run: (ctx, params) => listProjects(ctx, params) }),
  op({ name: 'project.open', meta: read, params: openParams, run: (ctx, params) => openProject(ctx, params) }),
  op({ name: 'project.export', meta: { ...read, surfaces: ['studio', 'cli'] }, params: exportParams, run: (ctx, params) => exportProject(ctx, params) }),
  // A backup's reader is fetched with the first import, so a page that never imports does not load it.
  op({ name: 'project.import', meta: mutation, params: importParams, run: async (ctx, params) => (await import('../backup/import')).importProject(ctx, params) }),
  op({ name: 'project.delete', meta: mutation, params: deleteParams, run: (ctx, params) => deleteProject(ctx, params) }),
] as const;
