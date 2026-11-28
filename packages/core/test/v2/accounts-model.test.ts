// DESIGN 33: several accounts in one browser, attacked on its model (./accounts-model.ts) before any
// product code. Each `describe` names the subsection, finding or ruling whose rule it holds. A test
// that names a bad sequence runs it twice: under DESIGN it holds, and under DESIGN without the one rule
// that closes it (or as built, or as first designed) it breaks, so the model cannot drift into the bad
// variant unnoticed. NO CRYPTOGRAPHY, no passkey, sheet, sync or device: what the model says of prompts
// is counted, not measured.
import { describe, expect, test } from 'bun:test';
import { AS_BUILT, Browser, DESIGN, FIRST, MINUTE, violations, without, type Armed, type File, type Variant } from './accounts-model';

/** A browser with account A made in tab t1, and A's first entry published (A's value on A's passkey). */
function withA(v: Variant = DESIGN) {
  const b = new Browser(v);
  const a = b.create('t1').project!;
  expect(b.publish('t1').prompts).toBe(1);
  return { b, a, keyA: b.account(a).active[0]! };
}

/** The passkey made on the Mac for publisher-B, synced to this device: holding B's value, or nothing (B never published there). */
function passkeyFromTheMac(b: Browser, holds = true) {
  b.passkey('mac-key', 'publisher-B', holds ? { publisher: 'publisher-B', history: ['mac-key'], epoch: 0, sealedWith: 'mac-key' } : null);
  return 'mac-key';
}

/** A passkey added to `project`'s publisher on another device, which this browser has not read: holding nothing (its Save left unfinished), or that publisher's value with the history that adds it. */
function phoneKey(b: Browser, project: string, holds: boolean) {
  const a = b.account(project);
  b.passkey('phone-key', null, holds ? { publisher: a.publisher, history: [...a.active, 'phone-key'], epoch: a.epoch + 1, sealedWith: 'phone-key' } : null, a.publisher);
  return 'phone-key';
}

/** H1's file: a publisher founded on `credential`'s own public key, which every link of its account carries. */
const phantomOn = (credential: string, publisher = 'phantom'): File => ({ publisher, founding: credential, active: [credential], retired: [], epoch: 0 });

/**
 * M1's file: a publisher whose own attacker key carries `credential`'s id. Founded on it, or, `later`,
 * added in epoch 1 with the attacker's own key-accept proof, where no founding handle applies.
 */
const spoofOf = (credential: string, publisher = 'spoof', key = 'k:attacker', later = false): File =>
  later
    ? { publisher, founding: `${publisher}-key`, active: [`${publisher}-key`, credential], retired: [], epoch: 1, keys: { [`${publisher}-key`]: `${key}-0`, [credential]: key } }
    : { publisher, founding: credential, active: [credential], retired: [], epoch: 0, keys: { [credential]: key } };

const armedIn = (b: Browser, tab: string): Armed => {
  const armed = b.prepare(tab);
  if (armed === 'read-needed') throw new Error('expected an armed write');
  return armed;
};

const count = (b: Browser, act: () => unknown): number => {
  const before = b.prompts;
  act();
  return b.prompts - before;
};

describe('33, the owner’s case: a passkey made on the Mac, on an iPhone that holds an earlier account', () => {
  test('as designed: the gate names no account, and "Sign in" reaches the Mac’s passkey in one prompt with the account held kept beside it', () => {
    const { b, a, keyA } = withA();
    const mac = passkeyFromTheMac(b);
    b.lock('t1');
    expect(b.gateOffers()).toEqual(['sign-in', 'create', 'remove-everything']);
    const signedIn = b.signIn('t1', mac);
    expect(signedIn.prompts).toBe(1);
    expect(b.accounts.size).toBe(2);
    expect(b.account(signedIn.project!).publisher).toBe('publisher-B');
    expect(b.account(a).active).toEqual([keyA]);
    expect(b.local.get(keyA)).toBe(a);
    expect(violations(b)).toEqual([]);
  });

  test('when the Mac’s passkey holds nothing yet: recovery, three prompts, and the account held stays (review 33’s correction)', () => {
    const { b, a } = withA();
    b.lock('t1');
    const out = b.signIn('t1', passkeyFromTheMac(b, false));
    expect(out.prompts).toBe(3);
    expect([b.accounts.size, b.accounts.has(a)]).toEqual([2, true]);
    expect(violations(b)).toEqual([]);
  });

  test('as built: the locked gate offers only that account’s Unlock, and the only way out removes it', () => {
    const { b, a, keyA } = withA(AS_BUILT);
    const mac = passkeyFromTheMac(b);
    b.lock('t1');
    expect(b.gateOffers()).toEqual([`unlock:${a}`, 'remove']);
    expect(b.remove('t1', a).prompts).toBe(0);
    expect(b.accounts.has(a)).toBe(false);
    expect(b.local.has(keyA)).toBe(false);
    expect(b.signIn('t1', mac).prompts).toBe(1);
  });
});

describe('33.3, the login (ruling 3): the passkey that answers decides the account, and only a passkey that proves it opens it', () => {
  test('a passkey of a held account is that account’s login: one prompt, no second account, and no Unlock of its own', () => {
    const { b, a, keyA } = withA();
    b.lock('t1');
    expect(b.signIn('t1', keyA)).toEqual({ prompts: 1, project: a });
    expect(b.accounts.size).toBe(1);
    expect(b.unlock('t1', a)).toEqual({ prompts: 0, refused: 'not-offered' });
  });

  test('a passkey retired in a held account never opens it, by its old value or otherwise', () => {
    const run = (v: Variant) => {
      const { b, keyA } = withA(v);
      b.addPasskey('t1');
      expect(b.retirePasskey('t1', keyA).refused).toBeUndefined();
      b.lock('t1');
      // The retired passkey still holds the account's value from before its retirement.
      return { b, out: b.signIn('t1', keyA) };
    };
    const designed = run(DESIGN);
    expect(designed.out.refused).toBe('removed');
    expect(designed.b.tab('t1').shown).toBeNull();
    expect(violations(designed.b)).toEqual([]);
    // Today's sign-in path assumes nothing is held: offered beside an account, it saves into the held project and opens it.
    expect(violations(run(without({ resolveHeldFirst: false })).b)).toEqual(['unlocked-by-inactive-key']);
  });

  test('a passkey added to a held account on another device joins that account through the longer history its value carries', () => {
    const { b, a, keyA } = withA();
    const phone = phoneKey(b, a, true);
    b.lock('t1');
    expect(b.signIn('t1', phone)).toEqual({ prompts: 1, project: a });
    expect(b.accounts.size).toBe(1);
    expect(b.account(a).active).toEqual([keyA, phone]);
    expect(violations(b)).toEqual([]);
  });

  test('a passkey whose value names a held publisher but not that passkey never opens the account', () => {
    const run = (v: Variant) => {
      const { b, a, keyA } = withA(v);
      // Sealed with the passkey's own key, so the envelope verifies; its key history does not name it.
      b.passkey('odd-key', null, { publisher: b.account(a).publisher, history: [keyA], epoch: 5, sealedWith: 'odd-key' });
      b.lock('t1');
      return { b, out: b.signIn('t1', 'odd-key') };
    };
    const designed = run(DESIGN);
    expect(designed.out.refused).toBe('unvouched');
    expect(violations(designed.b)).toEqual([]);
    expect(violations(run(without({ resolveHeldFirst: false })).b)).toEqual(['unlocked-by-inactive-key']);
  });

  test('a value of a publisher not held whose history does not name the passkey read adds nothing (review 33b, N1)', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      b.create('t1');
      // Sealed with the passkey's own key, so the envelope verifies; its key history names another passkey only.
      b.passkey('odd-key', null, { publisher: 'publisher-Q', history: ['q-key'], epoch: 0, sealedWith: 'odd-key' }, 'publisher-Q');
      b.lock('t1');
      return { b, out: b.signIn('t1', 'odd-key') };
    };
    const designed = run(DESIGN);
    expect(designed.out).toEqual({ prompts: 1, refused: 'unvouched' });
    expect(designed.b.accounts.size).toBe(1);
    expect(violations(designed.b)).toEqual([]);
    // Without the rule that the passkey that answers decides, Q is added and opens through a passkey its history does not name.
    expect(violations(run(without({ resolveHeldFirst: false })).b)).toEqual(['unlocked-by-inactive-key']);
  });

  test('a founding passkey whose device returns another user handle opens its account through its value only (33.12, review 33b n3)', () => {
    const { b, a, keyA } = withA();
    b.passkeys.get(keyA)!.handle = 'another-handle';
    b.lock('t1');
    expect(b.signIn('t1', keyA)).toEqual({ prompts: 1, project: a });
    b.lock('t1');
    b.passkeys.get(keyA)!.value = null;
    expect(b.signIn('t1', keyA)).toEqual({ prompts: 1, refused: 'unvouched' });
    expect(violations(b)).toEqual([]);
  });

  test('a passkey added elsewhere that holds nothing, of an account not held: one prompt, refused, nothing added', () => {
    const b = new Browser();
    b.create('t1');
    b.passkey('stray-key', null, null, 'publisher-elsewhere');
    b.lock('t1');
    expect(b.signIn('t1', 'stray-key')).toEqual({ prompts: 1, refused: 'unvouched' });
    expect(b.accounts.size).toBe(1);
  });

  test('a passkey two accounts hold resolves to neither (L5: a command-line client may add one credential to two publishers)', () => {
    const b = new Browser(without({ s1: 'off', restore: 'gate' }));
    const a = b.create('t1').project!;
    const keyA = b.account(a).active[0]!;
    b.lock('t1');
    b.restore('t1', { publisher: 'publisher-Q', founding: 'q-key', active: ['q-key', keyA], retired: [], epoch: 1 });
    expect(b.signIn('t1', keyA).refused).toBe('ambiguous');
    expect(b.tab('t1').shown).toBeNull();
  });

  test('a login flag earned before a removal does not open the account a backup brings back after it', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      const keyA = b.account(a).active[0]!;
      b.signIn('t2', keyA);
      b.create('t3');
      b.remove('t1', a);
      // The account comes back through its founding passkey: recovery from its user handle.
      const back = b.signIn('t1', keyA);
      // t2 heard the removal and shows the gate, but its flag stays: only a tab's own sessionStorage can be cleared.
      b.reload('t2');
      return { b, back };
    };
    const designed = run(DESIGN);
    expect(designed.back.prompts).toBe(3);
    expect(designed.b.tab('t2').shown).toBeNull();
    expect(violations(designed.b)).toEqual([]);
    expect(violations(run(without({ unlockBy: 'publisher' })).b)).toEqual(['unlock-not-earned']);
  });
});

describe('33.4, backups (H1): a file never decides which account a login opens, nor which passkey Delete account signals', () => {
  for (const holds of [false, true]) {
    const label = holds ? 'the account’s value' : 'nothing';
    /** Review 33's sequence: A is held and does not yet name phone-key, which another device added to A; a file founds a phantom on phone-key's public key; the person logs in with phone-key, then publishes and deletes the account that opened. */
    const run = (v: Variant) => {
      const { b, a } = withA(v);
      const phone = phoneKey(b, a, holds);
      b.lock('t1');
      const restored = b.restore('t1', phantomOn(phone));
      const login = b.signIn('t1', phone);
      const afterLogin = violations(b);
      const phantom = b.byPublisher('phantom');
      let departure: string | undefined;
      if (phantom && b.tab('t1').shown === phantom.project) {
        b.publish('t1');
        departure = b.deleteAccount('t1', phantom.project).departure;
      }
      return { b, a, restored, login, afterLogin, phantom, departure };
    };

    /** The same file on a gate that holds nothing, where A is not held and phone-key syncs in: what main allows today. */
    const runEmpty = (v: Variant) => {
      const b = new Browser(v);
      b.passkey('phone-key', null, holds ? { publisher: 'publisher-A', history: ['a-key', 'phone-key'], epoch: 1, sealedWith: 'phone-key' } : null, 'publisher-A');
      const restored = b.restore('t1', phantomOn('phone-key'));
      const login = v.gate === 'one' ? b.unlock('t1', restored.project!) : b.signIn('t1', 'phone-key');
      return { b, restored, login, afterLogin: violations(b), phantom: b.byPublisher('phantom') };
    };

    test(`the review’s sequence is refused, with phone-key holding ${label}`, () => {
      const designed = run(DESIGN);
      expect(designed.restored).toEqual({ prompts: 0, refused: 'not-offered' });
      expect(designed.phantom).toBeUndefined();
      expect(designed.login).toEqual(holds ? { prompts: 1, project: designed.a } : { prompts: 1, refused: 'unvouched' });
      expect(designed.b.signalled).toEqual([]);
      expect(violations(designed.b)).toEqual([]);
      // As first designed: the restore adds the phantom at once, the login opens it, its publish writes phone-key, and Delete account asks the device to delete phone-key.
      const first = run(FIRST);
      expect(first.login.project).toBe(first.phantom!.project);
      expect(first.afterLogin).toEqual(['opened-by-foreign-passkey']);
      expect(first.b.signalled).toEqual(['phone-key']);
      expect(violations(first.b)).toEqual(holds ? ['signalled-foreign'] : ['signalled-foreign', 'wrote-foreign-passkey']);
    });

    test(`on a gate that holds nothing the same file waits, and never opens, with phone-key holding ${label}`, () => {
      const designed = runEmpty(DESIGN);
      expect(designed.restored).toEqual({ prompts: 0 });
      expect(designed.phantom).toBeUndefined();
      expect(designed.login).toEqual(holds ? { prompts: 1, project: expect.any(String), file: 'another-account' } : { prompts: 1, refused: 'unvouched' });
      expect(violations(designed.b)).toEqual([]);
      // On main the file is restored at once, and the phantom's own Unlock opens it.
      expect(runEmpty(AS_BUILT).afterLogin).toEqual(['opened-by-foreign-passkey']);
    });

    test(`each closure on its own, with phone-key holding ${label}`, () => {
      // The founding handle: an added passkey's user handle names no publisher, so a file that says it founded one does not count.
      expect(runEmpty(without({ proof: 'signature' })).afterLogin).toEqual(holds ? [] : ['opened-by-foreign-passkey']);
      // The value first: what phone-key holds names A, which outranks the file even without the handle check.
      expect(runEmpty(without({ proof: 'signature', valueFirst: false })).afterLogin).toEqual(['opened-by-foreign-passkey']);
      // The wait: a file committed at once on A's gate opens nothing, but it claims phone-key, so A cannot take the history that adds it.
      const atTheGate = run(without({ restore: 'gate' }));
      expect(atTheGate.afterLogin).toEqual([]);
      expect(atTheGate.login.refused).toBe(holds ? 'inactive' : 'unvouched');
      // Made here: under the first version's resolution, Delete account of the phantom asks about no passkey this browser did not create.
      const madeHere = run({ ...FIRST, signal: 'made-here' });
      expect(madeHere.b.signalled).toEqual([]);
      expect(madeHere.departure).toBe('manual');
    });
  }

  test('a file of the held account’s own publisher, chosen at its locked gate, never reaches it at its owner’s next login', () => {
    const run = (v: Variant) => {
      const { b, a, keyA } = withA(v);
      // Whoever holds the locked device builds the file from A's links, and chooses its content.
      const file = b.backup(a);
      b.lock('t1');
      return { a, restored: b.restore('t1', file), login: b.signIn('t1', keyA) };
    };
    const designed = run(DESIGN);
    expect(designed.restored).toEqual({ prompts: 0, refused: 'not-offered' });
    expect(designed.login).toEqual({ prompts: 1, project: designed.a });
    // Waiting on every gate, as this revision first drafted: the owner's login merges a file the owner never chose.
    const anywhere = run(without({ restore: 'login-any-gate' }));
    expect(anywhere.restored).toEqual({ prompts: 0 });
    expect(anywhere.login.file).toBe('merged');
  });

  test('a backup chosen on the gate waits for 30 minutes at most, and the gate then says it was not restored (review 33b, N6)', () => {
    const source = withA();
    const held = source.b.passkeys.get(source.keyA)!.value;
    // The file carries a longer history than the passkey's value, so a merge would show.
    source.b.addPasskey('t1');
    const file = source.b.backup(source.a);
    const b = new Browser();
    b.passkey(file.founding, file.publisher, held);
    b.restore('t1', file);
    b.wait(31 * MINUTE);
    const out = b.signIn('t1', file.founding);
    expect(out).toEqual({ prompts: 1, project: expect.any(String), file: 'expired' });
    expect(b.account(out.project!).active).toEqual([source.keyA]);
    expect(b.tab('t1').pending).toBeNull();
  });

  test('a refused login leaves the chosen backup waiting, and "Create a passkey" drops it (review 33b, N6)', () => {
    const source = withA();
    const file = source.b.backup(source.a);
    const b = new Browser();
    b.passkey(file.founding, file.publisher, source.b.passkeys.get(file.founding)!.value);
    b.passkey('stray-key', null, null, 'publisher-elsewhere');
    b.restore('t1', file);
    expect(b.signIn('t1', 'stray-key')).toEqual({ prompts: 1, refused: 'unvouched' });
    expect(b.signIn('t1', file.founding)).toMatchObject({ prompts: 1, file: 'merged' });
    expect(b.tab('t1').pending).toBeNull();
    const other = new Browser();
    other.restore('t1', file);
    other.create('t1');
    expect(other.tab('t1').pending).toBeNull();
    expect(violations(b)).toEqual([]);
  });

  test('M1: a history that gives its own key a held passkey’s credential id never opens, and never shuts out the account that passkey belongs to', () => {
    const run = (v: Variant) => {
      const { b, a, keyA } = withA(v);
      b.lock('t1');
      const restored = b.restore('t1', spoofOf(keyA));
      return { b, a, restored, login: b.signIn('t1', keyA) };
    };
    const designed = run(DESIGN);
    expect(designed.restored).toEqual({ prompts: 0, refused: 'not-offered' });
    expect(designed.login).toEqual({ prompts: 1, project: designed.a });
    expect(violations(designed.b)).toEqual([]);
    // Committed at the gate, S1 by key id only, matched by credential id: the file is taken and A's own passkey opens neither.
    const first = run(without({ restore: 'gate', proof: 'credential', s1: 'key' }));
    expect(first.restored.project).toBeDefined();
    expect(first.login.refused).toBe('ambiguous');
    expect(violations(first.b)).toEqual(['shared-credential']);
    // S1 by credential id too: the file is refused at its commit.
    expect(run(without({ restore: 'gate', proof: 'credential' })).restored.refused).toBe('shared-key');
    // The signature: the file's key does not verify the assertion, so A opens, but the store holds two claims on one credential id.
    const bySignature = run(without({ restore: 'gate', s1: 'key' }));
    expect(bySignature.login.project).toBe(bySignature.a);
    expect(violations(bySignature.b)).toEqual(['shared-credential']);
    // A later epoch labels an attacker key, with its own key-accept proof, with the id of a passkey this browser does not hold yet. No founding handle applies, so only the signature refuses it.
    const later = (v: Variant) => {
      const b = new Browser(v);
      const mac = passkeyFromTheMac(b, false);
      b.restore('t1', spoofOf(mac, 'spoof', 'k:attacker', true));
      return { b, login: b.signIn('t1', mac) };
    };
    const refused = later(DESIGN);
    expect(refused.login).toMatchObject({ prompts: 3, file: 'another-account' });
    expect(refused.b.account(refused.login.project!).publisher).toBe('publisher-B');
    expect(violations(refused.b)).toEqual([]);
    expect(violations(later(without({ proof: 'credential' })).b)).toEqual(['opened-by-foreign-passkey']);
  });

  test('a restore is offered only on a gate that holds nothing; it adds nothing by itself, and the next login decides', () => {
    const { b, a, keyA } = withA();
    const file = b.backup(a);
    const other = new Browser();
    other.passkey(keyA, b.account(a).publisher, b.passkeys.get(keyA)!.value);
    expect(other.gateOffers()).toEqual(['create', 'sign-in', 'restore']);
    expect(other.restore('t1', file)).toEqual({ prompts: 0 });
    expect(other.accounts.size).toBe(0);
    expect(other.signIn('t1', keyA)).toMatchObject({ prompts: 1, file: 'merged' });
    expect(other.accounts.size).toBe(1);
    other.lock('t1');
    expect(other.gateOffers()).toEqual(['sign-in', 'create', 'remove-everything']);
    expect(other.restore('t1', file)).toEqual({ prompts: 0, refused: 'not-offered' });
    expect(violations(other)).toEqual([]);
  });

  test('in an account, its own backup merges and another account’s is refused', () => {
    const { b, a } = withA();
    b.addPasskey('t1');
    const file = b.backup(a);
    expect(b.restoreHere('t1', file)).toEqual({ prompts: 0, project: a, file: 'merged' });
    const fromTheMac: File = { publisher: 'publisher-B', founding: 'mac-key', active: ['mac-key'], retired: [], epoch: 0 };
    expect(b.restoreHere('t1', fromTheMac)).toEqual({ prompts: 0, refused: 'another-account' });
    expect(b.accounts.size).toBe(1);
    // As first designed, another account's backup is added beside, locked.
    const first = withA(FIRST);
    first.b.restoreHere('t1', fromTheMac);
    expect(first.b.accounts.size).toBe(2);
  });

  test('a longer history that names a passkey another account here holds is not taken: the copy is ahead', () => {
    const run = (v: Variant) => {
      const { b, a, keyA } = withA(v);
      // L5: phone-key is in two publishers' histories. B, held here through the Mac's passkey, names it.
      b.passkey('phone-key', null, null, 'publisher-B');
      b.passkey('mac-key', 'publisher-B', { publisher: 'publisher-B', history: ['mac-key', 'phone-key'], epoch: 1, sealedWith: 'mac-key' });
      b.lock('t1');
      expect(b.signIn('t1', 'mac-key').refused).toBeUndefined();
      b.passkeys.get(keyA)!.value = { publisher: b.account(a).publisher, history: [keyA, 'phone-key'], epoch: 1, sealedWith: keyA };
      b.switchTo('t1', a);
      return { b, a, keyA };
    };
    const designed = run(DESIGN);
    expect(designed.b.account(designed.a).active).toEqual([designed.keyA]);
    expect(designed.b.account(designed.a).copy).toBe('ahead');
    expect(violations(designed.b)).toEqual([]);
    expect(violations(run(without({ s1: 'off' })).b)).toEqual(['shared-credential', 'shared-key']);
  });
});

describe('33.2, one session per account: another account’s read never costs this one a prompt or a commit', () => {
  test('two tabs on two accounts publish in turn at one prompt each', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      b.create('t1');
      b.create('t2');
      const counts: number[] = [];
      for (let i = 0; i < 3; i++) counts.push(b.publish('t1').prompts, b.publish('t2').prompts);
      return counts;
    };
    expect(run(DESIGN)).toEqual([1, 1, 1, 1, 1, 1]);
    // One record per browser: each account's read evicts the other's, so every write reads first.
    expect(run(without({ session: 'browser' }))).toEqual([2, 2, 2, 2, 2, 2]);
  });

  test('a read in another account’s tab, while this tab’s prompt is open, never leaves this passkey written and its commit refused (build review 32’s L3)', () => {
    const run = (v: Variant, heard: boolean) => {
      const b = new Browser(v);
      b.create('t1');
      const armed = armedIn(b, 't1');
      b.create('t2');
      return b.tap('t1', armed, { heard });
    };
    expect(run(DESIGN, false)).toBe('committed');
    expect(run(DESIGN, true)).toBe('committed');
    expect(run(without({ session: 'browser' }), false)).toBe('session-changed');
    expect(run(without({ session: 'browser' }), true)).toBe('read-needed');
  });

  test('a session one account’s read made never prepares another account’s write: only with a passkey two accounts hold, one record per browser and keys found by account', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      const keyA = b.account(a).active[0]!;
      // L5: a command-line client also added keyA to publisher-Q, whose own passkey holds Q's value.
      b.passkey('q-key', 'publisher-Q', { publisher: 'publisher-Q', history: ['q-key', keyA], epoch: 1, sealedWith: 'q-key' });
      if (b.signIn('t2', 'q-key').refused) return b;
      b.reload('t2');
      // Q's tab reads keyA in front of its write: the session of that read is Q's.
      b.publish('t2', keyA);
      b.publish('t1');
      return b;
    };
    expect(violations(run(DESIGN))).toEqual([]);
    expect(violations(run(without({ s1: 'off' })))).not.toContain('cross-account');
    expect(violations(run(without({ s1: 'off', session: 'browser' })))).not.toContain('cross-account');
    expect(violations(run(without({ s1: 'off', session: 'browser', keyBy: 'account' })))).toContain('cross-account');
  });

  test('a tab finds a key by its session: a key is never used for another session of its own account', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      const keyA = b.account(a).active[0]!;
      b.addPasskey('t1');
      // Another tab logs in with the account's first passkey: the account's one session is now that read's.
      b.signIn('t2', keyA);
      const armed = b.prepare('t1');
      if (armed !== 'read-needed') b.tap('t1', armed);
      return { b, armed };
    };
    const designed = run(DESIGN);
    expect(designed.armed).toBe('read-needed');
    expect(violations(designed.b)).toEqual([]);
    expect(violations(run(without({ keyBy: 'account' })).b)).toEqual(['wrong-key']);
  });

  test('a write armed before a retirement and tapped after it reads first (review 33’s m9)', () => {
    const b = new Browser();
    const a = b.create('t1').project!;
    const keyA = b.account(a).active[0]!;
    b.addPasskey('t1');
    b.signIn('t2', keyA);
    const armed = armedIn(b, 't2');
    b.retirePasskey('t1', keyA);
    expect(b.tap('t2', armed)).toBe('read-needed');
    expect(violations(b)).toEqual([]);
  });

  test('a session whose passkey a merged history retired prepares nothing: the next write reads another passkey first', () => {
    const b = new Browser();
    const a = b.create('t1').project!;
    const keyA = b.account(a).active[0]!;
    b.addPasskey('t1');
    const added = b.account(a).active[1]!;
    // Another browser retired the added passkey; its backup carries the longer history.
    const later: File = { ...b.backup(a), active: [keyA], retired: [added], epoch: 2 };
    expect(b.sessionFor(a)!.credential).toBe(added);
    expect(b.restoreHere('t1', later).file).toBe('merged');
    expect(b.prepare('t1')).toBe('read-needed');
    expect(b.publish('t1').prompts).toBe(2);
    expect(b.writes.at(-1)!.credential).toBe(keyA);
  });

  test('after a reload the key in memory is gone: the next write reads first, from the same tap', () => {
    const b = new Browser();
    b.create('t1');
    b.reload('t1');
    expect(b.tab('t1').shown).not.toBeNull();
    expect(b.publish('t1').prompts).toBe(2);
  });
});

describe('33.6, Lock, switching and inactivity (rulings 1 and 4): a tab holds one open account', () => {
  test('Lock locks the account in every tab that shows it and ends its session; another account’s tab is untouched (review 33’s m10)', () => {
    const b = new Browser();
    const a = b.create('t1').project!;
    b.signIn('t2', b.passkeyOf(a)!);
    const armed = armedIn(b, 't2');
    const other = b.create('t3').project!;
    const kept = { ...b.sessionFor(other)! };
    b.lock('t1');
    expect([b.tab('t1').shown, b.tab('t2').shown, b.tab('t3').shown]).toEqual([null, null, other]);
    expect(b.sessionFor(a)).toBeUndefined();
    expect(b.sessionFor(other)).toEqual(kept);
    expect(b.tap('t2', armed)).toBe('read-needed');
    expect(violations(b)).toEqual([]);
  });

  test('a switch locks the account left and is a login: one prompt each way, and the first write after it one', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      const other = b.create('t1').project!;
      const counts = [b.switchTo('t1', a).prompts, b.publish('t1').prompts, b.switchTo('t1', other).prompts, b.publish('t1').prompts];
      return { b, counts };
    };
    const designed = run(DESIGN);
    expect(designed.counts).toEqual([1, 1, 1, 1]);
    expect(designed.b.tab('t1').keys.size).toBe(1);
    expect(violations(designed.b)).toEqual([]);
    // Kept open in the page, as first designed: no prompt back, and the tab holds a key for each account it opened (33.7, limit 3).
    const kept = run(without({ lock: 'tab' }));
    expect(kept.counts).toEqual([0, 1, 0, 1]);
    expect(kept.b.tab('t1').keys.size).toBe(2);
    expect(violations(kept.b)).toEqual(['two-open-in-a-tab']);
  });

  for (const write of [true, false]) {
    test(`M2: a switch voids every ceremony the page handed out, ${write ? 'with' : 'without'} a write`, () => {
      const run = (v: Variant) => {
        const b = new Browser(v);
        const a = b.create('t1').project!;
        const other = b.create('t1').project!;
        const ceremony = b.handOut('t1', other, write);
        if (typeof ceremony === 'string') throw new Error(ceremony);
        b.switchTo('t1', a);
        const before = b.prompts;
        const out = b.commit('t1', ceremony);
        return { b, out, prompts: b.prompts - before };
      };
      const designed = run(DESIGN);
      expect([designed.out, designed.prompts]).toEqual(['void', 0]);
      expect(violations(designed.b)).toEqual([]);
      // In the page, with the check in dispatch: B's passkey is prompted while A is on the screen, and the answer is refused after it.
      const first = run(without({ lock: 'tab', bridge: 'dispatch' }));
      expect([first.out, first.prompts]).toEqual(['not-found', 1]);
      expect(violations(first.b)).toContain('prompt-for-hidden-account');
      // In the page, with the check before the prompt: refused, and nothing prompted.
      const scoped = run(without({ lock: 'tab' }));
      expect([scoped.out, scoped.prompts]).toEqual(['not-found', 0]);
    });
  }

  test('M2: a ceremony for an account another tab removed prompts nothing', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.create('t3');
      const ceremony = b.handOut('t1', a, false);
      if (typeof ceremony === 'string') throw new Error(ceremony);
      b.signIn('t2', b.passkeyOf(a)!);
      b.remove('t2', a);
      const before = b.prompts;
      const out = b.commit('t1', ceremony);
      return { b, out, prompts: b.prompts - before };
    };
    const designed = run(DESIGN);
    expect([designed.out, designed.prompts]).toEqual(['not-found', 0]);
    const first = run(without({ bridge: 'dispatch' }));
    expect(first.prompts).toBe(1);
    expect(violations(first.b)).toContain('prompt-for-hidden-account');
  });

  test('inactivity is counted per account (ruling 4): activity in another account’s tab does not keep this one open', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.create('t2');
      for (let minutes = 0; minutes < 40; minutes += 5) {
        b.wait(5 * MINUTE);
        b.activity('t2');
      }
      return { b, a, publish: b.publish('t1') };
    };
    const designed = run(DESIGN);
    expect(designed.publish).toEqual({ prompts: 0, refused: 'locked' });
    expect(designed.b.tab('t1').shown).toBeNull();
    expect(designed.b.tab('t2').shown).not.toBeNull();
    // The login, then the write: two prompts in two taps, where today's lapse costs two from one tap.
    expect(designed.b.signIn('t1', designed.b.passkeyOf(designed.a)!).prompts).toBe(1);
    expect(designed.b.publish('t1').prompts).toBe(1);
    expect(violations(designed.b)).toEqual([]);
    const kept = run(without({ idleLocks: false }));
    expect(kept.publish.prompts).toBe(2);
    expect(violations(kept.b)).toEqual(['open-while-idle']);
  });

  test('a bridge call on an idle account answers as locked, before it reads anything (ruling 4, build review L9)', () => {
    const b = new Browser();
    const a = b.create('t1').project!;
    b.wait(31 * MINUTE);
    expect(b.bridge('t1', a)).toBe('locked');
    expect(b.tab('t1').shown).toBeNull();
  });

  test('a ceremony handed out before the limit prompts nothing after it (review 33b, n16)', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      const ceremony = b.handOut('t1', a, false);
      if (typeof ceremony === 'string') throw new Error(ceremony);
      b.wait(31 * MINUTE);
      const before = b.prompts;
      const out = b.commit('t1', ceremony);
      return { b, out, prompts: b.prompts - before };
    };
    const designed = run(DESIGN);
    expect([designed.out, designed.prompts, designed.b.tab('t1').shown]).toEqual(['void', 0, null]);
    expect(violations(designed.b)).toEqual([]);
    const kept = run(without({ idleLocks: false }));
    expect([kept.out, kept.prompts]).toEqual(['signed', 1]);
    expect(violations(kept.b)).toEqual(['open-while-idle']);
  });

  test('a tab that slept through the limit leaves the account at its next check, though another tab has logged in since (review 33b, N5)', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.signIn('t2', b.passkeyOf(a)!);
      b.wait(31 * MINUTE);
      // t1 is visible and its timer finds the account idle; t2 is hidden and checks nothing.
      b.tick('t1');
      b.signIn('t1', b.passkeyOf(a)!);
      // t2 becomes visible: the last activity is fresh, but its own login is older than the account's last Lock.
      b.tick('t2');
      return b;
    };
    const designed = run(DESIGN);
    expect([designed.tab('t1').shown, designed.tab('t2').shown]).toEqual([expect.any(String), null]);
    expect(violations(designed)).toEqual([]);
    const kept = run(without({ lastLock: false }));
    expect(kept.tab('t2').shown).not.toBeNull();
    expect(violations(kept)).toEqual(['open-while-idle']);
  });
});

describe('33.7, removal and Delete account take one account and nothing of the others', () => {
  function two(v: Variant = DESIGN) {
    const b = new Browser(v);
    const a = b.create('t1').project!;
    b.publish('t1');
    const other = b.create('t2').project!;
    b.publish('t2');
    return { b, a, other, keyA: b.account(a).active[0]!, keyB: b.account(other).active[0]! };
  }

  test('removing the open account leaves the other’s session, records and queue as they were; it is not offered for an account the tab does not show (M3)', () => {
    const { b, a, other, keyA, keyB } = two();
    const before = { session: { ...b.sessionFor(other)! }, local: b.local.get(keyB), queue: [...b.queues.get(other)!] };
    expect(b.remove('t2', a)).toEqual({ prompts: 0, refused: 'not-offered' });
    // A creation whose account was never saved left per-passkey records that no key history names.
    b.local.set('abandoned-key', a);
    expect(b.remove('t1', a).prompts).toBe(0);
    expect(b.tab('t1').shown).toBeNull();
    expect(b.local.has('abandoned-key')).toBe(false);
    expect(b.sessionFor(other)).toEqual(before.session);
    expect(b.local.get(keyB)).toBe(before.local);
    expect(b.queues.get(other)).toEqual(before.queue);
    expect([b.accounts.has(a), b.local.has(keyA), b.queues.has(a), b.sessionFor(a)]).toEqual([false, false, false, undefined]);
    expect(b.publish('t2').prompts).toBe(1);
    expect(violations(b)).toEqual([]);
    const built = two(AS_BUILT);
    built.b.remove('t1', built.a);
    expect(built.b.accounts.size).toBe(0);
  });

  test('a write another tab armed for the removed account never commits', () => {
    for (const heard of [true, false]) {
      const { b, a, other } = two();
      b.signIn('t3', b.passkeyOf(a)!);
      const armed = armedIn(b, 't3');
      b.remove('t1', a);
      expect(b.tap('t3', armed, { heard })).toBe(heard ? 'read-needed' : 'session-changed');
      expect(b.writes.filter((w) => w.project === a && w.committed)).toHaveLength(1);
      expect(b.accounts.has(other)).toBe(true);
      expect(violations(b)).toEqual([]);
    }
  });

  test('removing the last account removes everything, as today; the gate’s one removal takes every account', () => {
    const { b, a } = withA();
    b.remove('t1', a);
    expect([b.accounts.size, b.sessions.size, b.local.size, b.queues.size]).toEqual([0, 0, 0, 0]);
    const held = two();
    held.b.lock('t1');
    expect(held.b.gateOffers()).toContain('remove-everything');
    held.b.removeEverything('t1');
    expect([held.b.accounts.size, held.b.tab('t2').shown]).toEqual([0, null]);
  });

  test('Delete account of one of two: one prompt, its report alone, its own queue, and its passkeys made here, retired ones too (review 33’s m13)', () => {
    const { b, a, other, keyA } = two();
    b.addPasskey('t1');
    const added = b.account(a).active[1]!;
    b.retirePasskey('t1', keyA);
    expect(b.signalled).toEqual([keyA]);
    expect(b.deleteAccount('t1', a)).toEqual({ prompts: 1, departure: 'asked' });
    const publisherA = `publisher-of-${keyA}`;
    expect(b.requests.map((r) => r.publishers)).toEqual([[publisherA], [publisherA]]);
    expect(b.queues.get(other)).toHaveLength(1);
    expect(b.signalled).toEqual([keyA, added, keyA]);
    expect(b.accounts.has(other)).toBe(true);
    expect(violations(b)).toEqual([]);
    const built = two(AS_BUILT);
    built.b.deleteAccount('t1', built.a);
    expect(violations(built.b)).toEqual(['mixed-request']);
    expect(built.b.accounts.size).toBe(0);
  });

  test('a retirement asks the device about the retired passkey only when this browser made it for that account (review 33b, n15)', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      b.signIn('t1', passkeyFromTheMac(b));
      b.addPasskey('t1');
      return { b, out: b.retirePasskey('t1', 'mac-key') };
    };
    const designed = run(DESIGN);
    expect(designed.out).toEqual({ prompts: 1, project: expect.any(String) });
    expect(designed.b.signalled).toEqual([]);
    expect(run(without({ signal: 'named' })).b.signalled).toEqual(['mac-key']);
  });

  test('Delete account asks the device about no passkey this browser did not create, and says so with the settings line', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const p = b.signIn('t1', passkeyFromTheMac(b)).project!;
      return { b, out: b.deleteAccount('t1', p) };
    };
    const designed = run(DESIGN);
    expect(designed.out).toEqual({ prompts: 1, departure: 'manual' });
    expect(designed.b.signalled).toEqual([]);
    const named = run(without({ signal: 'named' }));
    expect([named.out.departure, named.b.signalled]).toEqual(['asked', ['mac-key']]);
  });

  test('L3: a removal stops that account’s reports only; none leaves after its removal and no other account’s is lost', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.create('t2');
      b.signIn('t3', b.passkeyOf(a)!);
      const armed = armedIn(b, 't3');
      b.remove('t1', a);
      // t3's prompt was open, and t3 has not heard: its signature's report.
      b.tap('t3', armed, { heard: false });
      b.publish('t2');
      b.flush('t2');
      return b;
    };
    expect(violations(run(DESIGN))).toEqual([]);
    expect(violations(run(without({ usage: 'page', queue: 'browser' })))).toEqual(['mixed-request', 'sent-after-removal']);
    // As first designed, a removal in the page seals the page: the next account it shows loses its reports.
    const sealed = new Browser(without({ lock: 'tab', usage: 'page' }));
    const a = sealed.create('t1').project!;
    const other = sealed.create('t1').project!;
    sealed.switchTo('t1', a);
    sealed.remove('t1', a);
    sealed.switchTo('t1', other);
    sealed.publish('t1');
    expect(violations(sealed)).toContain('report-lost');
  });
});

describe('33.8, privacy: nothing on the wire puts two accounts together', () => {
  test('no usage request carries two accounts’ reports', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.publish('t1');
      b.create('t1');
      b.publish('t1');
      b.flush('t1');
      b.switchTo('t1', a);
      b.flush('t1');
      return b;
    };
    const designed = run(DESIGN);
    expect(designed.requests.every((r) => r.publishers.length === 1)).toBe(true);
    expect(violations(designed)).toEqual([]);
    expect(violations(run(without({ queue: 'browser' })))).toEqual(['mixed-request']);
  });

  test('the bridge answers another account’s project exactly as it answers a project that does not exist', () => {
    const run = (v: Variant) => {
      const b = new Browser(v);
      b.create('t1');
      const other = b.create('t2').project!;
      return [b.bridge('t1', other), b.bridge('t1', 'project-none')];
    };
    expect(run(DESIGN)).toEqual(['not-found', 'not-found']);
    expect(run(without({ bridge: 'open' }))).toEqual(['ok', 'not-found']);
  });
});

describe('33.10, the prompt table: each path today and as designed', () => {
  /** A row's count under a variant, or null where that path does not exist in it. */
  type Row = [name: string, path: (v: Variant) => number | null];
  const today = (v: Variant) => v.gate === 'one';
  const rows: Row[] = [
    ['Create an account, nothing held', (v) => {
      const b = new Browser(v);
      return count(b, () => b.create('t1'));
    }],
    ['Log in to a held account', (v) => {
      const { b, a, keyA } = withA(v);
      b.lock('t1');
      return count(b, () => (today(v) ? b.unlock('t1', a) : b.signIn('t1', keyA)));
    }],
    ['Sign in, nothing held, the passkey holds a value', (v) => {
      const b = new Browser(v);
      return count(b, () => b.signIn('t1', passkeyFromTheMac(b)));
    }],
    ['Sign in, nothing held, a founding passkey that holds nothing', (v) => {
      const b = new Browser(v);
      return count(b, () => b.signIn('t1', passkeyFromTheMac(b, false)));
    }],
    ['The owner’s case, the Mac passkey holding its value (today: Remove first)', (v) => {
      const { b, a } = withA(v);
      const mac = passkeyFromTheMac(b);
      b.lock('t1');
      return count(b, () => {
        if (today(v)) b.remove('t1', a);
        b.signIn('t1', mac);
      });
    }],
    ['The owner’s case, the Mac passkey holding nothing (today: Remove first)', (v) => {
      const { b, a } = withA(v);
      const mac = passkeyFromTheMac(b, false);
      b.lock('t1');
      return count(b, () => {
        if (today(v)) b.remove('t1', a);
        b.signIn('t1', mac);
      });
    }],
    ['A new account in a browser that holds one (today: Remove first)', (v) => {
      const { b, a } = withA(v);
      b.lock('t1');
      return count(b, () => {
        if (today(v)) b.remove('t1', a);
        b.create('t1');
      });
    }],
    ['A passkey another device added to a held account, holding the value', (v) => {
      const { b, a, keyA } = withA(v);
      const phone = phoneKey(b, a, true);
      b.lock('t1');
      return count(b, () => (today(v) ? b.unlock('t1', a, keyA) : b.signIn('t1', phone)));
    }],
    ['The same passkey holding nothing: in with a passkey this browser knows', (v) => {
      const { b, a, keyA } = withA(v);
      const phone = phoneKey(b, a, false);
      b.lock('t1');
      if (!today(v)) expect(b.signIn('t1', phone).refused).toBe('unvouched');
      return count(b, () => (today(v) ? b.unlock('t1', a, keyA) : b.signIn('t1', keyA)));
    }],
    ['Restore a backup with nothing held, then in', (v) => {
      const source = withA(v);
      const file = source.b.backup(source.a);
      const b = new Browser(v);
      b.passkey(file.founding, file.publisher, source.b.passkeys.get(file.founding)!.value);
      return count(b, () => {
        b.restore('t1', file);
        return today(v) ? b.unlock('t1', [...b.accounts.keys()][0]!) : b.signIn('t1', file.founding);
      });
    }],
    ['Switch to another account held here', (v) => {
      if (today(v)) return null;
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.create('t1');
      return count(b, () => b.switchTo('t1', a));
    }],
    ['Switch back, then the first write', (v) => {
      if (today(v)) return null;
      const b = new Browser(v);
      const a = b.create('t1').project!;
      const other = b.create('t1').project!;
      b.switchTo('t1', a);
      return count(b, () => {
        b.switchTo('t1', other);
        b.publish('t1');
      });
    }],
    ['Two tabs on two accounts, each write', (v) => {
      if (today(v)) return null;
      const b = new Browser(v);
      b.create('t1');
      b.create('t2');
      b.publish('t2');
      return count(b, () => b.publish('t1'));
    }],
    ['Back after 40 minutes away, to look', (v) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.wait(40 * MINUTE);
      b.tick('t1');
      return count(b, () => b.tab('t1').shown === null && b.signIn('t1', b.passkeyOf(a)!));
    }],
    ['Back after 40 minutes away, to publish', (v) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.wait(40 * MINUTE);
      return count(b, () => {
        if (b.publish('t1').refused !== 'locked') return;
        b.signIn('t1', b.passkeyOf(a)!);
        b.publish('t1');
      });
    }],
    ['The first write after a reload', (v) => {
      const b = new Browser(v);
      b.create('t1');
      b.reload('t1');
      return count(b, () => b.publish('t1'));
    }],
    ['The first write after eight hours of work', (v) => {
      const b = new Browser(v);
      b.create('t1');
      for (let minutes = 0; minutes < 8 * 60; minutes += 5) {
        b.wait(5 * MINUTE);
        b.activity('t1');
      }
      return count(b, () => b.publish('t1'));
    }],
    ['A second tab on the account a Lock left, to look', (v) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      if (today(v)) b.unlock('t2', a);
      else b.signIn('t2', b.passkeyOf(a)!);
      b.lock('t1');
      return count(b, () => b.tab('t2').shown === null && b.signIn('t2', b.passkeyOf(a)!));
    }],
    ['A second tab on the account a Lock left, to publish', (v) => {
      const b = new Browser(v);
      const a = b.create('t1').project!;
      if (today(v)) b.unlock('t2', a);
      else b.signIn('t2', b.passkeyOf(a)!);
      b.lock('t1');
      return count(b, () => {
        if (b.tab('t2').shown === null) b.signIn('t2', b.passkeyOf(a)!);
        b.publish('t2');
      });
    }],
    ['Publish while the read counts', (v) => {
      const b = new Browser(v);
      b.create('t1');
      return count(b, () => b.publish('t1'));
    }],
    ['Lock', (v) => {
      const b = new Browser(v);
      b.create('t1');
      return count(b, () => b.lock('t1'));
    }],
    ['Remove the open account, one of several', (v) => {
      if (today(v)) return null;
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.create('t2');
      return count(b, () => b.remove('t1', a));
    }],
    ['Remove everything', (v) => {
      const b = new Browser(v);
      b.create('t1');
      b.lock('t1');
      return count(b, () => b.removeEverything('t1'));
    }],
    ['Delete account, one of several', (v) => {
      if (today(v)) return null;
      const b = new Browser(v);
      const a = b.create('t1').project!;
      b.create('t2');
      return count(b, () => b.deleteAccount('t1', a));
    }],
    ['Delete account, the only one', (v) => {
      const { b, a } = withA(v);
      return count(b, () => b.deleteAccount('t1', a));
    }],
  ];

  test('no path costs more prompts than today but two looks: after 30 minutes away (R4), and in a second tab after a Lock', () => {
    const table = rows.map(([name, path]) => [name, path(AS_BUILT), path(DESIGN)]);
    expect(table).toEqual([
      ['Create an account, nothing held', 1, 1],
      ['Log in to a held account', 1, 1],
      ['Sign in, nothing held, the passkey holds a value', 1, 1],
      ['Sign in, nothing held, a founding passkey that holds nothing', 3, 3],
      ['The owner’s case, the Mac passkey holding its value (today: Remove first)', 1, 1],
      ['The owner’s case, the Mac passkey holding nothing (today: Remove first)', 3, 3],
      ['A new account in a browser that holds one (today: Remove first)', 1, 1],
      ['A passkey another device added to a held account, holding the value', 1, 1],
      ['The same passkey holding nothing: in with a passkey this browser knows', 1, 1],
      ['Restore a backup with nothing held, then in', 1, 1],
      ['Switch to another account held here', null, 1],
      ['Switch back, then the first write', null, 2],
      ['Two tabs on two accounts, each write', null, 1],
      ['Back after 40 minutes away, to look', 0, 1],
      ['Back after 40 minutes away, to publish', 2, 2],
      ['The first write after a reload', 2, 2],
      ['The first write after eight hours of work', 2, 2],
      ['A second tab on the account a Lock left, to look', 0, 1],
      ['A second tab on the account a Lock left, to publish', 2, 2],
      ['Publish while the read counts', 1, 1],
      ['Lock', 0, 0],
      ['Remove the open account, one of several', null, 0],
      ['Remove everything', 0, 0],
      ['Delete account, one of several', null, 1],
      ['Delete account, the only one', 1, 1],
    ]);
  });
});

describe('33, every invariant over random sequences', () => {
  const OPS = ['create', 'sign-in', 'unlock', 'switch', 'reload', 'activity', 'tick', 'wait', 'publish', 'race', 'ceremony', 'add-passkey', 'retire', 'remove', 'remove-everything', 'delete', 'restore', 'plant', 'spoof', 'flush', 'lock'] as const;

  /** One seeded run. With `seen`, every invariant broken at any step is collected and the run goes on; without it, the first throws. */
  function walk(v: Variant, seed: number, steps: number, seen?: Set<string>): Browser {
    let state = seed >>> 0;
    const rand = () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const pick = <T>(list: readonly T[]): T | undefined => (list.length === 0 ? undefined : list[Math.floor(rand() * list.length)]);
    const b = new Browser(v);
    const tabs = ['t1', 't2', 't3'];
    const files: File[] = [];
    passkeyFromTheMac(b);
    const bring = (tab: string, file: File) => (b.tab(tab).shown === null ? b.restore(tab, file) : b.restoreHere(tab, file));
    for (let i = 0; i < steps; i++) {
      const tab = pick(tabs)!;
      const shown = b.tab(tab).shown;
      const projects = [...b.accounts.keys()];
      const target = shown !== null && rand() < 0.7 ? shown : pick(projects);
      switch (pick(OPS)) {
        case 'create':
          b.create(tab);
          break;
        case 'sign-in': {
          const credential = pick([...b.passkeys.keys()]);
          if (credential) b.signIn(tab, credential);
          break;
        }
        case 'unlock':
          if (target) b.unlock(tab, target);
          break;
        case 'switch': {
          const project = pick(projects);
          if (project) b.switchTo(tab, project);
          break;
        }
        case 'reload':
          b.reload(tab);
          break;
        case 'activity':
          b.activity(tab);
          break;
        case 'tick':
          b.tick(tab);
          break;
        case 'wait':
          b.wait(Math.floor(rand() * 45 + 1) * MINUTE);
          break;
        case 'publish':
          if (shown) b.publish(tab);
          break;
        case 'race': {
          // A write armed here, a login in another tab, then the tap before or after that tab's news arrives.
          if (!shown) break;
          const armed = b.prepare(tab);
          const credential = pick([...b.passkeys.keys()]);
          if (credential) b.signIn(pick(tabs.filter((t) => t !== tab))!, credential);
          if (armed !== 'read-needed') b.tap(tab, armed, { heard: rand() < 0.5 });
          break;
        }
        case 'ceremony': {
          // A page script is handed a ceremony; something happens in this tab or another; then the person taps it.
          if (!target) break;
          const ceremony = b.handOut(tab, target, rand() < 0.5);
          const other = pick(projects);
          const r = rand();
          if (r < 0.4 && other) b.switchTo(tab, other);
          else if (r < 0.7) b.lock(pick(tabs)!);
          else if (other) b.signIn(pick(tabs)!, b.passkeyOf(other) ?? 'none');
          if (typeof ceremony !== 'string') b.commit(tab, ceremony);
          break;
        }
        case 'add-passkey':
          if (shown) b.addPasskey(tab);
          break;
        case 'retire': {
          const credential = pick(shown ? b.account(shown).active : []);
          if (shown && credential) b.retirePasskey(tab, credential);
          break;
        }
        case 'remove':
          if (target) {
            if (rand() < 0.5) files.push(b.backup(target));
            b.remove(tab, target);
          }
          break;
        case 'remove-everything':
          if (!shown && rand() < 0.3) b.removeEverything(tab);
          break;
        case 'delete':
          if (target) b.deleteAccount(tab, target);
          break;
        case 'restore': {
          if (target && rand() < 0.5) files.push(b.backup(target));
          const file = pick(files);
          if (file) bring(tab, file);
          break;
        }
        case 'plant': {
          const credential = pick([...b.passkeys.keys()]);
          if (credential) bring(tab, phantomOn(credential, `planted-${i}`));
          break;
        }
        case 'spoof': {
          const credential = pick([...b.passkeys.keys()]);
          if (credential) bring(tab, spoofOf(credential, `spoof-${i}`, `k:attacker-${i}`, rand() < 0.5));
          break;
        }
        case 'flush':
          b.flush(tab);
          break;
        case 'lock':
          b.lock(tab);
          break;
      }
      const broken = violations(b);
      if (seen) for (const name of broken) seen.add(name);
      else if (broken.length > 0) throw new Error(`seed ${seed}, step ${i}: ${broken.join(', ')}`);
    }
    return b;
  }

  /** Every invariant the walk breaks under `v`, at any step, over 400 seeded runs of 80 steps. */
  const finds = (v: Variant): string[] => {
    const seen = new Set<string>();
    for (let seed = 1; seed <= 400; seed++) walk(v, seed, 80, seen);
    return [...seen].sort();
  };

  test('DESIGN breaks none over 400 seeded runs of 80 steps', () => {
    for (let seed = 1; seed <= 400; seed++) walk(DESIGN, seed, 80);
  });

  test('the walk has teeth: it finds what each rule closes once the rule is taken away', () => {
    expect(finds(without({ queue: 'browser' }))).toEqual(['mixed-request']);
    expect(finds(without({ resolveHeldFirst: false }))).toEqual(['unlocked-by-inactive-key']);
    expect(finds(without({ keyBy: 'account' }))).toEqual(['wrong-key']);
    expect(finds(without({ unlockBy: 'publisher' }))).toEqual(['unlock-not-earned']);
    expect(finds(without({ proof: 'signature' }))).toEqual(['opened-by-foreign-passkey']);
    expect(finds(without({ bridge: 'dispatch' }))).toEqual(['prompt-for-hidden-account']);
    expect(finds(without({ lock: 'tab' }))).toEqual(['two-open-in-a-tab']);
    expect(finds(without({ idleLocks: false }))).toEqual(['open-while-idle']);
    expect(finds(without({ lastLock: false }))).toEqual(['open-while-idle']);
    // S1 matters once a file can commit an account by itself, which as designed it cannot.
    expect(finds(without({ s1: 'off', restore: 'gate' }))).toEqual(['shared-credential', 'shared-key']);
    expect(finds(without({ restore: 'gate', proof: 'credential', s1: 'key' }))).toContain('shared-credential');
    expect(finds(FIRST)).toEqual(['open-while-idle', 'opened-by-foreign-passkey', 'prompt-for-hidden-account', 'report-lost', 'shared-credential', 'signalled-foreign', 'two-open-in-a-tab', 'wrote-foreign-passkey']);
    expect(finds(AS_BUILT)).toEqual(expect.arrayContaining(['cross-account', 'mixed-request', 'shared-key', 'unlock-not-earned', 'unlocked-by-inactive-key']));
    // Each of these closes a sequence another rule also closes, so the walk reaches nothing without it alone. Each has its own test above.
    for (const change of [{ session: 'browser' }, { usage: 'page' }, { s1: 'off' }, { valueFirst: false }, { restore: 'gate' }, { restore: 'login-any-gate' }, { signal: 'named' }, { removeOne: false }] as const) expect(finds(without(change))).toEqual([]);
  });
});
