// Two readings in headless Chromium (DESIGN.md section 21):
//   1. Real clientDataJSON serialisations: a WebAuthn get() against Chromium's CDP virtual
//      authenticator, 60 times, and which of the frame's clientDataJSON forms each one takes.
//      VIRTUAL AUTHENTICATOR: Chromium's own serialiser, not a device ceremony.
//   2. Unpack and verify time for real packs, against today's gzip JSON, in the browser and in Bun.
// Run: CHROME_PATH=... CDP_PORT_OFFSET=796 bun factory/protocol-v2/pack/browser.ts
import { join } from 'node:path';
import { encodeBase64Url } from '../../../packages/protocol/src/base64url';
import { gzip } from '../../../packages/protocol/src/codec';
import { encodeLinkFile, encodeLinkJson } from '../../../packages/protocol/src/v2/codec';
import type { Link } from '../../../packages/protocol/src/v2/link';
import { launch } from '../../../tests/e2e/cdp';
import { compile, pieces, proseBlocks, publication, specMarkdown, titles } from './corpus';
import { run, type Case } from './bench';

// ---- The links timed ----
const spec = specMarkdown();
const blocks = spec.flatMap(proseBlocks);
const names = titles(spec);
const texts = pieces(blocks, 250, 2_000).map((t, i) => `${t}\n\n${i + 1}`);
const cases: Case[] = [];
for (const n of [10, 200, 2_000]) {
  const { state, published } = await publication((s) => compile(texts[s - 1]!), names, n);
  const links: Array<[string, Link]> = [['edition link', await state.link(n)]];
  // At 2,000 the whole index does not fit; carry the newest 13 pages, which fit (fit.md).
  const pages = n === 2_000 ? 13 : Math.ceil(n / 32);
  links.push([`edition link, index of ${Math.min(n, pages * 32)}`, await state.link(n, { pages })]);
  if (n === 200) links.push(['edition link, index + 3', await state.link(n, { pages, content: published.slice(n - 4, n - 1) })]);
  for (const [label, link] of links) cases.push({ label: `${n.toLocaleString('en-US')} editions, ${label}`, pack: encodeBase64Url(await encodeLinkFile(link)), gzip: encodeBase64Url(await gzip(encodeLinkJson(link))) });
}

// ---- A page on localhost, a secure context for WebAuthn ----
const bundle = await Bun.build({ entrypoints: [join(import.meta.dir, 'bench.ts')], target: 'browser', format: 'esm', minify: true });
if (!bundle.success) throw new AggregateError(bundle.logs);
const script = (await bundle.outputs[0]!.text()).replace(/export\s*\{[^}]*\};?\s*$/, '');
const page = `<!doctype html><meta charset="utf-8"><title>bench</title><script type="module">${script}</script>`;
const server = Bun.serve({ port: 0, hostname: 'localhost', fetch: () => new Response(page, { headers: { 'content-type': 'text/html' } }) });
const tab = await launch(9300);
try {
  await tab.send('Page.navigate', { url: `http://localhost:${server.port}/` });
  await tab.until('typeof window.run === "function"', 'the bench page');

  await tab.send('WebAuthn.enable', { enableUI: false });
  await tab.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', ctap2Version: 'ctap2_1', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, hasLargeBlob: true } });
  const shapes = await tab.evaluate<Record<string, number>>(`(async () => {
    const id = crypto.getRandomValues(new Uint8Array(16));
    const created = await navigator.credentials.create({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rp: { id: 'localhost', name: 'bench' }, user: { id, name: 'bench', displayName: 'bench' }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }], authenticatorSelection: { residentKey: 'required', userVerification: 'required' } } });
    const counts = {};
    for (let i = 0; i < 60; i++) {
      const got = await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), rpId: 'localhost', allowCredentials: [{ type: 'public-key', id: created.rawId }], userVerification: 'required' } });
      const text = new TextDecoder().decode(got.response.clientDataJSON);
      const shape = text.replace(/"challenge":"[A-Za-z0-9_-]+"/, '"challenge":"…"');
      const ad = new Uint8Array(got.response.authenticatorData);
      const key = shape + ' | authenticatorData ' + ad.length + ' B, flags 0x' + ad[32].toString(16);
      counts[key] = (counts[key] ?? 0) + 1;
    }
    return counts;
  })()`);
  console.log('## clientDataJSON from Chromium (virtual authenticator, 60 assertions)\n');
  const version = (await tab.send('Browser.getVersion')).product as string;
  console.log(`${version}\n`);
  for (const [shape, count] of Object.entries(shapes)) console.log(`- ${count} of 60: \`${shape}\``);

  const browser = await tab.evaluate<string>(`window.run(${JSON.stringify(cases)}).then((rows) => rows.join('\\n'))`);
  const bun = (await run(cases)).join('\n');
  console.log(`\n## Unpack and verify time, median of 9 interleaved runs (range), ms\n\n### Chromium (${version})\n\n${browser}\n\n### Bun ${Bun.version}\n\n${bun}`);
} finally {
  tab.close();
  server.stop(true);
}
process.exit(0);
