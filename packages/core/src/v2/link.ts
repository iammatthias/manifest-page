/**
 * Version 2 edition links as Studio builds them (link format 4, MP2-190): one edition, its inclusion
 * path, the head an identity key signed, and the key history. Built with the
 * protocol's linkOf over a FullTree backed by what this browser holds, measured with the protocol's
 * encoders, and self-inspected with inspectLink and the inert content policy before anything is
 * committed or handed out.
 */
import { validateInertHtml } from '@manifest/content';
import { ProtocolError, type KeyDescriptor } from '@manifest/protocol';
import {
  encodeLinkFile,
  encodeLinkJson,
  encodeLinkUrl,
  inspectLink,
  linkOf,
  type FullTree,
  type HeadMaterial,
  type Link,
  type LinkContentPolicy,
  type LinkInspection,
  type PublishedEdition,
  type Subtrees,
  type VerifiedLink,
  type WebAuthnProof2,
} from '@manifest/protocol/v2';
import { fromProtocol } from '../boundary';
import type { Host } from '../deps';
import { ApiFailure, fail } from '../envelope';
import { reservedProof, type Encoded } from '../measure';

/**
 * Step 9 for version 2 (MP2-070): inert HTML, and the images it shows, which inspectLink then
 * requires to equal the edition's assetHashes (MP2-042). Version 1 also refused links to editions
 * outside the signed manifest; version 2 has no manifest to resolve one against and the reader's
 * version 2 rule is not written yet, so a document that links to an edition is refused.
 */
export const inertLinkPolicy: LinkContentPolicy = ({ document }) => {
  const validated = validateInertHtml(document.html);
  if (!validated.ok) return { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: `document violates manifest-html/1: ${validated.reason}` };
  if (validated.editionHashes.length > 0) return { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: 'a document cannot link to other editions yet' };
  return { ok: true, assetHashes: validated.assetHashes };
};

/** What a link names besides the edition: the head, its proof and the key history that authenticate it. */
export type Signed = HeadMaterial;

/** A FullTree over held subtrees; asking for a range they do not determine is MISSING_CONTENT. */
function treeOf(subtrees: Subtrees): FullTree {
  return {
    size: subtrees.size,
    root: subtrees.root,
    subtree: async (range) =>
      (await subtrees.subtree(range)) ??
      fail('MISSING_CONTENT', 'this browser does not hold the proof for this edition; open a newer link of it first', { diagnosticCode: 'proof-not-held' }),
  };
}

export const editionLink = (signed: Signed, subtrees: Subtrees, entry: PublishedEdition): Promise<Link> => linkOf(signed, { tree: treeOf(subtrees) }, entry);

/** A `publication-head` proof of reserved size (MP-API-012), for measuring before the passkey is asked. */
export async function reservedHeadProof(headHash: string, key: KeyDescriptor): Promise<WebAuthnProof2> {
  return { ...(await reservedProof(headHash, key)), purpose: 'publication-head' };
}

/** A link measured for both formats. `url` is null when the URL bounds are exceeded. */
export type Measured = Encoded & { link: Link; urlFits: boolean };

// The codec is typed for format 2's Link; it packs any link object, and format 4 has its own shapes.
const asEncodable = (link: Link) => link as never;

/**
 * Measures through the protocol's own encoders. When even the file bounds are exceeded the
 * compressed size is not produced, so `compressed` is empty and the decoded size reports the limit.
 */
export async function measureLink(link: Link, readerOrigin: string): Promise<Measured> {
  const canonicalBytes = encodeLinkJson(asEncodable(link)).length;
  const compressed = await attempt(() => encodeLinkFile(asEncodable(link)));
  const url = compressed ? await attempt(() => encodeLinkUrl(asEncodable(link), readerOrigin)) : null;
  return { link, compressed: compressed ?? new Uint8Array(), canonicalBytes, url: url ?? '', urlFits: url !== null };
}

/** The encoder's result, or null when it refuses with SIZE_LIMIT. */
async function attempt<T>(encode: () => Promise<T>): Promise<T | null> {
  try {
    return await encode();
  } catch (error) {
    if (error instanceof ProtocolError && error.code === 'SIZE_LIMIT') return null;
    throw error;
  }
}

/** The bytes to hand out: the `.manifest` file bytes (also the URL payload). */
export const fileBytes = (link: Link) => encodeLinkFile(asEncodable(link));

/** The verifier's clock (MP2-156): `now` is the host's, as epoch milliseconds. The protocol package reads no clock. */
export const clockOf = (deps: Pick<Host, 'now'>) => Date.parse(deps.now());

/**
 * The link an inspection verified, or the refusal. An entry past its expiresAt (MP2-156) is refused with
 * diagnosticCode EXPIRED and its date, and nothing of the entry: the screens that show it are the next task's.
 */
export function requireVerified(inspection: LinkInspection): VerifiedLink {
  if (inspection.status === 'verified') return inspection.verified;
  if (inspection.status === 'expired') return fail('INVALID_ARGUMENT', `This issue expired on ${inspection.expiresAt}.`, { diagnosticCode: 'EXPIRED' });
  throw new ApiFailure(fromProtocol(inspection.error));
}

/**
 * inspectLink over the exact output with the inert policy, as a fresh reader would; anything but verified
 * is refused. `now` (epoch milliseconds) is the instant to judge expiry at: a publish passes the instant the
 * entry was made, an export passes the clock.
 */
export async function selfInspect(deps: Pick<Host, 'profile'>, bytes: Uint8Array, now: number): Promise<VerifiedLink> {
  return requireVerified(await inspectLink({ form: 'file', bytes }, { profile: deps.profile, contentPolicy: inertLinkPolicy, now }));
}
