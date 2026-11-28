/**
 * Continuing a publication in another browser from one of the publisher's own links or files
 * (DESIGN.md sections 19, 20, 27): publication.adopt. A link of format 4 carries the head proof
 * and the key history, so a browser that holds nothing of the publication takes it whole from the
 * link alone. It goes through mergePublication, the one entry that
 * relates a remote head to this browser's log and stores only what moves it forward. Nothing is fetched.
 */
import { inspectLink, type VerifiedLink } from '@manifest/protocol/v2';
import { projectOf } from '../author-state';
import type { Host } from '../deps';
import { fail } from '../envelope';
import { publisherOf } from './identity';
import { clockOf, inertLinkPolicy, requireVerified } from './link';
import { mergePublication, remoteOfLink, type PublicationMergeResult } from './merge';
import { heldSequences, loadLog, logOf } from './state';
import { transportOf, type ShareInput } from './share';

export type AdoptionOutcome =
  /** Not held before: stored. */
  | 'adopted'
  /** The held head is this one: nothing changed but what it brings (a signature, the newest edition's records). */
  | 'same'
  /** Newer than the held head and proven to extend it: stored. */
  | 'extends'
  /** Older than the held head: nothing changed, this browser never goes backward. */
  | 'older'
  /** Both browsers appended to this publication: the fork rule kept one and republished the other's editions on top. */
  | 'conflict'
  /** Newer, but what it carries cannot show that it extends the held head: nothing changed; open the newest link. */
  | 'unverified';

export type AdoptedPublication = {
  publicationId: string;
  outcome: AdoptionOutcome;
  /** Whether anything was written for this publication. */
  stored: boolean;
  /** The head size this browser now holds for the publication. */
  size: number;
  /** How many editions' records this browser holds for it. */
  held: number;
  /**
   * True whenever this browser cannot prove there is no newer head: always after adopting from a
   * link, since editions published elsewhere after it would be left out. The screen warns once.
   */
  mayNotBeNewest: boolean;
  reason: string | null;
};

export type AdoptionData = {
  publications: AdoptedPublication[];
  merge: PublicationMergeResult;
  projectRevision: number;
};

const REASONS: Partial<Record<AdoptionOutcome, string>> = {
  older: 'This browser already holds a newer version of this publication.',
  unverified: 'This cannot be checked against the version this browser holds. Use a link to the newest issue.',
};

async function verifiedLinkOf(deps: Pick<Host, 'profile' | 'readerOrigin' | 'now'>, input: ShareInput): Promise<VerifiedLink> {
  return requireVerified(await inspectLink(transportOf(input), { profile: deps.profile, contentPolicy: inertLinkPolicy, readerOrigin: deps.readerOrigin, now: clockOf(deps) }));
}

const anotherPublisher = (path: string) =>
  fail('INVALID_ARGUMENT', "This was published by another publisher. Only the publisher's own links can continue a publication here.", {
    fieldPath: path,
    diagnosticCode: 'another-publisher',
  });

export async function adoptPublication(deps: Pick<Host, 'store' | 'profile' | 'readerOrigin' | 'now'>, params: { projectId: string; input: ShareInput }): Promise<AdoptionData> {
  const project = projectOf(deps.store, params.projectId);
  const log = logOf(project);
  const verified = await verifiedLinkOf(deps, params.input);
  const context = await publisherOf(deps, project);
  const remote = await remoteOfLink(context, verified, params.input.kind === 'file' ? 'file' : 'edition');
  if ('refused' in remote) return anotherPublisher('/params/input');
  if (verified.entry.sequence !== verified.head.size) {
    fail('INVALID_ARGUMENT', 'This link is to an older issue, so the publication cannot be continued from it. Use a link to the newest issue.', {
      fieldPath: '/params/input',
      diagnosticCode: 'not-newest-edition',
      resolution: 'request-new-copy',
    });
  }
  const publicationId = verified.head.publicationId;
  const before = await loadLog(log, publicationId);
  const { relation, ...merge } = await mergePublication(deps, project, remote);
  if (merge.outcome === 'refused') {
    fail('INVALID_ARGUMENT', 'This publication was deleted.', { fieldPath: '/params/input', diagnosticCode: merge.reason ?? 'refused' });
  }
  const after = await loadLog(log, publicationId);
  // The merge took nothing and nothing was held: an unproven head above the unproven bound (29.7, MP2-214).
  if (after === null && before === null) {
    fail('INVALID_ARGUMENT', 'This publication cannot be signed here. It was not added.', { fieldPath: '/params/input', diagnosticCode: 'cannot-be-signed' });
  }
  const outcome: AdoptionOutcome = relation === null ? 'adopted' : relation;
  const stored = after !== null && JSON.stringify(after) !== JSON.stringify(before);
  const state = after ?? before!;
  return {
    publications: [
      {
        publicationId,
        outcome,
        stored,
        size: state.continuation.head.size,
        held: heldSequences(state.held, state.continuation.head.size).length,
        mayNotBeNewest: outcome !== 'older',
        reason: REASONS[outcome] ?? null,
      },
    ],
    merge,
    projectRevision: merge.projectRevision,
  };
}
