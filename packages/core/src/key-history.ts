/**
 * The publisher's passkeys as a screen lists them, read from publisher.read: every key the
 * selected authority history ever held, when it was added and retired, whether it is active,
 * and which one this browser signs with. The signing key is the first active credential label;
 * the labels are kept most recently used first (credentials.ts), so it is also the key this
 * project used last. After a restore that order is the one the backup's browser had.
 */
import type { LocalPublisher } from './ports/store';
import { decodeBase64Url, type AuthorityCertificate } from '@manifest/protocol';
import { signingKey } from './freeze';

export type KeyEntry = {
  keyId: string;
  /** The first six bytes of the keyId, as four-digit hex groups, like the publisher fingerprint. */
  shortId: string;
  credentialId: string;
  label: string;
  /** The founding key of the publisher; its fingerprint derives from it. */
  founding: boolean;
  /** createdAt of the authority record that first listed the key. */
  addedAt: string;
  /** createdAt of the authority record that first left it out, or null while it is active. */
  retiredAt: string | null;
  active: boolean;
  /** The key this browser signs with next, which is the one this project used last. */
  usedLast: boolean;
};

export function shortKeyId(keyId: string): string {
  const hex = Array.from(decodeBase64Url(keyId).subarray(0, 6), (byte) => byte.toString(16).padStart(2, '0')).join('');
  return (hex.match(/.{4}/g) ?? []).join(' ');
}

/** Active keys first in signing order, then retired keys, newest retirement first. */
export function keyHistory(publisher: LocalPublisher | null, chain: readonly AuthorityCertificate[]): KeyEntry[] {
  if (!publisher || chain.length === 0) return [];
  const entries = new Map<string, KeyEntry>();
  let previous = new Set<string>();
  for (const { body } of chain) {
    const now = new Set(body.activeKeys.map((k) => k.keyId));
    for (const key of body.activeKeys) {
      if (!entries.has(key.keyId)) {
        entries.set(key.keyId, {
          keyId: key.keyId,
          shortId: shortKeyId(key.keyId),
          credentialId: key.credentialId,
          label: '',
          founding: body.epoch === 0,
          addedAt: body.createdAt,
          retiredAt: null,
          active: true,
          usedLast: false,
        });
      }
    }
    for (const keyId of previous) if (!now.has(keyId)) entries.get(keyId)!.retiredAt ??= body.createdAt;
    previous = now;
  }
  for (const entry of entries.values()) entry.active = previous.has(entry.keyId);
  const order = new Map(publisher.credentials.map((c, i) => [c.keyId, i]));
  for (const credential of publisher.credentials) {
    const entry = entries.get(credential.keyId);
    if (entry) entry.label = credential.label;
  }
  const rank = (e: KeyEntry) => order.get(e.keyId) ?? Number.MAX_SAFE_INTEGER;
  const active = [...entries.values()].filter((e) => e.active).sort((a, b) => rank(a) - rank(b) || (a.addedAt < b.addedAt ? -1 : 1));
  const retired = [...entries.values()].filter((e) => !e.active).sort((a, b) => (a.retiredAt! < b.retiredAt! ? 1 : -1));
  const signing = active.length > 0 ? signingKey(chain, publisher).keyId : null;
  for (const entry of active) entry.usedLast = entry.keyId === signing;
  return [...active, ...retired];
}
