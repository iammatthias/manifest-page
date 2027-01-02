// An approval link (DESIGN 34.21): a publisher that has published nothing has no issue link for /admin to
// read its key from, so it names its founding key instead. The publisher ID and the key ID are hashes of that
// key, so the link can name no other publisher than the key's own. The name is the sender's word, checked by nobody.
import { keyIdOf, publisherIdOf, isValidPublicKey, type PublicKey } from '@manifest/protocol';
import type { ShortKey } from './shape';

const NAME_MAX = 80;
const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu;
const shownName = (name: string) => [...name.replace(UNSEEN, '')].slice(0, NAME_MAX).join('').trim();

export interface ApprovalRequestLink {
  publisher: string;
  key: ShortKey;
  name: string;
}

export const approvalLink = (studioOrigin: string, key: { x: string; y: string }, name: string): string => `${studioOrigin}/admin#${new URLSearchParams({ x: key.x, y: key.y, name: shownName(name) })}`;

/** What an approval link for this Studio asks, or null when it is not one. */
export async function readApprovalLink(studioOrigin: string, text: string): Promise<ApprovalRequestLink | null> {
  const prefix = `${studioOrigin}/admin#`;
  if (!text.startsWith(prefix)) return null;
  const params = new URLSearchParams(text.slice(prefix.length));
  if ([...params.keys()].sort().join() !== 'name,x,y') return null;
  const [x, y] = [params.get('x')!, params.get('y')!];
  const publicKey: PublicKey = { alg: 'ES256', crv: 'P-256', x, y };
  try {
    const keyId = await keyIdOf(publicKey);
    if (!(await isValidPublicKey(publicKey, keyId))) return null;
    return { publisher: await publisherIdOf(publicKey), key: { keyId, x, y }, name: shownName(params.get('name')!) };
  } catch {
    return null;
  }
}
