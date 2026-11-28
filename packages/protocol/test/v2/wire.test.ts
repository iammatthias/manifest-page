// factory/protocol-v2/vectors/transport.json and client-data.json: every expected code reproduced
// by inspectLink. SOFTWARE-KEY FIXTURES throughout (see press.ts).
import { describe, expect, test } from 'bun:test';
import { decodeBase64Url } from '../../src/base64url';
import { inspectLink } from '../../src/v2/link';
import type { Link } from '../../src/v2/link';
import { NOW, PROFILE, standInPolicy, verdict } from './press';
import { loadVectors, tracker } from './vectors';

type TransportVector = { rule: string; expect: string; why: string; url?: string; file?: string };
type ClientDataVector = { rule: string; expect: string; why: string; clientData: string; link: Link };

const transport = loadVectors<{ vectors: TransportVector[] }>('transport.json').vectors;
const clientData = loadVectors<{ vectors: ClientDataVector[] }>('client-data.json').vectors;

const outcome = (status: string) => (status === 'verified' ? 'valid' : status);

describe('transport.json (MP2-045, MP2-070 steps 1 to 3)', () => {
  const seen = tracker('transport.json', transport);
  for (const [i, vector] of transport.entries()) {
    const form = vector.url !== undefined ? 'url' : 'file';
    test(`${vector.expect}: ${vector.why} (${form})`, async () => {
      const result = await inspectLink(
        vector.url !== undefined ? { form: 'url', url: vector.url } : { form: 'file', bytes: decodeBase64Url(vector.file!) },
        { profile: PROFILE, now: NOW, contentPolicy: standInPolicy },
      );
      expect(result.status === 'rejected' ? result.error.code : outcome(result.status)).toBe(vector.expect);
      seen.mark(i);
    });
  }
  seen.expectAll();
});

describe('client-data.json (section 13, MP-PRO-041)', () => {
  const seen = tracker('client-data.json', clientData);
  for (const [i, vector] of clientData.entries()) {
    test(`${vector.expect}: ${vector.why}`, async () => {
      expect(outcome(await verdict(vector.link))).toBe(vector.expect);
      seen.mark(i);
    });
  }
  seen.expectAll();
});
