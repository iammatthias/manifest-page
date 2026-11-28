// SYNTHETIC: a software stand-in for the host's session (DESIGN 32.16, 32.19). Each software credential
// has a fixed synthetic PRF output, a function of its credential id, so every "browser" in a test
// derives the same key for the same passkey, as devices that share a passkey are measured to on one
// pair of the owner's devices. Nothing here is a passkey's PRF, a provider, a sync or a device.
import { decodeBase64Url, encodeBase64Url, sha256 } from '@manifest/protocol';
import { deriveValueKey, sealValue, valueDigest, valueMacInput, type ValueSealKey } from '@manifest/protocol/v2';
import type { SessionPort, SessionSnapshot } from '../../src/deps';
import type { PreparedWrite } from '../../src/v2/value';

/** The synthetic PRF output of the software credential `credentialId`. `variant` stands for a device that derives another key for the same passkey. */
export const softwarePrfOutput = (credentialId: string, variant = ''): Promise<Uint8Array> => sha256(new TextEncoder().encode(`software prf output ${credentialId} ${variant}`));

/** `projectId`: the project whose read this is, or undefined for a host that answers for every project (the tests that hold one). */
type Held = { snapshot: SessionSnapshot; key: ValueSealKey; counts: boolean; projectId: string | undefined };

export type SoftwareSession = {
  /** What core is given: the snapshot while the read counts, and a verify under its key. */
  port: SessionPort;
  /** The host's own passkey read of `credentialId` (key id `keyId`) returned `bytes`: the key is derived, and the basis is the name of those bytes, whatever is made of them. With `projectId`, the session is that project's only (DESIGN 33.2). */
  hold(credentialId: string, keyId: string, bytes: Uint8Array | null, variant?: string, projectId?: string): Promise<void>;
  /** The tap: the key check and the tag are added to a prepared write. Base64url of the sealed value. Rejects when the write was prepared under another session. */
  seal(write: PreparedWrite): Promise<string>;
  /** After a tap: a write the passkey took and core committed moves the basis to the value written; any other outcome of a write that was asked ends the session (MP2-227). */
  noteWrite(write: PreparedWrite | null, written: boolean | null, committed: boolean): void;
  /** What the session may write on, or null when it must read first. */
  basis(): { credentialId: string; digest: string } | null;
  /** The host says the read no longer counts. */
  lapse(): void;
  end(): void;
};

/** `random` draws each session's id: a seeded one where a test records bytes (the API fixtures). */
export function softwareSession(random: (length: number) => Uint8Array = (length) => crypto.getRandomValues(new Uint8Array(length))): SoftwareSession {
  let held: Held | null = null;
  const live = (projectId?: string) => (held !== null && held.counts && (projectId === undefined || held.projectId === undefined || held.projectId === projectId) ? held : null);
  return {
    port: {
      session: (projectId) => live(projectId)?.snapshot ?? null,
      verify: async (projectId, input, tag) => (await live(projectId)?.key.verify(input, tag)) ?? false,
    },
    async hold(credentialId, keyId, bytes, variant = '', projectId) {
      const key = await deriveValueKey(await softwarePrfOutput(credentialId, variant));
      held = { key, counts: true, projectId, snapshot: { id: encodeBase64Url(random(16)), credentialId, keyId, keyCheck: key.keyCheck, digest: await valueDigest(bytes) } };
    },
    async seal(write) {
      const session = live();
      if (!session || session.snapshot.id !== write.session) throw new Error('the write was prepared under another session');
      const [previous, stream] = [decodeBase64Url(write.previous), decodeBase64Url(write.stream)];
      return encodeBase64Url(sealValue(session.key.keyCheck, previous, await session.key.tag(valueMacInput(session.key.keyCheck, previous, stream)), stream));
    },
    noteWrite(write, written, committed) {
      if (write === null || held === null || held.snapshot.id !== write.session) return;
      held = written === true && committed ? { ...held, snapshot: { ...held.snapshot, digest: decodeBase64Url(write.name) } } : null;
    },
    basis: () => {
      const session = live();
      return session && { credentialId: session.snapshot.credentialId, digest: encodeBase64Url(session.snapshot.digest) };
    },
    lapse() {
      if (held) held = { ...held, counts: false };
    },
    end() {
      held = null;
    },
  };
}
