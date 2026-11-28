import { describe, expect, test } from 'bun:test';
import type { StudioStore } from '@manifest/adapters-browser';
import type { CustodyStorePort } from '../src/ports/custody';

// Fails to compile when the browser adapter's store stops satisfying the custody port.
// packages/cli/src/store.ts declares `implements CustodyStorePort` for the command line's store.
const adapterSatisfiesCustody = (store: StudioStore): CustodyStorePort => store;

describe('custody port', () => {
  test('the browser adapter implements it', () => expect(adapterSatisfiesCustody).toBeFunction());
});
