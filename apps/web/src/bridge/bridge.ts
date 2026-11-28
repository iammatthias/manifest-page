/**
 * The local browser bridge (API.md MP-API-003, MP-API-004, MP-API-017, MP-API-029;
 * ARCHITECTURE.md MP-AGT-005): `window.manifest.call(request)` in the page, for a script or a
 * browser agent that already has the page open. It takes the same request envelope as the SDK
 * and resolves to the same response envelope, by calling the same service the page's controls
 * call.
 *
 * Its rules:
 * - It is installed only by the application's own script on its own origin. It opens no
 *   postMessage channel, network listener or remote endpoint, so another origin cannot reach it.
 * - It runs only the operations this surface offers (Studio or reader). Anything else fails
 *   INVALID_ARGUMENT at /operation, so a reader page never looks able to change a Studio project.
 * - A request is copied through JSON first, so functions, DOM nodes and getters never reach an
 *   operation (MP-API-002).
 * - Operations under the signer policy never take a caller's `proof` or `written`: only the page
 *   asks the passkey (HUMAN-AGENTS MP-ACT-004; release review S2). A ceremony a prepare hands out
 *   over the bridge carries no value to write. Committing it (edition.publish, ceremony.commit)
 *   runs the host's `perform` hook, which shows the person the trusted review of that ceremony and
 *   makes the passkey prompt itself on their tap, so a decline comes before anything is signed or
 *   written. Other signer-policy operations (credential changes) run only after the host's
 *   `approve` hook. Without its hook an operation fails INTERACTION_REQUIRED and nothing is signed.
 *   Text in the request never forms a review (MP-ACT-009).
 * - A prepare that would also sign unsigned input from another device answers `unsigned` and
 *   `accept` (DESIGN 29.3 item 4), and a script gets that answer as it is. Accepting it is the
 *   person's, after Studio shows it, and Studio's review shows no such list yet, so a request that
 *   carries `acceptUnsigned` is refused: a script's acceptance is not the person's.
 * - A prepare that answers `read-needed` (no session can carry a write until the passkey is read,
 *   as after a page load) runs the host's `readFirst` hook: the page shows its review, and the
 *   person's tap there reads the passkey. Only then is the same prepare dispatched once more, and its
 *   answer is the script's, its ceremony stripped of the write as every other. A script never makes
 *   the read itself.
 * - After a mutation succeeds, `onMutation` lets the page show the same saved state its own
 *   controls would.
 */
import type { Ceremony, OperationMeta } from '@manifest/core';

export type Envelope = { apiVersion: 1; operation: string; requestId: string; ok: boolean; [field: string]: unknown };
export type Dispatch = (request: unknown) => Promise<Envelope>;

export type BridgeOperation = { name: string; meta: OperationMeta };

export type BridgeOptions = {
  surface: 'studio' | 'reader';
  operations: readonly BridgeOperation[];
  dispatch: Dispatch;
  /**
   * Opens the trusted review for a signer-policy request and resolves once the person has
   * decided; the dispatch then runs and the credential prompt follows. Absent means no approval
   * path exists on this page.
   */
  approve?: (request: { operation: string; params: unknown }) => Promise<'approved' | 'declined'>;
  /**
   * Shows the trusted review of a ceremony this bridge handed out and, on the person's tap, makes
   * its passkey prompt. Absent means no script can commit a ceremony on this page.
   */
  perform?: (request: { operation: string; params: Record<string, unknown>; ceremony: Ceremony }) => Promise<Performed>;
  /**
   * Shows the review of a prepare that needs the passkey read first and, on the person's tap, reads
   * it. Absent means a script's prepare after a page load answers `read-needed` as it is.
   */
  readFirst?: (request: { operation: string; params: unknown }) => Promise<Performed>;
  onMutation?: (operation: string, response: Envelope) => void;
  /**
   * Whether a signer-policy request may reach `projectId`: the account this tab is logged into, still
   * held (DESIGN 33.6, M2, N4). Asked before `approve` and before `perform`, so no dialog and no prompt is
   * made for another account; false answers as for a project that does not exist.
   */
  scope?: (projectId: unknown) => Promise<boolean>;
  /**
   * The login this tab is in now (DESIGN 33.6): a ceremony is handed out under one login and void under
   * any other, as after a reload. A switch keeps the page, so it is what voids what the account left was handed.
   */
  login?: () => unknown;
};

/** What the page's own prompt for a ceremony gave: what the commit takes, a decline before any prompt, or a prompt that failed. */
export type Performed = { kind: 'performed'; proof: unknown; written: boolean | null } | { kind: 'declined' } | { kind: 'failed'; code: string; message: string; diagnosticCode?: string };

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function failure(request: unknown, code: string, message: string, extra: { fieldPath?: string | null; diagnosticCode?: string | null; resolution?: string | null } = {}): Envelope {
  const fields = typeof request === 'object' && request !== null ? (request as Record<string, unknown>) : {};
  return {
    apiVersion: 1,
    operation: typeof fields.operation === 'string' ? fields.operation : '',
    requestId: typeof fields.requestId === 'string' && REQUEST_ID.test(fields.requestId) ? fields.requestId : '',
    ok: false,
    error: { code, message, retryable: false, fieldPath: extra.fieldPath ?? null, diagnosticCode: extra.diagnosticCode ?? null, resolution: extra.resolution ?? null, limitDetails: null },
  };
}

/** The bridge's call function, without installing it. Exported for tests. */
export function bridgeCall(options: BridgeOptions): (request: unknown) => Promise<Envelope> {
  const byName = new Map(options.operations.map((o) => [o.name, o]));
  /** The ceremonies prepares answered over this bridge, as the service made them, by ceremonyId. */
  const ceremonies = new Map<string, Handed>();
  return async (input) => {
    let request: unknown;
    try {
      request = JSON.parse(JSON.stringify(input));
    } catch {
      return failure(null, 'INVALID_ARGUMENT', 'The request is not JSON data.', { fieldPath: '' });
    }
    const name = typeof request === 'object' && request !== null ? (request as { operation?: unknown }).operation : undefined;
    const operation = typeof name === 'string' ? byName.get(name) : undefined;
    if (!operation) {
      return failure(request, 'INVALID_ARGUMENT', `This page does not offer ${typeof name === 'string' ? name : 'that operation'}. Call system.describe for the list.`, {
        fieldPath: '/operation',
        diagnosticCode: 'not-on-this-surface',
      });
    }
    const sent = (request as { params?: unknown }).params;
    if (typeof sent === 'object' && sent !== null && !Array.isArray(sent) && 'acceptUnsigned' in sent) {
      return failure(request, 'INVALID_ARGUMENT', 'Only a person on this page can accept what came from another device without a signature. Leave out acceptUnsigned.', {
        fieldPath: '/params/acceptUnsigned',
        diagnosticCode: 'caller-accept',
      });
    }
    if (operation.meta.interactionRequirement === 'signer-policy') {
      const params = (request as { params?: unknown }).params;
      const fields = typeof params === 'object' && params !== null && !Array.isArray(params) ? (params as Record<string, unknown>) : {};
      for (const field of ['proof', 'written'] as const) {
        if (field in fields) {
          return failure(request, 'INVALID_ARGUMENT', 'This page makes the passkey prompt itself. Leave out proof and written.', { fieldPath: `/params/${field}`, diagnosticCode: 'caller-proof' });
        }
      }
      const interaction = () =>
        failure(request, 'INTERACTION_REQUIRED', 'Signing needs a person to review and approve it on this page. Nothing was signed; the preparation is kept.', {
          resolution: options.surface === 'studio' ? 'approve-in-studio' : 'use-studio',
        });
      // The same answer core gives for a project that does not exist.
      const notFound = () => failure(request, 'INVALID_ARGUMENT', 'no such project', { fieldPath: '/params/projectId', diagnosticCode: 'project-not-found' });
      const outOfScope = async (projectId: unknown) => options.scope && !(await options.scope(projectId)) && notFound();
      if (typeof fields.ceremonyId === 'string') {
        const handed = ceremonies.get(fields.ceremonyId);
        if (!handed || (options.login && handed.login !== options.login())) {
          return failure(request, 'STALE_PREPARATION', 'No ceremony with this ceremonyId was prepared over this bridge. Prepare it again.', { fieldPath: '/params/ceremonyId', diagnosticCode: 'ceremony-not-found' });
        }
        // What the service would refuse after the prompt is refused before it, so a refused commit never writes the passkey.
        const { ceremony, preparationId } = handed;
        if ((ceremony.kind === 'publish') !== (operation.name === 'edition.publish') || (preparationId !== null && fields.preparationId !== preparationId)) {
          return failure(request, 'STALE_PREPARATION', 'This ceremony belongs to another preparation or operation. Prepare it again.', { fieldPath: '/params/ceremonyId', diagnosticCode: 'ceremony-of-another-preparation' });
        }
        // A commit names its ceremony's project, which the review and the prompt are made for.
        const elsewhere = fields.projectId !== handed.projectId ? notFound() : await outOfScope(handed.projectId);
        if (elsewhere) return elsewhere;
        if (!options.perform) return interaction();
        const done = await options.perform({ operation: operation.name, params: fields, ceremony });
        if (done.kind === 'declined') return failure(request, 'PASSKEY_CANCELLED', 'The review was declined. Nothing was signed or written.');
        if (done.kind === 'failed') return failure(request, done.code, done.message, { diagnosticCode: done.diagnosticCode ?? null });
        request = { ...(request as object), params: { ...fields, proof: done.proof, written: done.written } };
      } else {
        if (!options.approve) return interaction();
        const elsewhere = await outOfScope(fields.projectId);
        if (elsewhere) return elsewhere;
        const decision = await options.approve({ operation: operation.name, params });
        if (decision !== 'approved') return failure(request, 'PASSKEY_CANCELLED', 'The review was declined. Nothing was signed.');
      }
    }
    let response = await options.dispatch(request);
    if (readNeeded(response) && options.readFirst) {
      const read = await options.readFirst({ operation: operation.name, params: (request as { params?: unknown }).params });
      if (read.kind === 'declined') return failure(request, 'PASSKEY_CANCELLED', 'The review was declined. Nothing was read, signed or written.');
      if (read.kind === 'failed') return failure(request, read.code, read.message, { diagnosticCode: read.diagnosticCode ?? null });
      response = await options.dispatch(request);
    }
    if (response.ok && operation.meta.persistentMutation) options.onMutation?.(operation.name, response);
    return handOut(response, ceremonies, (request as { params?: { projectId?: unknown } }).params?.projectId, options.login?.());
  };
}

/** A prepare's answer that no ceremony can be made until the passkey is read (MP2-227). */
const readNeeded = (response: Envelope) => {
  const error = response.ok ? null : (response['error'] as { code?: unknown; diagnosticCode?: unknown } | undefined);
  return error?.code === 'STALE_PREPARATION' && error.diagnosticCode === 'read-needed';
};

/**
 * Keeps the ceremony a prepare answered and hands the caller a copy with no value to write: the
 * page's own prompt writes the passkey, after the person's review.
 */
/** A ceremony as the service made it, the preparation a publish ceremony belongs to, and the project its prepare named (M2). */
type Handed = { ceremony: Ceremony; preparationId: string | null; projectId: unknown; login: unknown };

function handOut(response: Envelope, ceremonies: Map<string, Handed>, projectId: unknown, login: unknown): Envelope {
  const data = response['data'];
  if (!response.ok || typeof data !== 'object' || data === null || !('ceremony' in data)) return response;
  const { ceremony, preparationId } = data as { ceremony: Ceremony | null; preparationId?: unknown };
  if (ceremony === null || typeof ceremony?.ceremonyId !== 'string') return response;
  ceremonies.set(ceremony.ceremonyId, { ceremony, preparationId: typeof preparationId === 'string' ? preparationId : null, projectId, login });
  return { ...response, data: { ...data, ceremony: { ...ceremony, write: null } } };
}

/** Installs `window.manifest` once. It cannot be replaced or extended afterwards. */
export function installBridge(options: BridgeOptions): void {
  if ('manifest' in globalThis) return;
  const bridge = Object.freeze({ apiVersion: 1 as const, surface: options.surface, call: bridgeCall(options) });
  Object.defineProperty(globalThis, 'manifest', { value: bridge, writable: false, configurable: false, enumerable: false });
}
