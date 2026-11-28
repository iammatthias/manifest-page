// DESIGN.md section 25: an AssetRecord of version 2 carries its treatment and, for an image on another
// site, the signed address and hash. These tests parse records as a reader receives them and send
// them through the pack, where they must come back byte for byte.
import { describe, expect, test } from 'bun:test';
import { canonicalize } from '../../src/json';
import { parseContentRecord } from '../../src/schema';
import { isExternalImageUrl, treatmentOf, type AssetRecord2 } from '../../src/treatment';
import { packFrame } from '../../src/v2/frame';
import { packJson, unpackJson } from '../../src/v2/pack';
import { parsePublicationRecord2 } from '../../src/v2/schema';
import { png } from './raster';

const HASH = 'mtyj1_GdPi1xueYVK477qAmtyj1_GdPi1xueYVK477o';

async function dots(overrides: Partial<AssetRecord2> = {}): Promise<AssetRecord2> {
  const { v, kind, ...raster } = await png(64, 40, 128);
  void v, kind;
  return { v: 2, kind: 'asset', treatment: { kind: 'dots' }, ...raster, external: null, ...overrides };
}

const external = { url: 'https://images.example.com/a/photo.jpg', sha256: HASH, mediaType: 'image/jpeg', width: 4032, height: 3024, byteLength: 2_400_000 } as const;
const code = (f: () => unknown) => {
  try {
    f();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return 'accepted';
};

describe('AssetRecord version 2', () => {
  test('each treatment kind parses, and a version 1 asset is a photo', async () => {
    for (const treatment of [{ kind: 'dots' }, { kind: 'duotone' }, { kind: 'photo' }, { kind: 'dither', method: 'atkinson', tones: 2 }, { kind: 'dither', method: 'screen-4', tones: 4 }] as const) {
      const record = await dots({ treatment });
      expect(parseContentRecord(record)).toBe(record);
    }
    expect(treatmentOf(await png(4, 4, 0))).toEqual({ kind: 'photo' });
  });

  test('an unknown treatment, method or tone count is refused', async () => {
    for (const treatment of [{ kind: 'halftone' }, { kind: 'dither', method: 'sierra', tones: 2 }, { kind: 'dither', method: 'atkinson', tones: 3 }, { kind: 'dots', tones: 2 }, { kind: 'dither', method: 'atkinson' }]) {
      const record = { ...(await dots()), treatment };
      expect(code(() => parseContentRecord(record))).toBe('SCHEMA_INVALID');
    }
  });

  test('a tone map is small, and a dithered bitmap is not a JPEG', async () => {
    const big = { ...(await dots()), width: 385 };
    expect(code(() => parseContentRecord(big))).toBe('SCHEMA_INVALID');
    const jpeg = { ...(await dots({ treatment: { kind: 'dither', method: 'atkinson', tones: 2 } })), mediaType: 'image/jpeg' };
    expect(code(() => parseContentRecord(jpeg))).toBe('SCHEMA_INVALID');
  });

  test('an external image is an https address, a hash and a dots placeholder', async () => {
    expect(parseContentRecord(await dots({ external }))).toBeDefined();
    for (const url of ['http://images.example.com/a.jpg', 'https://user:pw@example.com/a.jpg', 'https://example.com/a.jpg#x', 'https://EXAMPLE.com/a.jpg', 'data:image/png;base64,AAAA', `https://example.com/${'a'.repeat(2048)}`]) {
      expect(isExternalImageUrl(url)).toBe(false);
      const record = await dots({ external: { ...external, url } });
      expect(code(() => parseContentRecord(record))).toBe('SCHEMA_INVALID');
    }
    const asLine = await dots({ external, treatment: { kind: 'dither', method: 'threshold', tones: 2 } });
    expect(code(() => parseContentRecord(asLine))).toBe('SCHEMA_INVALID');
    const shortHash = await dots({ external: { ...external, sha256: 'abc' } });
    expect(code(() => parseContentRecord(shortHash))).toBe('SCHEMA_INVALID');
    const huge = await dots({ external: { ...external, width: 10_000, height: 10_000 } });
    expect(code(() => parseContentRecord(huge))).toBe('SCHEMA_INVALID');
  });

  test('packs as a shape and comes back as the same canonical bytes', async () => {
    for (const record of [await dots(), await dots({ external }), await dots({ treatment: { kind: 'dither', method: 'bayer-8', tones: 2 } })]) {
      const value = JSON.parse(canonicalize(record as never));
      expect(new TextDecoder().decode(await unpackJson(await packJson(value)))).toBe(canonicalize(value));
      // Tag 9 (0xC9) then a two-item-or-more array whose first item is the shape number: no member names travel.
      const frame = await packFrame(value);
      expect(new TextDecoder().decode(frame)).not.toContain('treatment');
    }
  });
});

describe('PublicationRecord2 externalImages', () => {
  const publication = {
    v: 2,
    kind: 'publication',
    publisherId: HASH,
    publicationId: HASH,
    seed: HASH,
    revision: 1,
    previous: null,
    title: 'Notes',
    description: '',
    branding: { version: 1, palette: 'paper', typeface: 'serif', layout: 'column', accent: '#B53F39', publisherMark: true },
  };
  test('absent means tap; only "open" may be stated', () => {
    expect(code(() => parsePublicationRecord2(publication))).not.toBe('SCHEMA_INVALID');
    expect(code(() => parsePublicationRecord2({ ...publication, externalImages: 'open' }))).not.toBe('SCHEMA_INVALID');
    expect(code(() => parsePublicationRecord2({ ...publication, externalImages: 'tap' }))).toBe('SCHEMA_INVALID');
  });
});
