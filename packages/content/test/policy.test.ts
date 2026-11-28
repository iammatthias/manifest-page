import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ELEMENTS, HTML_POLICY_VERSION, LAYOUT_ORDER, LIMITS, PALETTES, TYPEFACE_ORDER } from '../src';

// The shared table is hand-typed for literal types; this keeps it equal to the owner's policy file.
const policy = JSON.parse(readFileSync(new URL('../../../spec/policy.json', import.meta.url), 'utf8'));

test('tags and attributes match spec/policy.json', () => {
  expect(HTML_POLICY_VERSION).toBe(policy.html.version);
  expect(Object.keys(ELEMENTS).sort()).toEqual([...policy.html.tags].sort());
  const attributes = Object.fromEntries(
    Object.entries(ELEMENTS)
      .filter(([, spec]) => spec.attributes.length > 0)
      .map(([tag, spec]) => [tag, spec.attributes.map((attribute) => attribute.name)]),
  );
  expect(attributes).toEqual(policy.html.attributes);
});

test('limits match spec/policy.json', () => {
  for (const key of ['documentUtf8Bytes', 'documentNodes', 'elementDepth', 'editionAssets'] as const) {
    expect(LIMITS[key]).toBe(policy.limits[key]);
  }
});

// The catalog is wider than the spec's (factory/amendments.md, 2026-11-23); the spec's own values lead it, unchanged.
test("the spec's branding tokens lead the amended catalog, unchanged", () => {
  for (const [name, tokens] of Object.entries(policy.branding.palettes)) expect(PALETTES[name as keyof typeof PALETTES]).toMatchObject(tokens as object);
  expect(Object.keys(PALETTES).slice(0, 3)).toEqual(Object.keys(policy.branding.palettes));
  expect(TYPEFACE_ORDER.slice(0, 3)).toEqual(policy.branding.typefaces);
  expect(LAYOUT_ORDER.slice(0, 2)).toEqual(policy.branding.layouts);
});
