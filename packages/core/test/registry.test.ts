// SYNTHETIC signer in world(): see software-authenticator.ts.
import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { StudioStore } from '@manifest/adapters-browser';
import { AuthorService, type StudioStorePort } from '../src';
import { world } from './harness';
import { OVERLAY2 } from './schema';

type SpecOperation = { name: string; requestSchema: string; responseSchema: string } & Record<string, unknown>;

const SPEC: SpecOperation[] = JSON.parse(readFileSync(join(import.meta.dir, '../../../spec/operations.json'), 'utf8')).operations;
const specByName = new Map(SPEC.map((op) => [op.name, op]));

// Fails to compile when the browser adapter's store stops satisfying the port core declares.
const adapterSatisfiesPort = (store: StudioStore): StudioStorePort => store;

describe('operation registry', () => {
  test('every registered operation matches its spec/operations.json entry exactly', async () => {
    const w = await world();
    const described = w.service.describe();
    expect(described.map((d) => d.name)).toEqual(AuthorService.operations);
    for (const { available: _, ...registered } of described) {
      const spec = specByName.get(registered.name);
      if (!spec) throw new Error(`${registered.name} is not in spec/operations.json`);
      const { requestSchema: _request, responseSchema: _response, ...metadata } = spec;
      expect(registered as unknown).toEqual(metadata);
    }
  });

  test('a format 2 service registers version 1 overlaid by factory/protocol-v2/operations.json, by name', async () => {
    const w = await world({ format: 2 });
    const described = w.service.describe();
    expect(described.map((d) => d.name)).toEqual(AuthorService.operations2);
    // Every version 2 definition is in the overlay; an overlay entry beyond them only reshapes a version 1 operation's schema (an epoch-0 certificate may carry no approval).
    const reshaped = new Set<string>(AuthorService.reshaped2);
    const schemaOnly = [...OVERLAY2.keys()].filter((name) => !reshaped.has(name));
    expect([...reshaped].filter((name) => !OVERLAY2.has(name))).toEqual([]);
    expect(schemaOnly).toEqual(['publisher.read', 'publisher.addCredential', 'publisher.retireCredential']);
    expect(AuthorService.operations as readonly string[]).toContain('publisher.read');
    for (const { available: _, ...registered } of described) {
      const entry = OVERLAY2.get(registered.name) ?? specByName.get(registered.name);
      if (!entry) throw new Error(`${registered.name} is in neither catalog`);
      const { requestSchema: _request, responseSchema: _response, ...metadata } = entry;
      expect(registered as unknown).toEqual(metadata);
    }
    // Format 1 is unchanged: none of the version 2 operations leak into it.
    expect((await world()).service.describe().map((d) => d.name)).toEqual(AuthorService.operations);
  });

  test('operation names are unique', () => {
    expect(new Set(AuthorService.operations).size).toBe(AuthorService.operations.length);
  });

  test('lists the spec operations not registered yet', () => {
    const registered = new Set<string>(AuthorService.operations);
    const missing = SPEC.map((op) => op.name).filter((name) => !registered.has(name));
    console.log(`${registered.size} of ${SPEC.length} spec operations registered. Not yet: ${missing.join(', ')}`);
    expect(registered.size + missing.length).toBe(SPEC.length);
    expect(adapterSatisfiesPort).toBeFunction();
  });
});
