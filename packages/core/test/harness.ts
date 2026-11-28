/**
 * A Studio with a founded publisher over the real @manifest/adapters-browser store on
 * fake-indexeddb, and a counting synthetic signer. See software-authenticator.ts.
 */
import { openStudio, studioMigrationsV2, type LocalId, type StudioStore } from '@manifest/adapters-browser';
import { validateInertHtml } from '@manifest/content';
import {
  encodeBase64Url,
  foundPublisher,
  inspectBundle,
  type ChallengeInput,
  type ContentPolicy,
  type Inspection,
  type Transport,
  type WebAuthnProof,
} from '@manifest/protocol';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { compileInProcess } from '../src/in-process';
import { AuthorService, type ApiError, type AuthorServiceDeps, type DataOf2, type OperationName2, type ParamsOf2, type Compile, type DataOf, type OperationName, type ParamsOf, type PublishPhase, type ShareSelection } from '../src';
import { deterministicAuthenticator, seededRandom, seededUuid } from './deterministic';
import { deviationOf, isAmendment, requestErrors, responseErrors, type Format } from './schema';
import { PROFILE, softwareAuthenticator } from './software-authenticator';

// Browsers provide IDBKeyRange globally; Bun does not.
globalThis.IDBKeyRange ??= IDBKeyRange;

export const PRODUCTION_READER = 'https://manifest.page';

/** validateInertHtml as the content policy, as a fresh reader applies it. */
export const inertPolicy: ContentPolicy = ({ record }) => {
  if (record.kind === 'asset') return { ok: false, code: 'INVALID_ASSET', message: 'no assets expected' };
  const validated = validateInertHtml(record.html);
  return validated.ok ? { ok: true } : { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: validated.reason };
};

export const inspect = (transport: Transport): Promise<Inspection> => inspectBundle(transport, { profile: PROFILE, contentPolicy: inertPolicy });

export function verified(inspection: Inspection) {
  if (inspection.status !== 'verified') throw new Error(`expected a verified bundle, got ${inspection.status}: ${inspection.error.message}`);
  return inspection;
}

export const defaultSelection = (overrides: Partial<ShareSelection> = {}): ShareSelection => ({
  publications: [],
  featuredEditionId: null,
  newEdition: { position: 'last', featured: false },
  includeExistingSources: false,
  ...overrides,
});

export type Options = {
  readerOrigin?: string;
  wrapStore?: (store: StudioStore) => StudioStore;
  compile?: Compile;
  /** Makes every id, key, nonce and signature a function of this seed, for repeatable fixtures. */
  seed?: string;
  /** Host capabilities a domain adds to AuthorServiceDeps, merged over the defaults. */
  host?: Partial<AuthorServiceDeps>;
  /** 2: a version 2 database (studioMigrationsV2) and a format 2 service. */
  format?: 1 | 2;
  /** An existing store to open the service over, for a second service on the same data. */
  factory?: IDBFactory;
  /** Found the publisher with an epoch-0 certificate that carries no approval, as Studio's one-prompt gate does (DESIGN 24.12). */
  bareFounding?: boolean;
};

export async function world(options: Options = {}) {
  let tick = Date.parse('2026-11-21T10:00:00.000Z');
  const now = () => new Date((tick += 1000)).toISOString();
  const random = options.seed ? seededRandom(options.seed) : (length: number) => crypto.getRandomValues(new Uint8Array(length));
  const newRequestId = options.seed ? seededUuid(seededRandom(`${options.seed}/requests`)) : () => crypto.randomUUID();
  const newId = options.seed ? (seededUuid(seededRandom(`${options.seed}/store`)) as () => LocalId) : undefined;
  const format = options.format ?? 1;
  const opened = await openStudio({ factory: options.factory ?? new IDBFactory(), channel: null, now, ...(newId ? { newId } : {}), ...(format === 2 ? { migrations: studioMigrationsV2 } : {}) });
  if (opened.kind !== 'ok') throw new Error('store did not open');
  const store = opened.value;

  const authenticator = options.seed ? deterministicAuthenticator(options.seed) : await softwareAuthenticator();
  const random32 = () => encodeBase64Url(random(32));
  const { publisher, authority, authorityHash } = await foundPublisher(authenticator.publicKey, authenticator.credentialId, now());
  const approvals = options.bareFounding ? [] : [await authenticator.prove({ purpose: 'authority', commitmentHash: authorityHash, keyId: publisher.foundingKey.keyId, nonce: random32() })];
  const founded = {
    publisher,
    certificate: { body: authority, approvals },
    userHandle: random32(),
    displayLabel: 'Night Shift Press',
    credential: { label: 'Synthetic key', transports: [] as [] },
  };
  const founding = await store.commitFoundedPublisher(founded, { project: 'new', label: 'Press' });
  if (founding.kind !== 'ok') throw new Error('publisher was not founded');

  const signer = {
    calls: 0,
    respond: (input: ChallengeInput): Promise<WebAuthnProof> => authenticator.prove(input),
  };
  const phases: PublishPhase[] = [];
  const deps: AuthorServiceDeps = {
    store: options.wrapStore ? options.wrapStore(store) : store,
    signer: async (input) => {
      signer.calls++;
      return signer.respond(input as ChallengeInput);
    },
    profile: PROFILE,
    compile: options.compile ?? compileInProcess,
    readerOrigin: options.readerOrigin ?? PRODUCTION_READER,
    now,
    random,
    onPublishState: (_, state) => void phases.push(state.phase),
    format,
    ...options.host,
  };
  const service = new AuthorService(deps);

  const projectId = founding.value.projectId;
  /** Every call a test makes is checked against api.schema.json, request and response. */
  async function call<Op extends OperationName>(operation: Op, params: ParamsOf<Op>, requestId: string = newRequestId()) {
    const request = { apiVersion: 1 as const, operation, requestId, params };
    const response = await service.call(request);
    // A format 2 service answers every operation, version 1's too, under the version 2 overlay.
    conform(operation, request, response, format);
    return response;
  }

  async function data<Op extends OperationName>(operation: Op, params: ParamsOf<Op>, requestId?: string): Promise<DataOf[Op]> {
    const response = await call(operation, params, requestId);
    if (!response.ok) throw new Error(`${operation} failed: ${JSON.stringify(response.error)}`);
    return response.data;
  }

  async function error<Op extends OperationName>(operation: Op, params: ParamsOf<Op>, requestId?: string): Promise<ApiError> {
    const response = await call(operation, params, requestId);
    if (response.ok) throw new Error(`${operation} unexpectedly succeeded`);
    return response.error;
  }

  const projectRevision = async () => (await data('publisher.read', { projectId })).projectRevision;

  async function publication(title = 'Field Notes') {
    const { publication } = await data('publication.create', {
      projectId,
      expectedRevision: await projectRevision(),
      publisherId: publisher.publisherId,
      title,
      description: 'A zine about walking.',
      branding: null,
    });
    return publication;
  }

  async function draft(publicationId: string, markdown = '# Issue one\n\nWe walked to the river.', title = 'Issue one') {
    return (await data('draft.create', { projectId, publicationId, expectedRevision: await projectRevision(), title, markdown })).draft;
  }

  async function prepare(
    draftId: string,
    options: { selection?: ShareSelection; outputFormat?: 'url' | 'file'; includeSource?: boolean } = {},
  ) {
    const { draft } = await data('draft.read', { projectId, draftId });
    return data('edition.prepare', {
      projectId,
      draftId,
      expectedRevision: draft.revision,
      selection: options.selection ?? defaultSelection(),
      includeSource: options.includeSource ?? false,
      outputFormat: options.outputFormat ?? 'url',
    });
  }

  /** A prepared preparation's id; fails the test for a blocked one. */
  async function ready(draftId: string, options: Parameters<typeof prepare>[1] = {}) {
    const prepared = await prepare(draftId, options);
    if (prepared.state === 'blocked') throw new Error(`preparation blocked: ${JSON.stringify(prepared.diagnostics)}`);
    return prepared;
  }

  const publish = (preparationId: string, requestId?: string) => call('edition.publish', { projectId, preparationId }, requestId);

  /** A format 2 call, checked against the version 2 overlay. */
  async function call2<Op extends OperationName2>(operation: Op, params: ParamsOf2<Op>, requestId: string = newRequestId()) {
    const request = { apiVersion: 1 as const, operation, requestId, params };
    const response = await service.call2(request);
    conform(operation, request, response, 2);
    return response;
  }
  async function data2<Op extends OperationName2>(operation: Op, params: ParamsOf2<Op>, requestId?: string): Promise<DataOf2[Op]> {
    const response = await call2(operation, params, requestId);
    if (!response.ok) throw new Error(`${operation} failed: ${JSON.stringify(response.error)}`);
    return response.data;
  }
  async function error2<Op extends OperationName2>(operation: Op, params: ParamsOf2<Op>, requestId?: string): Promise<ApiError> {
    const response = await call2(operation, params, requestId);
    if (response.ok) throw new Error(`${operation} unexpectedly succeeded`);
    return response.error;
  }

  return { store, deps, service, signer, phases, projectId, publisherId: publisher.publisherId, authenticator, founded, now, random, call, data, error, publication, draft, prepare, ready, publish, call2, data2, error2, newRequestId };
}

export type World = Awaited<ReturnType<typeof world>>;

/**
 * Fails the test when a request or response leaves api.schema.json as amended, unless the
 * response is a declared deviation the schema cannot express (schema.ts DEVIATIONS). Requests a
 * test builds to be invalid on purpose should go through service.call directly.
 */
export function conform(operation: string, request: unknown, response: unknown, format: Format = 1) {
  const requestProblem = requestErrors(operation, request, format);
  const deviation = deviationOf(operation, request, response, format);
  const responseProblem = deviation && !isAmendment(deviation) ? null : responseErrors(operation, response, format);
  if (requestProblem || responseProblem) {
    throw new Error(`${operation} left api.schema.json: ${[requestProblem && `request ${requestProblem}`, responseProblem && `response ${responseProblem}`].filter(Boolean).join('; ')}`);
  }
}
