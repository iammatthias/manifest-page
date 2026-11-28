// SYNTHETIC passkeys: software keys stand in for the passkey, and a synthetic PRF output for its PRF (see v2/support.ts
// and v2/session.ts). Nothing here is a passkey ceremony, a provider, a PRF or a device.
//
// DESIGN 32.4 and 32.19 part 4: a backup file carries no vouch. A head a browser holds vouched (taken from another
// browser's value) is exported, and a restore brings it as unsigned input, shown before it is signed (29.8).
import { expect, test } from 'bun:test';
import { backup, over, restoreNew } from './custody-world';
import { freshV2 } from './backup-support';
import { identityBlob, secondBrowser, v2World } from './v2/support';
import { itemOf, list, merge, started } from './v2/trust-support';

test('a head held vouched travels through a backup as unsigned input: the restored browser holds every head unsigned or proven by its own proof, never vouched, and lists the vouched one as unsigned', async () => {
  // The first browser publishes to "Zine", then to "Notes". Its last value carries Zine's head with its proof and Notes's
  // head with no proof, vouched by the passkey that signed it (32.4, the writer's table).
  const a = await v2World();
  const zine = await started(a, a.authenticator, 'Zine', 'Z1');
  const notes = await started(a, a.authenticator, 'Notes', 'N1');
  // The second browser takes them from that value: Zine proven, Notes vouched.
  const b = await secondBrowser(a);
  await merge(b, identityBlob(a));
  expect((await itemOf(b, zine.publicationId))!.log).toMatchObject({ standing: 'proven', signed: true, unsigned: null });
  expect((await itemOf(b, notes.publicationId))!.log).toMatchObject({ standing: 'vouched', signed: false, unsigned: null });

  // The second browser backs up, and a third browser restores the file. Nothing here reads the passkey: a read would take
  // the first browser's value again, and with it the vouch, which is not what the file brings.
  const file = await backup(over(b.store, { ...a.deps, format: 2 }), b.projectId);
  const c = await freshV2(a);
  const projectId = (await restoreNew(c.caller, file.bytes)).applied.projectId!;
  const restored = Object.assign(c.side(projectId), { store: c.store });
  const items = await list(restored);
  expect(items.map((i) => i.publicationId).sort()).toEqual([zine.publicationId, notes.publicationId].sort());
  // Every head is unsigned, or proven by a proof it holds itself. None is vouched.
  for (const { log } of items) {
    expect(log!.standing).not.toBe('vouched');
    expect(log!.standing === 'unsigned' || (log!.standing === 'proven' && log!.signed)).toBe(true);
  }
  expect((await itemOf(restored, zine.publicationId))!.log).toMatchObject({ standing: 'proven', signed: true, unsigned: null });
  // The head that was vouched is unsigned input here, listed as unsigned: shown before any prompt signs it.
  const held = (await itemOf(restored, notes.publicationId))!.log!;
  expect(held).toMatchObject({ standing: 'unsigned', signed: false, needsSignature: true });
  // No proof of Notes ever counted here, so the whole publication is listed (29.3 item 4).
  expect(held.unsigned).toEqual({ whole: true, entries: [], settings: [], look: [], deleted: [] });
});
