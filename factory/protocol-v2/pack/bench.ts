// The timed work of browser.ts, bundled for the page and also run in Bun. For each case: today's
// decode (gzip member, then the canonical-JSON parse), the pack's decode (unpack, then the same
// parse), and the whole inspectLink over the pack (signatures, path, sidecar; no content policy).
// Runs are interleaved, 2 warm-up rounds then 9 timed; every run's result is checked.
import { decodeBase64Url } from '../../../packages/protocol/src/base64url';
import { gunzipBounded, parseCanonicalJson } from '../../../packages/protocol/src/codec';
import { parseCanonicalLinkJson } from '../../../packages/protocol/src/v2/codec';
import { inspectLink } from '../../../packages/protocol/src/v2/link';
import { unpackJson } from '../../../packages/protocol/src/v2/pack';

export type Case = { label: string; pack: string; gzip: string };

const PROFILE = { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' };

export async function run(cases: Case[]): Promise<string[]> {
  const rows = ['| link | pack B | gzip B | decode today | unpack | whole inspectLink, pack |', '| --- | --- | --- | --- | --- | --- |'];
  for (const c of cases) {
    const pack = decodeBase64Url(c.pack);
    const gz = decodeBase64Url(c.gzip);
    const sides = {
      today: async () => parseCanonicalJson(await gunzipBounded(gz, 8 << 20)),
      unpack: async () => parseCanonicalLinkJson(await unpackJson(pack, { maxDecoded: 8 << 20 })),
      inspect: async () => {
        const result = await inspectLink({ form: 'file', bytes: pack }, { profile: PROFILE });
        if (result.status !== 'verified-unchecked-content') throw new Error(`${c.label}: ${result.status}`);
      },
    } as const;
    const times: Record<keyof typeof sides, number[]> = { today: [], unpack: [], inspect: [] };
    for (let round = 0; round < 11; round++) {
      for (const name of Object.keys(sides) as Array<keyof typeof sides>) {
        const start = performance.now();
        await sides[name]();
        if (round >= 2) times[name].push(performance.now() - start);
      }
    }
    const show = (xs: number[]) => {
      const s = [...xs].sort((a, b) => a - b);
      return `${s[4]!.toFixed(1)} (${s[0]!.toFixed(1)}-${s.at(-1)!.toFixed(1)})`;
    };
    rows.push(`| ${c.label} | ${pack.length.toLocaleString('en-US')} | ${gz.length.toLocaleString('en-US')} | ${show(times.today)} | ${show(times.unpack)} | ${show(times.inspect)} |`);
  }
  return rows;
}

// The page calls it as window.run.
(globalThis as { run?: typeof run }).run = run;
