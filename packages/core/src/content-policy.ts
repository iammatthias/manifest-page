/**
 * MP-PRO-070 step 8 for author-side self-inspection: documents must pass validateInertHtml,
 * use exactly their edition's assets, and link only to editions in the signed manifest.
 * Raster assets pass the same structural check the reader runs (checkAsset, over protocol's
 * checkRaster), so a valid image publishes and an invalid one is refused before signing.
 */
import { validateInertHtml } from '@manifest/content';
import type { ContentPolicy, ContentPolicyVerdict } from '@manifest/protocol';
import { checkAsset } from './assets';

const reject = (message: string): ContentPolicyVerdict => ({ ok: false, code: 'CONTENT_POLICY_VIOLATION', message });

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((value) => b.includes(value));

export const inertContentPolicy: ContentPolicy = ({ record, editions, manifest }) => {
  if (record.kind === 'asset') {
    const verdict = checkAsset(record);
    return verdict.ok ? { ok: true } : { ok: false, code: 'INVALID_ASSET', message: `asset failed the raster check: ${verdict.problem}` };
  }
  const validated = validateInertHtml(record.html);
  if (!validated.ok) return reject(`document violates manifest-html/1: ${validated.reason}`);
  if (!editions.every((edition) => sameSet(edition.assetHashes, validated.assetHashes))) {
    return reject('document assets differ from its edition assetHashes');
  }
  const listed = new Set(manifest.publications.flatMap((p) => p.editions.map((e) => e.editionHash)));
  if (!validated.editionHashes.every((hash) => listed.has(hash))) return reject('document links to an edition outside the signed manifest');
  return { ok: true };
};
