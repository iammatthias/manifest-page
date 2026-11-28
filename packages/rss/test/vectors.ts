// Valid version 2 links from factory/protocol-v2/vectors. Their signatures come from the
// protocol model's software key: synthetic, never a passkey ceremony.
import { validateInertHtml } from '@manifest/content/reader';
import type { VerifierProfile } from '@manifest/protocol';
import { inspectLink, type LinkContentPolicy } from '@manifest/protocol/v2';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const PROFILE: VerifierProfile = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

/** The caller's clock for these tests, epoch milliseconds: well before any fixture expiry. */
export const NOW = Date.parse('2026-11-22T12:00:00.000Z');

const VECTORS = join(import.meta.dir, '../../../factory/protocol-v2/vectors');
const load = <T>(name: string): T => JSON.parse(readFileSync(join(VECTORS, name), 'utf8')) as T;

type Vector = { expect: string; why?: string; edition?: number; url: string; link: { kind: string } };
const links = load<{ vectors: Vector[] }>('link.json').vectors;

/** Edition 9 of 9: the one edition the link carries. */
export const EDITION_LINK = links.find((v) => v.expect === 'valid')!;

/** manifest-html/1 through the content package, as the reader's policy applies it to a document. */
export const textPolicy: LinkContentPolicy = ({ document }) => {
  const validated = validateInertHtml(document.html);
  return validated.ok ? { ok: true, assetHashes: validated.assetHashes } : { ok: false, code: 'CONTENT_POLICY_VIOLATION', message: validated.reason };
};

export const inspect = (vector: Vector, contentPolicy: LinkContentPolicy = textPolicy) => inspectLink({ form: 'url', url: vector.url }, { profile: PROFILE, now: NOW, contentPolicy });
