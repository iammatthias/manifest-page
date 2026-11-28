// Tap to prompt at a full value (DESIGN 27.8, 27.9 item 2): under 50 ms with the CPU slowed six times
// (Emulation.setCPUThrottlingRate { rate: 6 }) when the value written is the whole 524,288-byte cap.
//
//   1. State. One publication: entry 1 through Studio's screens (the passkey is made there), then
//      TEXT text entries and IMAGES entries of one photo each through the page bridge (bridge.ts),
//      each a real ceremony on the virtual device. Together they pack to more than the cap, so the
//      newest-first fit has to cut.
//   2. Growth, the way a browser reaches the cap (MP2-193 rules 2 to 4, capacity.ts): each step is
//      one "Sign and publish" through the screens (Studio's own prompt, so Studio records the write),
//      then Refresh (one read). After a page load the tab holds no key, so the step's Publish is two
//      taps: "Check passkey" (the read), then "Sign and publish" (MP-PUB-007, DESIGN 32.18). The first offer is 131,072 bytes and only a value read back whole
//      raises the next. Nothing is seeded. A step whose read does not raise the offer fails the
//      journey with the capacity Studio recorded.
//   3. Before measuring: the value the synthetic blob holds is over 500,000 bytes and at most
//      524,288, it carries fewer whole entries than this browser holds, and no write so far asked
//      for more than 524,288 bytes.
//   4. Measured, CPU slowed: SAMPLES taps of "Sign and publish", each on a new entry; then home's
//      "Sign" (a rename) and an entry's "Delete" (its one prompt, DESIGN 29.6). Each must reach navigator.credentials.get()
//      within 50 ms of its tap (prompts.ts sinceTap: the page's clock from the trusted event's
//      timeStamp) and must ask to write more than 500,000 bytes. The slowdown is checked by timing
//      a fixed loop with and without it. Recorded, not gated: how long "Sign and publish" stays
//      disabled while the value is prepared, slowed and not.
//
// Writes tests/e2e/out/prompt-timing.json. Evidence class: headless Chromium on this machine,
// Chrome's virtual authenticator, and the SYNTHETIC large blob of large-blob.ts at a cap of 524,288
// bytes per credential, kept in localStorage. Not a phone, not Safari, not a real passkey provider.
//
//   BASE_PORT=8951 CDP_PORT_OFFSET=951 CHROME_PATH=... bun tests/e2e/prompt-timing.ts
import { mkdirSync } from 'node:fs';
import { loadavg } from 'node:os';
import { dirname, join } from 'node:path';
import { launch, type Tab } from './cdp';
import { acceptDialogs, call, commit, projectOf, publishEntry } from './bridge';
import { SYNTHETIC_BLOB, syntheticLargeBlob, syntheticValues } from './large-blob';
import { clearPrompts, countPrompts, prompts, type Prompt } from './prompts';
import * as S from './studio';
import { readValue } from './provider';
import { isExpiredStub, recordHash2 } from '../../packages/protocol/src/v2/index';
import { budgetOf, CAP, START, type Capacity } from '../../apps/web/src/studio/capacity';
import { CAPACITY_PREFIX } from '../../apps/web/src/studio/local-keys';

const { q, check, pointerClick, byText, textOf } = S;
const PUBLISH = 'dialog[aria-labelledby="mp-publish-title"]';
const SETTINGS = 'dialog[aria-labelledby="mp-settings-title"]';
const SIGN = `${q(`${PUBLISH} [data-part="sign"]`)}`;
const homeReady = `${q('[data-part="home"]')}?.getAttribute('aria-busy') === 'false'`;
const SAMPLES = Number(process.env['SAMPLES'] ?? 5);
const RATE = 6;
const BUDGET_MS = 50;
const FULL = 500_000;
const TEXT = Number(process.env['TEXT'] ?? 30);
const IMAGES = Number(process.env['IMAGES'] ?? 30);
const WORDS = 2000;
const NAME = 'Full';
const OUT = join(dirname(import.meta.path), 'out', 'prompt-timing.json');
const began = performance.now();

const throttle = (tab: Tab, rate: number) => tab.send('Emulation.setCPUThrottlingRate', { rate });
/** Milliseconds a fixed loop takes in the page. */
const loopMs = (tab: Tab) => tab.evaluate<number>(`(() => { const t = performance.now(); let x = 0; for (let i = 0; i < 3e7; i++) x = (x + i * 7) % 1000003; return performance.now() - t + (x < 0 ? 1 : 0); })()`);
/** Words that do not repeat, so the value does not shrink under compression. */
const words = (seed: number, count: number) => Array.from({ length: count }, (_, i) => ((seed * 2654435761 + i * 40503) >>> 0).toString(36)).join(' ');
const stats = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return { samples: xs, median: s[Math.floor(s.length / 2)]!, max: s.at(-1)! };
};

/** What Studio recorded of the passkey's capacity (capacity.ts), and the offer it makes from it. */
async function capacity(tab: Tab, credentialId: string): Promise<{ capacity: Capacity; offer: number }> {
  const c = JSON.parse((await tab.evaluate<string | null>(`localStorage.getItem(${JSON.stringify(CAPACITY_PREFIX + credentialId)})`)) ?? '{"proven":0,"refused":null,"last":null}') as Capacity;
  return { capacity: c, offer: budgetOf(c) };
}

/** The value the synthetic blob holds for the credential, and what it carries against what this browser holds. */
async function storedValue(tab: Tab, credentialId: string) {
  const text = (await syntheticValues(tab))[SYNTHETIC_BLOB + credentialId];
  if (!text) return null;
  const bytes = Uint8Array.from(Buffer.from(text, 'base64'));
  // The test gets the passkey's key as Studio does, then opens the value (DESIGN 32.19 part 4).
  const value = await readValue(tab, credentialId, text);
  const content = new Set(await Promise.all(value.content.map((c) => recordHash2(c as never))));
  const kinds: Record<string, number> = {};
  for (const c of value.content) kinds[(c as { kind: string }).kind] = (kinds[(c as { kind: string }).kind] ?? 0) + 1;
  const records = value.publications.flatMap(({ publication }) => publication.editions?.records ?? []).filter((r) => !isExpiredStub(r as never)) as Array<{ documentHash: string; assetHashes: string[] }>;
  const whole = records.filter((r) => content.has(r.documentHash) && r.assetHashes.every((h) => content.has(h))).length;
  return { bytes: bytes.length, base64Characters: text.length, carriedRecords: records.length, wholeEntries: whole, logSize: value.publications.map((p) => p.publication.size), content: kinds };
}

/** An entry with one photo through the bridge: asset.optimize, draft.create, asset.attach, edition.prepare, the get(), edition.publish. */
async function publishPhotoEntry(tab: Tab, projectId: string, publicationId: string, n: number) {
  const source = await tab.evaluate<string>(`(async () => {
    let seed = ${n * 7919};
    const random = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
    const canvas = new OffscreenCanvas(1200, 900);
    const x = canvas.getContext('2d');
    x.fillStyle = 'hsl(' + Math.round(random() * 360) + ' 50% 70%)'; x.fillRect(0, 0, 1200, 900);
    const pixels = x.getImageData(0, 0, 1200, 900);
    for (let i = 0; i < pixels.data.length; i += 4) { const g = (random() - 0.5) * 60; pixels.data[i] += g; pixels.data[i + 1] += g; pixels.data[i + 2] += g; }
    x.putImageData(pixels, 0, 0);
    const u = new Uint8Array(await (await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.9 })).arrayBuffer());
    let s = ''; for (let i = 0; i < u.length; i += 8192) s += String.fromCharCode(...u.subarray(i, i + 8192));
    return btoa(s).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  })()`);
  const optimized = await call(tab, 'asset.optimize', { bytes: source, declaredMediaType: 'image/jpeg', targetBytes: 16_384, preferredMediaType: 'image/jpeg' });
  const alt = `Photo ${n}`;
  const text = `# Photo ${n}\n\n${words(5000 + n, 40)}`;
  const revision = (await call(tab, 'publisher.read', { projectId })).projectRevision;
  const { draft } = await call(tab, 'draft.create', { projectId, publicationId, expectedRevision: revision, title: alt, markdown: text });
  const attached = await call(tab, 'asset.attach', { projectId, draftId: draft.id, expectedRevision: draft.revision, asset: optimized.asset, alt, markdown: `${text}\n\n![${alt}](asset:${optimized.hash})` });
  const prepared = await call(tab, 'edition.prepare', { projectId, draftId: draft.id, expectedRevision: attached.draft.revision, includeSource: false, outputFormat: 'url' });
  if (prepared.state === 'blocked') throw new Error(`FAIL blocked: ${JSON.stringify(prepared.diagnostics)}`);
  await commit(tab, 'edition.publish', { projectId, preparationId: prepared.preparationId, ceremonyId: prepared.ceremony.ceremonyId });
  const written = (await call(tab, 'identity.read', { projectId })).passkey === 'current';
  return { imageBytes: optimized.outputByteLength as number, written };
}

/** Starts the page's clock for "Sign and publish": from the trusted click on Publish to the button enabled. */
const armDisabledClock = (tab: Tab) =>
  tab.evaluate(`(() => {
    window.__press = null; window.__ready = null; window.__sawPreparing = false;
    addEventListener('click', (e) => { if (e.isTrusted && window.__press === null) window.__press = e.timeStamp; }, { capture: true, once: true });
    const sign = () => document.querySelector(${JSON.stringify(`${PUBLISH} [data-part="sign"]`)});
    const observer = new MutationObserver(() => {
      if (window.__press === null || window.__ready !== null) return;
      const b = sign();
      if (!b || !b.closest('dialog').open) return;
      if (b.disabled) { window.__sawPreparing = true; return; }
      // After a page load the tab holds no key and the button is "Check passkey" (MP-PUB-007): ready all the same.
      if (['Sign and publish', 'Check passkey'].includes(b.textContent.trim())) { window.__ready = performance.now(); observer.disconnect(); }
    });
    observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true, characterData: true });
  })()`);

type Tapped = { sinceTap: number; writeBytes: number | null; prompt: Prompt };

/**
 * Taps `button` (an expression) with the CPU slowed by `rate`, and returns its one prompt: a write, or with `readFirst` a read
 * when this tab holds no key (a tab loaded again, DESIGN 32.19 part 5, MP-PUB-007: Publish's button is then "Check passkey", whose
 * tap is the read alone, and the review and "Sign and publish" follow it).
 */
async function tap(tab: Tab, button: string, label: string, rate: number, readFirst = false): Promise<Tapped & { read: boolean }> {
  await clearPrompts(tab);
  await throttle(tab, rate);
  await Bun.sleep(300);
  try {
    await pointerClick(tab, button);
    await tab.until(`JSON.parse(sessionStorage.getItem('__prompts') || '[]').length > 0`, `the prompt after "${label}"`, 60_000);
  } finally {
    await throttle(tab, 1);
  }
  let list = await prompts(tab);
  // "Check passkey" is the read alone: no write may follow from the same tap, since no review was on the screen before it (MP-PUB-007).
  if (readFirst && list.length === 1 && list[0]!.read) {
    await tab.until(`JSON.parse(sessionStorage.getItem('__prompts') || '[]').length > 1`, 'no write chained from the read', 3000).catch(() => {});
    list = await prompts(tab);
  }
  const read = list.length === 1 && list[0]!.kind === 'get' && list[0]!.read && !list[0]!.write;
  if (list.length !== 1 || list[0]!.sinceTap === null || list[0]!.kind !== 'get' || !(list[0]!.write || (readFirst && read))) throw new Error(`FAIL "${label}": ${JSON.stringify(list)}`);
  return { sinceTap: list[0]!.sinceTap, writeBytes: list[0]!.writeBytes, prompt: list[0]!, read };
}

async function waitPublished(tab: Tab) {
  await tab.until(`${q(`${PUBLISH} [data-part="copy-status"]`)} || ${q(`${PUBLISH} [data-part="failure"]`)}`, 'publishing to finish', 120_000).catch(async (error: Error) => {
    await tab.screenshot(join(dirname(OUT), 'prompt-timing-stuck.png'));
    throw new Error(`${error.message}: the dialog says "${await textOf(tab, PUBLISH)}"; prompts ${JSON.stringify(await prompts(tab))}`);
  });
  const failure = await textOf(tab, `${PUBLISH} [data-part="failure"]`);
  if (failure) throw new Error(`FAIL publishing: ${failure}`);
}

/**
 * A new entry through the screens: New draft, Publish, and "Sign and publish" once it is enabled.
 * With `slowed`, the CPU is slowed from the Publish press to the prompt, so both the disabled time
 * and tap to prompt are measured slowed.
 */
async function screenEntry(tab: Tab, title: string, slowed: boolean) {
  await S.newDraft(tab);
  await S.writeDraft(tab, { title, body: words(9000 + title.length * 31 + title.charCodeAt(title.length - 1), 300) });
  await armDisabledClock(tab);
  if (slowed) await throttle(tab, RATE);
  let disabled: { ms: number; sawPreparing: boolean };
  try {
    await pointerClick(tab, q('.mp-page ~ * .mp-corner-primary, .mp-corner-end .mp-corner-primary'));
    await tab.until('window.__ready !== null', `"Sign and publish" for ${title}`, 180_000).catch(async (error: Error) => {
      await tab.screenshot(join(dirname(OUT), 'prompt-timing-stuck.png'));
      throw new Error(`${error.message}: the page says "${(await tab.evaluate<string>(`(document.querySelector('dialog[open]') ?? document.body).innerText.replace(/\\s+/g, ' ')`)).slice(0, 600)}"`);
    });
    disabled = await tab.evaluate<{ ms: number; sawPreparing: boolean }>(`({ ms: Math.round(window.__ready - window.__press), sawPreparing: window.__sawPreparing })`);
  } finally {
    if (slowed) await throttle(tab, 1);
  }
  let tapped = await tap(tab, SIGN, `Sign and publish (${title})`, slowed ? RATE : 1, true);
  if (tapped.read) {
    // This tab holds no key (it was loaded again): the first tap read the passkey, and the second signs and writes.
    const readTap = tapped.sinceTap;
    await tab.until(`${SIGN} && !${SIGN}.disabled && ${SIGN}.textContent.trim() === 'Sign and publish'`, `the button ready after the read for ${title}`, 60_000).catch(async (error: Error) => {
      throw new Error(`${error.message}: the dialog says "${(await textOf(tab, PUBLISH)).slice(0, 500)}"; button "${await textOf(tab, `${PUBLISH} [data-part="sign"]`)}"; prompts ${JSON.stringify(await prompts(tab))}`);
    });
    tapped = await tap(tab, SIGN, `Sign and publish, second tap (${title})`, slowed ? RATE : 1);
    check(readTap < BUDGET_MS, `${title}: the read's tap to prompt ${readTap} ms`);
  }
  await waitPublished(tab);
  await S.closePublish(tab);
  return { title, slowed, disabledMs: disabled.ms, sawPreparing: disabled.sawPreparing, sinceTap: tapped.sinceTap, writeBytes: tapped.writeBytes };
}

/** Refresh in the account menu: one read of the identity passkey, and home again. */
async function refresh(tab: Tab) {
  await tab.until(homeReady, 'home before Refresh', 30_000);
  await clearPrompts(tab);
  await tab.until(`!${q(S.CHECK)}.disabled`, '"Check passkey" ready', 30_000);
  await pointerClick(tab, q(S.CHECK));
  await tab.until(`JSON.parse(sessionStorage.getItem('__prompts') || '[]').length > 0`, 'the read after Refresh', 30_000);
  // Refresh stays disabled from its tap until the value is merged and home is read again.
  await tab.until(`!${q(S.CHECK)}.disabled && ${homeReady}`, 'home after Refresh', 60_000);
  const list = await prompts(tab);
  check(list.length === 1 && list[0]!.kind === 'get' && list[0]!.read && !list[0]!.write, `Refresh is one read (${JSON.stringify(list)})`);
}

const section = (name: string) => `[...document.querySelectorAll('[data-part="publication"]')].find((p) => p.querySelector('.mp-pub-name').textContent.trim() === ${JSON.stringify(name)})`;
const row = (title: string) => `[...document.querySelectorAll('[data-part="edition"]')].find((r) => r.querySelector('.mp-list-title').textContent.endsWith(${JSON.stringify(` · ${title}`)}))`;

const report: Record<string, unknown> = {
  measured: 'tap to prompt (ms from the trusted tap event to navigator.credentials.get) at a full value, CPU slowed by Emulation.setCPUThrottlingRate',
  evidence: 'headless Chromium, Chrome DevTools virtual authenticator, SYNTHETIC large blob (tests/e2e/large-blob.ts) at a cap of 524,288 bytes per credential in localStorage; not a phone, not Safari, not a real passkey provider',
  budgetMs: BUDGET_MS,
  rate: RATE,
  cap: CAP,
  build: process.env['BUILD'] ?? null,
  at: new Date().toISOString(),
  loadAverage: { start: loadavg().map((l) => Math.round(l * 100) / 100) },
};
const writes: Array<{ at: string; writeBytes: number | null }> = [];
let tab: Tab | null = null;
let stop = () => {};
try {
  tab = await launch(9460);
  const T = tab;
  await T.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await syntheticLargeBlob(T, CAP);
  await countPrompts(T);
  await S.withPasskey(T);

  const free = await loopMs(T);
  await throttle(T, RATE);
  const slowedLoop = await loopMs(T);
  await throttle(T, 1);
  report['throttleCheck'] = { loopMsAtRate1: Math.round(free), loopMsAtRate6: Math.round(slowedLoop), ratio: Math.round((slowedLoop / free) * 10) / 10 };
  check(slowedLoop / free > 3, `the CPU slowdown takes: a fixed loop ${Math.round(free)} ms, slowed ${Math.round(slowedLoop)} ms`);

  // ---- 1. State ----
  await S.openStudio(T, '/', { publication: NAME });
  await S.writeDraft(T, { title: 'Issue 1', body: words(1, 300) });
  await S.publish(T);
  await S.closePublish(T);
  writes.push(...(await prompts(T)).filter((p) => p.write).map((p) => ({ at: 'entry 1', writeBytes: p.writeBytes })));
  stop = await acceptDialogs(9460);
  const projectId = await projectOf(T);
  const publicationId = (await call(T, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0].publicationId as string;
  const credentialId = (await T.evaluate<string[]>(`Object.keys(localStorage).filter((k) => k.startsWith(${JSON.stringify(CAPACITY_PREFIX)}))`)).map((k) => k.slice(CAPACITY_PREFIX.length));
  check(credentialId.length === 1, `Studio records the capacity of one passkey (${credentialId.join(', ')})`);
  const credential = credentialId[0]!;
  await clearPrompts(T);
  let imageBytes = 0;
  for (let n = 2; n <= TEXT; n++) {
    const entry = await publishEntry(T, projectId, publicationId, `Entry ${n}`, `# Entry ${n}\n\n${words(n, WORDS)}`);
    if (entry.written !== true) throw new Error(`FAIL entry ${n}: written ${entry.written}`);
  }
  for (let n = 1; n <= IMAGES; n++) {
    const entry = await publishPhotoEntry(T, projectId, publicationId, n);
    if (entry.written !== true) throw new Error(`FAIL photo ${n}: written ${entry.written}`);
    imageBytes += entry.imageBytes;
  }
  writes.push(...(await prompts(T)).filter((p) => p.write).map((p) => ({ at: 'bridge', writeBytes: p.writeBytes })));
  const built = { textEntries: TEXT, wordsPerText: WORDS, photoEntries: IMAGES, photoBytes: imageBytes, through: 'entry 1 through the screens, the rest through the page bridge', value: await storedValue(T, credential), capacity: await capacity(T, credential) };
  report['state'] = built;
  console.log(`     built ${TEXT + IMAGES} entries in ${Math.round((performance.now() - began) / 1000)} s: ${JSON.stringify(built)}`);

  // ---- 2. Growth: one write through Studio's own prompt, then one read, until the offer is the cap ----
  await S.openStudio(T, '/');
  if ((await S.studioPage(T)) === 'writing') await S.goHome(T);
  const growth: Array<Record<string, unknown>> = [];
  for (let step = 1; ; step++) {
    const before = await capacity(T, credential);
    if (step === 1) check(before.offer === START, `the first offer through the screens is ${START} bytes (${before.offer}; proven ${before.capacity.proven})`);
    const entry = await screenEntry(T, `Step ${step}`, false);
    writes.push({ at: `step ${step}`, writeBytes: entry.writeBytes });
    const stored = await storedValue(T, credential);
    // A tab loaded again holds no key, so the tap that publishes first reads the passkey (DESIGN 32.19 part 5), and that read moves `proven`
    // (capacity rule 2): the offer the write was packed for is the one in force after the tap, because a write moves nothing but `last`.
    const atWrite = await capacity(T, credential);
    check(entry.writeBytes !== null && entry.writeBytes <= atWrite.offer && stored?.bytes === entry.writeBytes, `step ${step}: offered ${before.offer} before the tap and ${atWrite.offer} at the write, wrote ${entry.writeBytes} bytes, the passkey holds ${stored?.bytes}`);
    await refresh(T);
    const after = await capacity(T, credential);
    growth.push({ step, offer: before.offer, provenBefore: before.capacity.proven, written: entry.writeBytes, held: stored?.bytes, provenAfterRead: after.capacity.proven, nextOffer: after.offer, disabledMs: entry.disabledMs, sinceTapUnslowed: entry.sinceTap });
    console.log(`     growth ${JSON.stringify(growth.at(-1))}`);
    check(after.offer <= Math.min(CAP, Math.max(START, 2 * after.capacity.proven)), `step ${step}: the next offer ${after.offer} is at most the larger of ${START} and twice the ${after.capacity.proven} bytes read back, under the cap (rule 3)`);
    if (before.offer === CAP) break;
    if (after.offer <= before.offer) {
      report['growth'] = growth;
      throw new Error(`FAIL growth stalled at step ${step}: offered ${before.offer}, wrote ${entry.writeBytes}, read back ${after.capacity.proven}, next offer ${after.offer} (capacity ${JSON.stringify(after.capacity)})`);
    }
    if (step >= 6) throw new Error(`FAIL no offer of ${CAP} after ${step} steps: ${JSON.stringify(growth)}`);
  }
  report['growth'] = growth;

  // ---- 3. The value at the cap, before measuring ----
  const atCap = await storedValue(T, credential);
  const held = (await call(T, 'publication.list', { projectId, cursor: null, limit: 10 })).items[0].log.size as number;
  report['valueAtCap'] = { ...atCap, entriesHeld: held };
  check(atCap !== null && atCap.bytes > FULL && atCap.bytes <= CAP, `the passkey holds a full value: ${atCap?.bytes} bytes (over ${FULL}, at most ${CAP})`);
  check(atCap!.wholeEntries < held, `the value overflowed: ${atCap!.wholeEntries} whole entries carried of ${held} held (${atCap!.carriedRecords} records)`);
  check(writes.every((w) => w.writeBytes !== null && w.writeBytes <= CAP), `no write so far asked for more than ${CAP} bytes (largest ${Math.max(...writes.map((w) => w.writeBytes ?? 0))}, ${writes.length} writes)`);

  // ---- 4. Measured, CPU slowed ----
  const samples = [];
  for (let i = 1; i <= SAMPLES; i++) {
    const entry = await screenEntry(T, `Measured ${i}`, true);
    writes.push({ at: `measured ${i}`, writeBytes: entry.writeBytes });
    samples.push(entry);
    console.log(`     ${JSON.stringify(entry)}`);
  }
  const unslowed = await screenEntry(T, 'Unslowed', false);
  writes.push({ at: 'unslowed', writeBytes: unslowed.writeBytes });

  // The settings dialog's "Sign" after a rename (its "Save" first reads the passkey, DESIGN 27.16), then an entry's "Delete": each one get() that writes the whole value.
  await T.until(`${homeReady} && ${section(NAME)}`, 'home', 30_000);
  await pointerClick(T, `${section(NAME)}.querySelector('[data-part="settings"]')`);
  await T.until(`${q(SETTINGS)}.open && ${q(`${SETTINGS} [data-part="name"]`)}`, 'settings');
  await T.evaluate(`(() => { const f = ${q(`${SETTINGS} [data-part="name"]`)}; f.focus(); f.select(); })()`);
  await T.type(`${NAME} renamed`);
  const saveStep = q(`${SETTINGS} [data-part="settings-save"]`);
  await T.until(`!${saveStep}.disabled`, 'the settings read prepared', 60_000);
  await pointerClick(T, saveStep);
  const signButton = q(`${SETTINGS} [data-part="settings-sign"]`);
  await T.until(`${signButton} && !${signButton}.disabled`, '"Sign" after the read', 180_000);
  const sign = await tap(T, signButton, 'Sign', RATE);
  writes.push({ at: 'sign', writeBytes: sign.writeBytes });
  await T.until(`!${q(SETTINGS)}.open && ${section(`${NAME} renamed`)} && ${homeReady}`, 'signed', 60_000);
  await T.evaluate(`${row('Step 1')}.scrollIntoView({ block: 'center' })`);
  await S.editionAction(T, 'Delete', row('Step 1'));
  const deleteButton = S.deleteConfirm(row('Step 1'));
  await T.until(`${row('Step 1')}.querySelector('dialog').open && !${deleteButton}.disabled`, 'the delete prompt prepared', 180_000);
  const removed = await tap(T, deleteButton, 'Delete', RATE);
  writes.push({ at: 'delete', writeBytes: removed.writeBytes });
  await T.until(`!${row('Step 1')} && ${homeReady}`, 'deleted', 60_000);

  const signTaps = samples.map((s) => s.sinceTap);
  report['signAndPublish'] = {
    slowed: { sinceTap: stats(signTaps), writeBytes: samples.map((s) => s.writeBytes), disabledMs: stats(samples.map((s) => s.disabledMs)), sawPreparing: samples.map((s) => s.sawPreparing) },
    unslowed: { growthAtCapDisabledMs: growth.at(-1)!['disabledMs'], sample: unslowed },
  };
  report['sign'] = { slowed: true, sinceTap: sign.sinceTap, writeBytes: sign.writeBytes };
  report['delete'] = { slowed: true, sinceTap: removed.sinceTap, writeBytes: removed.writeBytes };
  report['valueAfter'] = await storedValue(T, credential);
  const storage = await T.evaluate<{ keys: number; characters: number; synthetic: number }>(`(() => { let c = 0, s = 0; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); const n = k.length + localStorage.getItem(k).length; c += n; if (k.startsWith(${JSON.stringify(SYNTHETIC_BLOB)})) s += n; } return { keys: localStorage.length, characters: c, synthetic: s }; })()`);
  const quota = T.problems.filter((p) => /quota/i.test(p));
  report['localStorage'] = { ...storage, quotaErrors: quota };
  report['writes'] = { count: writes.length, largest: Math.max(...writes.map((w) => w.writeBytes ?? 0)), all: writes };

  console.log(`     "Sign and publish" slowed: ${JSON.stringify(stats(signTaps))} ms, writes ${JSON.stringify(samples.map((s) => s.writeBytes))}; Sign ${sign.sinceTap} ms (${sign.writeBytes} B); Delete ${removed.sinceTap} ms (${removed.writeBytes} B)`);
  for (const [label, t] of [...samples.map((s) => [s.title, s] as const), ['Sign', sign] as const, ['Delete', removed] as const]) {
    check(t.sinceTap < BUDGET_MS, `${label}: tap to prompt ${t.sinceTap} ms, slowed ${RATE} times (under ${BUDGET_MS})`);
    check(t.writeBytes !== null && t.writeBytes > FULL && t.writeBytes <= CAP, `${label}: the prompt writes the full value (${t.writeBytes} bytes)`);
  }
  check(writes.every((w) => w.writeBytes !== null && w.writeBytes <= CAP), `no write asked for more than ${CAP} bytes (${writes.length} writes, largest ${Math.max(...writes.map((w) => w.writeBytes ?? 0))})`);
  check(quota.length === 0, `no localStorage quota error (${storage.characters} characters, ${storage.synthetic} of them the synthetic blob)`);
  check(T.problems.length === 0, `no console errors, exceptions or CSP violations${T.problems.length ? `: ${T.problems.join(' | ')}` : ''}`);
  console.log('prompt timing journey passed');
} finally {
  stop();
  report['loadAverage'] = { ...(report['loadAverage'] as object), end: loadavg().map((l) => Math.round(l * 100) / 100) };
  report['seconds'] = Math.round((performance.now() - began) / 1000);
  mkdirSync(dirname(OUT), { recursive: true });
  await Bun.write(OUT, JSON.stringify(report, null, 2) + '\n');
  console.log(`wrote ${OUT}`);
  tab?.close();
}
