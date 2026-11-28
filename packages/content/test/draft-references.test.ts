// The draft codec's reference check (codex-wave2 finding 1), with the Markdown read as the compiler reads it.
import { describe, expect, test } from 'bun:test';
import { join } from 'node:path';
import { decodeDraftShare, encodeDraftShare, ProtocolError, type DraftShare } from '@manifest/protocol';
import { draftReferences } from '../src';

const HASH = 'rMNbZpyXundC06v9vNEAdVJEIWLFrcFj38QyN2cv8u0';
const OTHER = 'A'.repeat(42) + 'E';

describe('draftReferences', () => {
  test.each([
    ['no images', 'Just text.', { assets: [], unresolved: 0 }],
    ['an asset image', `![Hills](asset:${HASH})`, { assets: [HASH], unresolved: 0 }],
    ['a reference image', `![Hills][h]\n\n[h]: asset:${HASH}`, { assets: [HASH], unresolved: 0 }],
    ['a reference defined later in the draft', `![a][x] ![b](asset:${OTHER})\n\n[x]: asset:${HASH}`, { assets: [HASH, OTHER], unresolved: 0 }],
    ['a web image', '![Hills](https://example.com/h.png)', { assets: [], unresolved: 1 }],
    ['an asset link with a malformed hash', '![Hills](asset:abc)', { assets: [], unresolved: 1 }],
    ['an image inside code', '`![Hills](https://example.com/h.png)`', { assets: [], unresolved: 0 }],
  ])('%s', (_name, markdown, expected) => {
    expect(draftReferences(markdown)).toEqual({ ok: true, ...expected });
  });

  test('Markdown over the source budget is reported, not parsed', () => {
    expect(draftReferences('x'.repeat(1_048_577))).toMatchObject({ ok: false });
  });
});

describe('the draft codec with the content reference check', async () => {
  const fixture: DraftShare = await Bun.file(join(import.meta.dir, '../../../spec/fixtures/draft-share.json')).json();
  const code = async (run: () => Promise<unknown>) => {
    try {
      return (await run() as { status: string }).status;
    } catch (error) {
      if (error instanceof ProtocolError) return error.code;
      throw error;
    }
  };

  test('the fixture draft decodes as checked', async () => {
    const file = await encodeDraftShare(fixture, { outputFormat: 'file', references: draftReferences });
    expect(await code(() => decodeDraftShare({ form: 'file', bytes: file.bytes }, { references: draftReferences }))).toBe('checked');
  });

  test('the reviewer reproduction, an image with no carried asset, is refused', async () => {
    const share = { ...fixture, markdown: `![Hills](asset:${HASH})`, assets: [] };
    expect(await code(() => encodeDraftShare(share, { outputFormat: 'file', references: draftReferences }))).toBe('INVALID_ASSET');
  });
});
