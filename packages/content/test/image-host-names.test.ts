// Names through imageHostScope, against two IANA files kept in test/iana/ (fix review 4, R4-3):
//   root-zone-2026-11-24.txt             https://data.iana.org/TLD/tlds-alpha-by-domain.txt
//   special-use-domains-2026-11-24.csv   https://www.iana.org/assignments/special-use-domain-names/special-use-domain.csv
// both fetched 2026-11-24. A name is public only under a top-level domain of the root zone, so no
// list of private names is kept. src/root-zone.ts is generated from the first file
// (test/iana/make-root-zone.ts) and must equal it. Every special-use name must be refused, except
// the three named in DELEGATED.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { imageHostScope, mayRequestImage } from '../src/image-host';
import { ROOT_ZONE, ROOT_ZONE_VERSION } from '../src/root-zone';
import { rootZone, source } from './iana/make-root-zone';

const SPECIAL_USE = 'iana/special-use-domains-2026-11-24.csv';
/** RFC 6761 6.5 reserves these, but they are delegated and answer publicly, at IANA. */
const DELEGATED = ['example.com', 'example.net', 'example.org'];

const snapshot = rootZone();
const specialUse = readFileSync(new URL(SPECIAL_USE, import.meta.url), 'utf8')
  .split(/\r?\n/)
  .slice(1)
  .filter(Boolean)
  .map((line) => line.split(',')[0]!.replace(/\s*\(.*\)$/, '').replace(/\.$/, ''));
const scope = (url: string) => imageHostScope(url).scope;

describe('the root zone table', () => {
  test('is the snapshot, name for name', () => {
    expect(ROOT_ZONE_VERSION).toBe(snapshot.version);
    expect([...ROOT_ZONE]).toEqual(snapshot.names);
    expect(readFileSync(new URL('../src/root-zone.ts', import.meta.url), 'utf8')).toBe(source(snapshot));
    expect(snapshot.names.length).toBeGreaterThan(1400);
  });

  test('a host under each top-level domain is public, except under arpa', () => {
    for (const name of snapshot.names) {
      const expected = name === 'arpa' ? 'private' : 'public';
      expect([name, scope(`https://images.${name}/a.png`)]).toEqual([name, expected]);
      expect([name, scope(`https://IMAGES.${name.toUpperCase()}./a.png`)]).toEqual([name, expected]);
    }
  });

  test('a top-level domain alone is refused', () => {
    for (const name of snapshot.names) expect([name, scope(`https://${name}/`)]).toEqual([name, 'private']);
  });
});

describe('special-use names', () => {
  test('the registry is read', () => {
    expect(specialUse).toContain('alt');
    expect(specialUse).toContain('home.arpa');
    expect(specialUse.length).toBeGreaterThan(40);
  });

  test('every one is refused, as written and as a host under it, except the three delegated ones', () => {
    for (const name of specialUse) {
      const expected = DELEGATED.includes(name) ? 'public' : 'private';
      for (const url of [`https://${name}/x.jpg`, `https://nas.${name}/x.jpg`, `https://nas.${name}./x.jpg`, `https://NAS.${name.toUpperCase()}/x.jpg`]) expect([url, scope(url)]).toEqual([url, expected]);
    }
  });
});

test('names ICANN will never delegate, and names used on private networks, are refused without being listed', () => {
  // home, corp and mail: ICANN's name collision decision. The rest: RFC 6762 Appendix G and common router suffixes.
  for (const top of ['mail', 'home', 'corp', 'internal', 'lan', 'intranet', 'private', 'localdomain', 'local', 'localhost', 'test', 'invalid', 'onion', 'alt', 'example']) {
    expect([top, ROOT_ZONE.has(top)]).toEqual([top, false]);
    expect([top, mayRequestImage(`https://nas.${top}/x.jpg`, null)]).toEqual([top, false]);
    expect([top, mayRequestImage(`https://nas.${top}/x.jpg`, 'any')]).toEqual([top, true]);
  }
});
