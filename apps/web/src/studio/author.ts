import type { ApiError, AuthorService, DataOf, DataOf2, OperationName, OperationName2, ParamsOf, ParamsOf2 } from '@manifest/core';
import { observe } from './held';
import { holdUpdates } from './update';

/** An author service call that returned an error envelope. */
export class AuthorCallError extends Error {
  constructor(readonly error: ApiError) {
    super(error.message);
    this.name = 'AuthorCallError';
  }
}

/**
 * The author service bound to this browser's Studio project, which may have no publisher yet. Every
 * call either returns its data or throws AuthorCallError, and holds a reload into a newer build
 * until it ends, so a publish or a signature is never cut off.
 */
export class Author {
  constructor(
    readonly service: AuthorService,
    readonly projectId: string,
  ) {}

  async call<Op extends OperationName>(operation: Op, params: ParamsOf<Op>): Promise<DataOf[Op]> {
    const response = await holdUpdates(this.service.call({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params }));
    if (!response.ok) throw new AuthorCallError(response.error);
    return response.data;
  }

  /** A call on a version 2 build, typed by version 2's operations (format.ts). */
  async call2<Op extends OperationName2>(operation: Op, params: ParamsOf2<Op>): Promise<DataOf2[Op]> {
    const response = await holdUpdates(this.service.call2({ apiVersion: 1, operation, requestId: crypto.randomUUID(), params }));
    observe(response);
    if (!response.ok) throw new AuthorCallError(response.error);
    return response.data;
  }

  /**
   * Runs a call that names the current project revision. Another tab or an autosave can advance
   * the revision between the read and the call, so a stale revision is retried once.
   */
  async atProjectRevision<T>(run: (projectRevision: number) => Promise<T>): Promise<T> {
    const revision = async () => (await this.call('publisher.read', { projectId: this.projectId })).projectRevision;
    try {
      return await run(await revision());
    } catch (error) {
      if (!(error instanceof AuthorCallError && error.error.code === 'STALE_REVISION')) throw error;
      return run(await revision());
    }
  }
}

export const NEEDS_NEWEST_LINK = 'Open this publication’s newest link to continue it here.';

/** A sentence a writer can act on, for the failures Studio expects. */
export function plainMessage(error: ApiError): string {
  switch (error.code) {
    case 'STORAGE_QUOTA':
      return 'This browser is out of space. Free some, then try again.';
    case 'STORAGE_UNAVAILABLE':
      return 'Storage is not available. Try again.';
    case 'STALE_REVISION':
      return 'Changed in another tab. Reload.';
    case 'INVALID_ARGUMENT':
      if (error.fieldPath === '/params/title') return 'The title is too long. Keep it under 160 characters.';
      break;
  }
  // The engine's wording is for developers: the console keeps it, the screen says what did not happen.
  console.warn(error.code, error.diagnosticCode, error.message);
  return UNEXPECTED;
}

/** The line for a failure no screen has its own words for. */
export const UNEXPECTED = 'That did not work. Try again.';

export const errorMessage = (error: unknown) => {
  if (error instanceof AuthorCallError) return plainMessage(error.error);
  console.warn(error);
  return UNEXPECTED;
};

/** The line for a link that publication.adopt did not take up. Nothing was changed. */
export function adoptRefusal(error: unknown): string {
  // A link in an older format opens nowhere (DESIGN 29.10), so it cannot bring a publication here.
  if (error instanceof AuthorCallError && error.error.code === 'UNSUPPORTED_VERSION') return 'This link cannot be continued here. Ask for the newest link.';
  switch (error instanceof AuthorCallError ? error.error.diagnosticCode : undefined) {
    case 'another-publisher':
      return 'This link was signed with another passkey.';
    case 'not-newest-edition':
      return NEEDS_NEWEST_LINK;
    // Core's sentence: trying again cannot help, so it carries no "Try again".
    case 'cannot-be-signed':
      return (error as AuthorCallError).error.message;
    default:
      return errorMessage(error);
  }
}
