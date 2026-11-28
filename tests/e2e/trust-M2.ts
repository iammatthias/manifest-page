// Release-review finding M2 in Studio's screens (DESIGN 29.5): a key history on the passkey that
// diverged from this browser's is never taken and never written over without the person choosing.
//
//   A creates the passkey K0 and publishes. The journey signs key histories with K0's own private
//   key (read from the virtual authenticator) and a software key, as the core tests do, and plants
//   values that carry them in the synthetic large blob, as another device's write would arrive.
//   B holds K0 too (a synced passkey) and signs in with a value whose history adds Kx (epoch 1a).
//   1. The passkey now holds a history that adds Ky instead (epoch 1b). "Check passkey" shows both
//      key lists, by when each key was added, and "Keep these" and "Use the passkey's". "Keep these"
//      then the ordinary "Save" writes B's list over it.
//   2. The diverged value again. "Use the passkey's" opens Remove, which says what is deleted here
//      and offers Back up. After Remove and Sign in, B holds the passkey's history: its next publish
//      writes epoch 1b.
//   3. The passkey holds a later epoch that retires K0, the key B signs with and reads: one line says
//      "This passkey was removed. Use another of your passkeys.", with no choice and no "Save", and
//      nothing is written over it (DESIGN 32.19: a value sealed by K0's own key that leaves K0 out is `passkey-retired`).
//
// The values planted here are what ANOTHER HONEST DEVICE of the person writes: sealed under the passkey's PRF
// key (the synthetic PRF, in both browsers) by provider.ts `sealedByAnotherDevice`. The provider holds no key and
// could not write them.
//
// Evidence: Chromium's virtual authenticator, the synthetic large blob and software keys. Test-only,
// never a passkey ceremony on a real device.
//
//   BASE_PORT=8787 CDP_PORT_OFFSET=... CHROME_PATH=... bun tests/e2e/trust-M2.ts
import { beginAuthorityTransition, completeAuthorityTransition, encodeBase64Url, keyIdOf, type AuthorityCertificate, type PublicKey, type VerifierProfile, type WebAuthnProof } from '../../packages/protocol/src/index';
import type { Value } from '../../packages/protocol/src/v2/index';
import { authenticatorWith, softwareAuthenticator, type SoftwareAuthenticator } from '../../packages/core/test/software-authenticator';
import { launch, type Tab } from './cdp';
import { putSyntheticValues, SYNTHETIC_BLOB, syntheticLargeBlob, syntheticValues } from './large-blob';
import { readValue, sealedByAnotherDevice } from './provider';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';
import { passkeyValue, prove, setup } from './trust-support';

const PROFILE: VerifierProfile = { origin: S.STUDIO, rpId: new URL(S.STUDIO).hostname };
const AT = { origin: PROFILE.origin, rpId: PROFILE.rpId };
const homeReady = `${S.q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const CHOICE = '[data-part="passkey-choice"]';

/** The virtual passkey as a software key: its private key signs epochs as the person's device would. */
async function softwareOf(credential: { credentialId: string; privateKey: string }): Promise<{ key: SoftwareAuthenticator; keyId: string }> {
  const der = Uint8Array.from(Buffer.from(credential.privateKey, 'base64'));
  const privateKey = await crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign']);
  const jwk = await crypto.subtle.exportKey('jwk', privateKey);
  const publicKey: PublicKey = { alg: 'ES256', crv: 'P-256', x: jwk.x!, y: jwk.y! };
  const key = authenticatorWith(publicKey, Uint8Array.from(Buffer.from(credential.credentialId, 'base64')), async (message) => new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, message)));
  return { key, keyId: await keyIdOf(publicKey) };
}

/** The next epoch after `chain`, approved by `by`: adds `add` (which accepts) and retires `retire`. */
async function nextEpoch(value: Value, chain: readonly AuthorityCertificate[], by: { key: SoftwareAuthenticator; keyId: string }, add: SoftwareAuthenticator | null, retire: string[]): Promise<AuthorityCertificate[]> {
  const history = { publisher: value.publisher as never, chain: [...chain] };
  const added = add ? [{ keyId: await keyIdOf(add.publicKey), credentialId: encodeBase64Url(add.credentialId), publicKey: add.publicKey }] : [];
  const pending = await beginAuthorityTransition(history, { authorizer: by.keyId, add: added, retire, createdAt: new Date().toISOString(), profile: PROFILE, epochZeroApproval: 'optional' });
  const proofs: WebAuthnProof[] = [];
  for (const request of pending.requests) proofs.push(await (request.keyId === by.keyId ? by.key : add!).prove(request, AT));
  return (await completeAuthorityTransition(history, pending, proofs, PROFILE, { epochZeroApproval: 'optional' })).chain;
}

/**
 * The passkey's value `base64` with `chain` as its key history, written by ANOTHER HONEST DEVICE of this person: it holds the passkey, so
 * it seals the value under the passkey's PRF key (provider.ts `sealedByAnotherDevice`). The provider could not make this value. Before the
 * PRF key the journey encoded the value by hand and a provider's bytes passed as another device's.
 */
const withChain = async (tab: Tab, credentialId: string, base64: string, chain: readonly AuthorityCertificate[]) =>
  Buffer.from(await sealedByAnotherDevice(tab, credentialId, Uint8Array.from(Buffer.from(base64, 'base64')), (value: Value) => ({ ...value, authorityChain: [...chain] }))).toString('base64');

/** Puts `base64` as the passkey's value (as a sync would), then "Check passkey" reads it. */
async function plantAndRead(tab: Tab, key: string, base64: string) {
  await putSyntheticValues(tab, { [key]: base64 });
  await S.click(tab, S.CHECK);
  await tab.until(`${homeReady} && (${S.q(CHOICE)} || ${S.q('[data-part="home-note"]')}?.textContent.trim() === 'Nothing new.')`, 'home after Check passkey', 20_000);
}

const keysOn = async (tab: Tab, part: string) => tab.evaluate<string[]>(`[...document.querySelectorAll('[data-part="${part}"] [data-part="history-key"]')].map((e) => e.textContent.trim())`);
const lastKeys = async (tab: Tab) => {
  const bytes = await passkeyValue(tab);
  const stored = (await syntheticValues(tab));
  const key = Object.keys(stored).find((k) => k.startsWith(SYNTHETIC_BLOB));
  const value = bytes && key ? await readValue(tab, key.slice(SYNTHETIC_BLOB.length), stored[key]!) : null;
  return value?.authorityChain.at(-1)?.body.activeKeys.map((k) => k.keyId).sort() ?? [];
};

/** With SHOTS set, Publish's question after "Use the passkey's" is saved there at 390 px. */
const SHOTS = process.env['SHOTS'];

await prove('M2', async () => {
  const A = await launch(9500);
  const B = await launch(9501);
  const shotAt390 = SHOTS ? () => B.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 844, deviceScaleFactor: 1, mobile: true }) : null;
  try {
    const { authenticatorId } = await S.withPasskey(A);
    await syntheticPrf(A); // B holds A's credential, which carries no PRF secret: both use the SYNTHETIC PRF (test-only)
    await syntheticLargeBlob(A);
    await S.openStudio(A, '/', { publication: 'Zine' });
    await S.writeDraft(A, { title: 'A1', body: 'Held on the passkey.' });
    await S.publish(A);
    await S.closePublish(A);
    const values = await syntheticValues(A);
    const key = Object.keys(values).find((k) => k.startsWith(SYNTHETIC_BLOB))!;
    setup(!!key, 'A wrote a value');
    const held = await readValue(A, key.slice(SYNTHETIC_BLOB.length), values[key]!);
    const [credential] = (await A.send('WebAuthn.getCredentials', { authenticatorId })).credentials as { credentialId: string; privateKey: string }[];
    const k0 = await softwareOf(credential!);
    const kx = await softwareAuthenticator();
    const ky = await softwareAuthenticator();
    const kxId = await keyIdOf(kx.publicKey);
    const kyId = await keyIdOf(ky.publicKey);
    const chainA = await nextEpoch(held, held.authorityChain, k0, kx, []);
    const chainB = await nextEpoch(held, held.authorityChain, k0, ky, []);
    const credId = key.slice(SYNTHETIC_BLOB.length);
    const valueA = await withChain(A, credId, values[key]!, chainA);
    const valueB = await withChain(A, credId, values[key]!, chainB);

    // B signs in holding K0, with the passkey's value carrying epoch 1a.
    await syntheticPrf(B);
    await syntheticLargeBlob(B);
    await S.copyPasskeys(A, authenticatorId, B.send);
    await S.openGate(B, '/');
    await putSyntheticValues(B, { ...values, [key]: valueA });
    await S.openGate(B, '/');
    await S.click(B, '[data-part="use-existing"]');
    await B.until(homeReady, 'home after signing in', 30_000);
    setup((await lastKeys(B)).join() === [k0.keyId, kxId].sort().join(), 'B signed in under epoch 1a');

    // 1. Diverged: both lists, then "Keep these" and "Save" write B's list.
    await plantAndRead(B, key, valueB);
    const line1 = await S.textOf(B, CHOICE);
    const here = await keysOn(B, 'history-here');
    const there = await keysOn(B, 'history-passkey');
    const offered1 = await B.evaluate<string[]>(`[...document.querySelectorAll('[data-part="passkey-choices"] button')].map((b) => b.textContent.trim())`);
    const saveBefore = await B.evaluate<boolean>(`!!${S.q('[data-part="save"]')}`);
    setup((await lastKeys(B)).join() === [k0.keyId, kyId].sort().join(), 'nothing wrote over the diverged value before the choice');
    await S.click(B, '[data-part="keep-history"]');
    await B.until(`${S.q('[data-part="save"]')} && !${S.q('[data-part="save"]')}.disabled`, '"Save" after Keep these', 20_000);
    await S.click(B, '[data-part="save"]');
    await B.until(`${S.q('[data-part="home-note"]')}?.textContent.trim() === 'Saved'`, 'Save to finish', 20_000);
    const kept = (await lastKeys(B)).join() === [k0.keyId, kxId].sort().join();

    // 2. Diverged again: "Use the passkey's" removes Studio's data here, and signing in again takes the passkey's history.
    await plantAndRead(B, key, valueB);
    await S.click(B, '[data-part="use-passkey-history"]');
    await B.until(`${S.q('dialog[aria-labelledby="mp-remove-title"]')}?.open`, 'the Remove dialog');
    const removeLine = await S.textOf(B, '[data-part="remove-line"]');
    const backUpOffered = await B.evaluate<boolean>(`!!${S.q('[data-part="back-up-first"]')}`);
    await S.click(B, '[data-part="remove"]');
    await B.until(`${S.q('[data-part="gate"]')}?.dataset.gate === 'new'`, 'the gate after Remove', 20_000);
    await S.click(B, '[data-part="use-existing"]');
    await B.until(homeReady, 'home after signing in again', 30_000);
    const quietAfter = !(await B.evaluate<boolean>(`!!${S.q(CHOICE)}`));
    await S.newDraft(B);
    await S.writeDraft(B, { title: 'B2', body: 'Under the passkey’s keys.' });
    // What B holds now came from the passkey's value alone, written by A's first publish. The head arrives VOUCHED by the passkey B read
    // (DESIGN 32.4), so Publish goes straight to "Zine" and does not ask which publication (before 32.19 it asked, 29.3 item 10).
    await shotAt390?.();
    await S.publish(B, SHOTS ? { seen: (stage) => B.screenshot(`${SHOTS}/trust-M2-use-the-passkeys-${stage}-390.png`) } : {});
    await S.closePublish(B);
    const took = (await lastKeys(B)).join() === [k0.keyId, kyId].sort().join();

    // 3. A later epoch retires K0, the passkey B signs with and reads. The value is sealed by K0's own key, so a holder of K0 wrote a
    // list that leaves K0 out: Studio reads it as `passkey-retired` (DESIGN 32.19 part 1 step 6, part 7), says so in one line and offers
    // no choice. Before the PRF key such a list was "signed by a key of the list before it, which a retired key's holder also held", and
    // Studio offered "Keep this passkey" and "Use the passkey's"; no value now reaches a reader of K0 without K0's key, so that doubt is gone.
    const retired = await nextEpoch(held, chainB, k0, null, [k0.keyId]);
    const retiredValue = await withChain(A, credId, values[key]!, retired);
    await plantAndRead(B, key, retiredValue);
    const line3 = await S.textOf(B, CHOICE);
    const offered3 = await B.evaluate<string[]>(`[...document.querySelectorAll('[data-part="passkey-choices"] button')].map((b) => b.textContent.trim())`);
    const save3 = await B.evaluate<boolean>(`!!${S.q('[data-part="save"]')}`);
    // Nothing wrote over it: the passkey still holds the planted value, byte for byte.
    const refused = (await syntheticValues(B))[key] === retiredValue;

    const holds =
      here.length === 2 && there.length === 2 && !here.concat(there).some((t) => t.includes(kxId) || t.includes(kyId) || t.includes(k0.keyId)) &&
      offered1.join() === 'Keep these,Use the passkey’s' && !saveBefore && kept &&
      /deleted/.test(removeLine) && backUpOffered && quietAfter && took &&
      line3 === 'This passkey was removed. Use another of your passkeys.' && offered3.length === 0 && !save3 && refused;
    return {
      holds,
      saw: `diverged: "${line1}", here [${here.join(' | ')}], on the passkey [${there.join(' | ')}], offered [${offered1.join(', ')}], Save before the choice ${saveBefore}; Keep these then Save wrote B's list ${kept}; Use the passkey's: Remove says "${removeLine}", Back up ${backUpOffered}, after sign-in quiet ${quietAfter} and the next publish wrote epoch 1b ${took}; retired: "${line3}", offered [${offered3.join(', ')}], Save ${save3}`,
    };
  } finally {
    A.close();
    B.close();
  }
});
