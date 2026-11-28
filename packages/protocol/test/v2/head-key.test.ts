// factory/protocol-v2/vectors/head-key.json: links (DESIGN 27.2, MP2-190) whose head is signed by an
// identity key active in the last epoch of the key history. Each vector's verdict comes from v2.ts
// checkLink, a second implementation written from the design text. This file checks that inspectLink
// reaches it from the JSON and from the URL, and that the model still does.
// SOFTWARE-KEY FIXTURES throughout.
import { describe, expect, test } from 'bun:test';
import { encodeLinkJson } from '../../src/v2/codec';
import { inspectLink, type Link } from '../../src/v2/link';
import { NOW, PROFILE, standInPolicy } from './press';
import { modelV2 } from './model';
import { loadVectors, tracker } from './vectors';

type Vector = { name: string; rule: string; why: string; expect: string; link: unknown; url: string };
const { vectors } = loadVectors<{ vectors: Vector[] }>('head-key.json');
const track = tracker('head-key.json', vectors);

const options = { profile: PROFILE, contentPolicy: standInPolicy, now: NOW };
async function verdict(transport: Parameters<typeof inspectLink>[0]): Promise<string> {
  const result = await inspectLink(transport, options);
  return result.status === 'rejected' || result.status === 'content-rejected' ? result.error.code : result.status;
}

const model = await modelV2();

describe('head-key.json', () => {
  vectors.forEach((vector, index) => {
    track.mark(index);
    test(`${vector.name}: ${vector.expect}`, async () => {
      expect(await verdict({ form: 'json', bytes: encodeLinkJson(vector.link as Link) })).toBe(vector.expect);
      expect(await verdict({ form: 'url', url: vector.url })).toBe(vector.expect);
      const checked = await model.checkLink(vector.link);
      expect(checked.ok ? 'verified' : checked.code).toBe(vector.expect);
    });
  });

  test('every URL is a pack of format 4', () => {
    for (const vector of vectors) expect(Buffer.from(vector.url.split('&p=')[1]!, 'base64url')[0]).toBe(4);
  });
});

track.expectAll();
