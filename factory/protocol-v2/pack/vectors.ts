// Writes factory/protocol-v2/vectors/pack.json: for each link, its frame and its pack (DESIGN.md
// section 21), so a second implementation can check both byte for byte. (The values whose proof slot
// holds a base, once vectors/value.json, are vectors of value8.ts.) Run after model.ts:
//   bun factory/protocol-v2/pack/vectors.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { encodeBase64Url } from '../../../packages/protocol/src/base64url';
import type { JsonValue } from '../../../packages/protocol/src/json';
import { encodeLinkFile, encodeLinkJson } from '../../../packages/protocol/src/v2/codec';
import { DICTIONARY_1_SHA256 } from '../../../packages/protocol/src/v2/dictionary';
import { packFrame } from '../../../packages/protocol/src/v2/frame';
import type { Link } from '../../../packages/protocol/src/v2/link';
import { brandingProblem, logOf, makeIssue, makeLink, makePress, signHead, verifyLink, type Branding } from '../v2';

const DIR = join(import.meta.dir, '../vectors');
const load = (name: string) => JSON.parse(readFileSync(join(DIR, name), 'utf8')) as { vectors: Array<{ expect: string; name?: string; why?: string; edition?: number; link: Link }> };
const links = load('link.json').vectors;
const chosen: Array<[string, Link]> = [
  ['edition 9 of 9 (link.json vectors[0])', links[0]!.link],
  ['a link that fails verification packs all the same: prohibited HTML (link.json, CONTENT_POLICY_VIOLATION)', links.find((v) => v.expect === 'CONTENT_POLICY_VIOLATION')!.link],
  ['a head signed by the second identity key after epoch 2 retired the founding key (head-key.json)', load('head-key.json').vectors.find((v) => v.name === 'second key under the chain that retired the founding key')!.link],
];
const vectors = [];
for (const [why, link] of chosen) {
  const frame = await packFrame(JSON.parse(new TextDecoder().decode(encodeLinkJson(link))) as JsonValue);
  vectors.push({ why, frameLength: frame.length, frame: encodeBase64Url(frame), pack: encodeBase64Url(await encodeLinkFile(link)), link });
}
// Section 28: one-entry links whose publication carries the widened branding, signed by the founding key.
const looks: Array<[string, Partial<Branding>]> = [
  ['a ground colour, broadsheet and display: the widest look', { palette: '#F8EEEB', layout: 'broadsheet', typeface: 'display' }],
  ['ground ember, chapbook and gazette', { palette: 'ember', layout: 'chapbook', typeface: 'gazette' }],
];
const branding = [];
for (const [why, change] of looks) {
  const press = await makePress({ version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#8A3B12', publisherMark: true, ...change });
  if (brandingProblem(press.publication.branding) !== null) throw new Error(`branding ${why} is outside section 28`);
  const log = await logOf([await makeIssue(press, 1, null, '<p>Notes from the river.</p>')], 1, 32);
  const link = await makeLink(press, log, await signHead(press, log, 1), 0);
  if (!(await verifyLink(link)).ok) throw new Error(`the link for ${why} does not verify`);
  const frame = await packFrame(JSON.parse(new TextDecoder().decode(encodeLinkJson(link))) as JsonValue);
  branding.push({ why, frameLength: frame.length, frame: encodeBase64Url(frame), pack: encodeBase64Url(await encodeLinkFile(link)), link });
}
writeFileSync(
  join(DIR, 'pack.json'),
  `${JSON.stringify({ fixtureClass: 'SOFTWARE KEY FIXTURE; PRIVATE SCALARS 1 AND 9 ARE PUBLIC; NOT A PASSKEY CEREMONY', description: 'Pack format 4 (DESIGN.md sections 21, 22.10 and 27.2). `frame` is the deterministic CBOR frame of `link`, `pack` the format byte and DEFLATE stream with dictionary 1, both unpadded Base64url. The encoder of section 21.6 is deterministic, so both are reproduced byte for byte; a decoder MUST accept any valid DEFLATE stream of the same frame.', dictionarySha256: DICTIONARY_1_SHA256, brandingDescription: 'Valid one-entry links of size 1 whose publication carries the widened branding of DESIGN.md section 28, in the same form as `vectors`. The frame and dictionary are unchanged: a ground colour or a new name travels as a string in the palette, typeface or layout member of shape 9.', branding, vectors }, null, 2)}\n`,
);
console.log(`pack.json: ${vectors.length} vectors, ${branding.length} branding links`);
