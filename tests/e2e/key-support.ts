// Shared steps for the journeys about the key the passkey's PRF gives (DESIGN 32.19 and 32.20): a browser with a virtual passkey
// device that answers the PRF extension in one of three ways, the synthetic PRF where credentials are copied, the prompt counter and
// the provider's sync. VIRTUAL AUTHENTICATOR EVIDENCE (headless Chromium, the synthetic large blob, the synthetic PRF): not a second
// device, not Safari, not a real passkey provider.
import { launch, type Tab } from './cdp';
import { syntheticLargeBlob, putSyntheticValues, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts, type Prompt } from './prompts';
import { syntheticPrf } from './synthetic-prf';
import * as S from './studio';

export type Browser = { name: string; tab: Tab; authenticatorId: string; all: Prompt[] };

/**
 * A browser with a virtual passkey device (`prf`: how it answers PRF, studio.ts `PrfMode`). With `synthetic` the SYNTHETIC PRF
 * (synthetic-prf.ts) replaces its results, so a credential copied to another browser gives the same key there; `variant` and
 * `atCreation` are its options. Without it the device's own PRF answers (a copied credential then gives none).
 */
export async function browser(name: string, port: number, { prf = 'prf', synthetic = true, variant, atCreation, width = 1280 }: { prf?: S.PrfMode; synthetic?: boolean; variant?: string; atCreation?: boolean; width?: number } = {}): Promise<Browser> {
  const tab = await launch(port);
  await tab.send('Emulation.setDeviceMetricsOverride', { width, height: width < 600 ? 844 : 900, deviceScaleFactor: 1, mobile: width < 600 });
  if (synthetic) await syntheticPrf(tab, { ...(variant !== undefined && { variant }), ...(atCreation !== undefined && { atCreation }) });
  await syntheticLargeBlob(tab);
  await countPrompts(tab);
  const { authenticatorId } = await S.withPasskey(tab, { prf });
  return { name, tab, authenticatorId, all: [] };
}

export const describe = (list: readonly Prompt[]) => list.map((p) => `${p.kind}${p.read ? '+read' : ''}${p.write ? '+write' : ''}${p.prf ? '+prf' : ''}/${p.allowed}`).join(', ') || 'none';

/** The prompts since the last call, kept on the browser, then cleared. */
export async function counted(b: Browser): Promise<Prompt[]> {
  const list = await prompts(b.tab);
  b.all.push(...list);
  await clearPrompts(b.tab);
  return list;
}

/** The provider's sync of the passkey: `from`'s credentials appear on `to`'s device. */
export async function syncPasskeys(from: Browser, to: Browser) {
  const { credentials } = await from.tab.send('WebAuthn.getCredentials', { authenticatorId: from.authenticatorId });
  for (const credential of credentials) await to.tab.send('WebAuthn.addCredential', { authenticatorId: to.authenticatorId, credential });
}

/** The provider's sync of the value: `from`'s synthetic values replace `to`'s. Needs a Studio page in `to`. */
export async function syncValue(from: Browser, to: Browser) {
  // The store lives in the Studio origin's localStorage: a tab left on the reader (after opening a link) holds none of it.
  for (const side of [from, to]) if (!(await side.tab.evaluate<boolean>(`location.hostname.startsWith('studio.')`))) await S.openGate(side.tab, '/');
  await putSyntheticValues(to.tab, await syntheticValues(from.tab));
}

/** What the passkey holds in `b`'s synthetic store, as one string: it changes exactly when a prompt writes. */
export const passkeyHolds = async (b: Browser) => JSON.stringify(await syntheticValues(b.tab));

/** The synthetic blob of the first passkey in `b`: its key in the store and its credential id. */
export async function blobOf(b: Browser): Promise<{ key: string; credentialId: string; base64: string } | null> {
  const values = await syntheticValues(b.tab);
  const key = Object.keys(values).find((k) => k.startsWith('__synthetic_blob:'));
  return key ? { key, credentialId: key.slice('__synthetic_blob:'.length), base64: values[key]! } : null;
}

/** Every entry home lists, by publication name. */
export const listing = (tab: Tab) =>
  tab.evaluate<Record<string, string[]>>(`Object.fromEntries([...document.querySelectorAll('[data-part="publication"]')].map((p) => [p.querySelector('.mp-pub-name').textContent.trim(), [...p.querySelectorAll('[data-part="edition"] .mp-list-title')].map((e) => e.textContent.replace(/^No\\. \\d+ · /, '').trim()).sort()]).sort(([a], [b]) => (a < b ? -1 : 1)))`);

export const homeReady = `${S.q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;

/** One tap on the gate's "Sign in" and whatever follows to reach a page: "Confirm" and "Confirm again" when the passkey's copy cannot be read. Returns the gate's words after, and the prompts. */
export async function signInAt(b: Browser): Promise<{ page: string; confirms: number }> {
  await S.pointerClick(b.tab, S.q('[data-part="gate"] [data-part="use-existing"]'));
  const confirm = S.q('[data-part="gate"] [data-part="confirm"]');
  const settled = `${homeReady} || ${S.q('[data-part="name-publication"]')} || ${S.q('.ProseMirror')} || ${S.q('[data-part="gate"] [role="alert"]')}`;
  let confirms = 0;
  for (const label of ['Confirm', 'Confirm again']) {
    await b.tab.until(`(${confirm}?.textContent.trim() === ${JSON.stringify(label)} && !${confirm}.disabled) || ${settled}`, `"${label}" or Studio`, 20_000);
    if (!(await b.tab.evaluate<boolean>(`${confirm}?.textContent.trim() === ${JSON.stringify(label)}`))) break;
    await S.pointerClick(b.tab, confirm);
    confirms++;
  }
  await b.tab.until(settled, `${b.name} signed in`, 20_000);
  return { page: await S.studioPage(b.tab), confirms };
}

/** Waits for home to settle after a read and returns its visible words. */
export async function homeText(tab: Tab): Promise<string> {
  await tab.until(homeReady, 'home', 20_000);
  return S.textOf(tab, '[data-part="home"]');
}

export const closeAll = (browsers: readonly Browser[]) => {
  for (const b of browsers) try { b.tab.close(); } catch {}
};
