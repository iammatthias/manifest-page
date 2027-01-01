// One item of a list, opened and checked (DESIGN 34.13, 34.19 item 5): unwrapped with the list key,
// decrypted, verified, and bound to this list by HKDF and by its own publisher's listing proof. The
// reader shows what passes, and Studio counts an issue as listed by the same check.
import { decodeBase64Url, encodeBase64Url, type VerifierProfile } from '@manifest/protocol';
import type { VerifiedLink } from '@manifest/protocol/v2';
import { decryptIssue, listSecretsOf, unwrapKey } from './crypto';
import { parseListingProof, verifyListing } from './proof';
import { isSlug, type Environment, type ListItem } from './shape';

/** Verifications of listed issues at once (34.5): each holds one issue of at most 1.1 MB. */
const AT_ONCE = 4;

export interface OpenedItem {
  issueKey: Uint8Array;
  verified: VerifiedLink;
}

/** The item's issue, or null when any check fails. `verify` verifies the link whose fragment it is given. */
async function openItem(item: ListItem, listKey: Uint8Array, site: VerifierProfile & { environment: Environment }, verify: (fragment: string) => Promise<VerifiedLink | null>): Promise<OpenedItem | null> {
  if (!isSlug(item.slug)) return null;
  const proof = parseListingProof(item.proof);
  if (!proof) return null;
  const wrappedKey = decodeBase64Url(item.wrappedKey);
  const ciphertext = decodeBase64Url(item.ciphertext);
  const issueKey = await unwrapKey(listKey, item.slug, wrappedKey);
  if (!issueKey) return null;
  const fragment = await decryptIssue(issueKey, item.slug, ciphertext);
  const verified = fragment ? await verify(fragment) : null;
  if (!verified) return null;
  const secrets = await listSecretsOf(verified);
  if (encodeBase64Url(secrets.listKey) !== encodeBase64Url(listKey)) return null;
  return (await verifyListing(proof, { slug: item.slug, locator: secrets.locator, ciphertext, wrappedKey }, verified, site)) ? { issueKey, verified } : null;
}

/** Every item of a page, in its order: at most `AT_ONCE` are opened at a time, and one that throws fails alone. */
export async function openItems(items: readonly ListItem[], ...how: [listKey: Uint8Array, site: VerifierProfile & { environment: Environment }, verify: (fragment: string) => Promise<VerifiedLink | null>]): Promise<(OpenedItem | null)[]> {
  const opened: (OpenedItem | null)[] = new Array(items.length).fill(null);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        opened[i] = await openItem(items[i]!, ...how).catch(() => null);
      }
    }),
  );
  return opened;
}
