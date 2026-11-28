// Nothing of Studio shows before a passkey succeeds in this session (rule 10, owner 2026-11-22:
// "seeing 'preparing your draft' sometimes when it should be hidden"). In headless Chromium on a
// fresh profile, with the network and the CPU slowed, `/` and `/write?draft=x` are loaded on the
// first-visit gate and again locked (after Lock). From the first byte of each document, every DOM
// change records the page's visible text outside the gate; each record must be empty. The shared header and footer words (manifest.page, Studio, Docs, About, Privacy, Contact) are the page's frame and are not counted. With scripts
// off the page shows only the noscript line.
//
// A fresh profile has no service worker yet; a browser whose worker already stored an older Studio
// page shows that page until the worker updates.
//
//   BASE_PORT=8901 CDP_PORT_OFFSET=911 CHROME_PATH=... bun tests/e2e/gate-quiet.ts
import { launch } from './cdp';
import { STUDIO, check, enter, lockStudio, openGate, withPasskey } from './studio';

const tab = await launch(9340);
const SAMPLER = `(() => {
  window.__leaks = [];
  window.__samples = 0;
  const sample = () => {
    const root = document.documentElement;
    if (!root) return;
    window.__samples++;
    const gate = document.querySelector('[data-part="gate"]');
    let text = root.innerText ?? '';
    if (gate) text = text.replace(gate.innerText, '');
    // The shared header and footer are the page's frame, not Studio: the lockup, Docs and the site links name
    // nothing of the writer's work. Anything else (a draft, a button, a note) still counts.
    if (document.querySelector('.mp-shell-header')) text = text.replace(/manifest\.page|studio|docs|about|privacy|contact/gi, '');
    text = text.trim();
    if (text && !window.__leaks.includes(text)) window.__leaks.push(text);
  };
  new MutationObserver(sample).observe(document, { childList: true, subtree: true, characterData: true, attributes: true });
  const tick = () => { sample(); if (!document.querySelector('[data-part="gate"]')) setTimeout(tick, 2); };
  tick();
})();`;

/** Loads `path` slowly and returns what showed outside the gate before and while it was drawn. */
async function load(path: string): Promise<{ leaks: string[]; samples: number }> {
  await tab.send('Network.emulateNetworkConditions', { offline: false, latency: 400, downloadThroughput: 200_000, uploadThroughput: 200_000 });
  await tab.send('Emulation.setCPUThrottlingRate', { rate: 6 });
  await tab.send('Page.navigate', { url: STUDIO + path });
  await tab.until(`document.querySelector('[data-part="gate"]')`, `the gate on ${path}`, 60_000);
  await Bun.sleep(300);
  await tab.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  await tab.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  return tab.evaluate(`({ leaks: window.__leaks, samples: window.__samples })`);
}

try {
  await tab.send('Network.enable');
  await tab.send('Network.setCacheDisabled', { cacheDisabled: true });
  await tab.send('Page.addScriptToEvaluateOnNewDocument', { source: SAMPLER });
  await withPasskey(tab);

  for (const path of ['/', '/write?draft=x']) {
    const seen = await load(path);
    check(seen.leaks.length === 0 && seen.samples > 3, `first visit ${path}: nothing outside the gate in ${seen.samples} samples ${JSON.stringify(seen.leaks)}`);
  }

  check((await openGate(tab, '/')) === 'gate', 'the first-visit gate');
  await enter(tab);
  await lockStudio(tab);
  for (const path of ['/', '/write?draft=x']) {
    const seen = await load(path);
    check(seen.leaks.length === 0 && seen.samples > 3, `locked ${path}: nothing outside the gate in ${seen.samples} samples ${JSON.stringify(seen.leaks)}`);
  }

  await tab.send('Emulation.setScriptExecutionDisabled', { value: true });
  await tab.send('Page.navigate', { url: `${STUDIO}/write?draft=x` });
  await tab.until(`document.readyState === 'complete'`, 'the page with scripts off');
  // The shared header and footer are in the markup; apart from their words the page shows only the noscript line.
  const text = await tab.evaluate<string>(`document.body.innerText.replace(/manifest\\.page|studio(?! needs)|docs|about|privacy|contact/gi, '').replace(/\\s+/g, ' ').trim()`);
  check(text === 'Studio needs JavaScript.', `with scripts off only the noscript line shows: ${JSON.stringify(text)}`);
  await tab.send('Emulation.setScriptExecutionDisabled', { value: false });

  if (tab.problems.length > 0) throw new Error(`FAIL console errors:\n${tab.problems.join('\n')}`);
  console.log('PASS gate-quiet: no Studio text shows before the gate, first visit or locked, slowed or with scripts off');
} finally {
  tab.close();
}
