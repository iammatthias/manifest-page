/**
 * The publish transaction as a state machine (MP-CNT-008, MP-API-011). A signed envelope whose
 * local commit failed is its own recoverable state: a retry commits the same frozen bytes
 * without another credential prompt.
 */
import type { SigningInput } from './deps';
import type { ApiError } from './envelope';
import type { HeadPublishResult } from './v2/edition';
import type { PublishResult } from './wire';

export type PublishState =
  | { phase: 'prepared' }
  | { phase: 'awaiting-proof'; challenge: SigningInput }
  | { phase: 'verifying' }
  | { phase: 'committing' }
  | { phase: 'signed-uncommitted'; error: ApiError }
  | { phase: 'published'; result: PublishResult | HeadPublishResult }
  | { phase: 'failed'; error: ApiError };

export type PublishPhase = PublishState['phase'];

const NEXT: Readonly<Record<PublishPhase, readonly PublishPhase[]>> = {
  // committing directly when a signed-uncommitted envelope is retried.
  prepared: ['awaiting-proof', 'verifying', 'committing', 'failed'],
  'awaiting-proof': ['verifying', 'failed'],
  verifying: ['committing', 'failed'],
  committing: ['published', 'signed-uncommitted', 'failed'],
  'signed-uncommitted': [],
  published: [],
  failed: [],
};

export const isTerminal = (phase: PublishPhase) => NEXT[phase].length === 0;

/** One publish attempt. Every change goes through `to`, which rejects transitions the table lacks. */
export class PublishTransaction {
  private current: PublishState = { phase: 'prepared' };

  constructor(
    readonly preparationId: string,
    private readonly observe: (preparationId: string, state: PublishState) => void = () => {},
  ) {
    observe(preparationId, this.current);
  }

  get state(): PublishState {
    return this.current;
  }

  to(next: PublishState): void {
    if (!NEXT[this.current.phase].includes(next.phase)) {
      throw new Error(`publish transaction cannot move from ${this.current.phase} to ${next.phase}`);
    }
    this.current = next;
    this.observe(this.preparationId, next);
  }
}
