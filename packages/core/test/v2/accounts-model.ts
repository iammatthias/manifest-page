// A MODEL of several accounts in one browser (DESIGN 33), written before any product code so the
// design can be attacked. An account is one local project holding one publisher, its passkeys and its
// publications. The model holds what a browser keeps for each account (the session record, the key a
// tab holds in memory, the login flag, the per-passkey records, the usage queue, the time of the last
// activity) and what each passkey is and holds, and it counts prompts.
//
// NO CRYPTOGRAPHY. A passkey's public key is a name, and a signature "verifies" under a descriptor when
// the descriptor gives that credential id the passkey's own key. A user handle names the publisher its
// passkey founded, or nothing for a passkey added later (16 random bytes). A value is sealed "with" a
// credential's key by naming that credential. A file names a real passkey after its founding only with
// that passkey's key-accept proof, which no file can forge, so a planted file in this model names a
// real passkey as its founding key or gives the credential id another key. Nothing here is a passkey
// ceremony, a provider, a sync, a system sheet or a device.
//
// `Variant` switches each rule of DESIGN 33 on or off, so a test can show the bad sequence a rule
// closes: under DESIGN the sequence holds, and under the variant without that rule it breaks. `FIRST`
// is section 33 as design review 33 attacked it, read under ruling 3 (one login), and `AS_BUILT` is main.

export type Variant = {
  /** Where session records live: one per browser (MP2-223 as built) or one per account (33.2). */
  session: 'browser' | 'account';
  /** What a tab's memory finds a passkey key by: the session it was derived for (as built, kept by 33.2), or the account. */
  keyBy: 'session' | 'account';
  /** What a tab's login flag names: the publisher (as built) or the local account, a project id never reused (33.3). */
  unlockBy: 'publisher' | 'project';
  /** The usage queue: one per browser (as built) or one per account (33.8). */
  queue: 'browser' | 'account';
  /** L3. `page`: a report is queued at the signature, and a removal seals the page that ran it (as built). `account`: a report is queued with its write's commit, for an account the store holds (33.7). */
  usage: 'page' | 'account';
  /** S1: the store refuses an account that names a key another held account names: not at all, by key id (the first design), or by key id and by credential id (33.9, M1). */
  s1: 'off' | 'key' | 'both';
  /** The bridge's account scope: none (as built), checked in dispatch after a handed ceremony's prompt (the first design, M2), or before any prompt (33.6, 33.8). */
  bridge: 'open' | 'dispatch' | 'before-prompt';
  /** The gate: one account's Unlock (as built), or one login whatever the browser holds, the passkey picked deciding (ruling 3). */
  gate: 'one' | 'login';
  /** A login is matched to the held accounts before the sign-in path runs, and opens one only by a passkey active there after the merge (33.3). */
  resolveHeldFirst: boolean;
  /** What a login must show before it counts an account: that it names the credential id (the first design); also the signature under that account's key for the credential (M1); also, for a founding key, a user handle or a value naming that account (H1). */
  proof: 'credential' | 'signature' | 'handle';
  /** A passkey's own value decides which account a login opens before a backup does (H1). */
  valueFirst: boolean;
  /**
   * Where a backup adds an account: at once on a gate that holds none (as built), at once on any gate
   * (the first design), or nowhere by itself. `login`: on a gate that holds none it waits in the page,
   * for at most READ_AWAY_MS, for the next login there, which decides; a gate that holds accounts does
   * not offer it (33.4, H1). `login-any-gate`: the same wait, offered on every gate.
   */
  restore: 'empty-gate' | 'gate' | 'login' | 'login-any-gate';
  /** Which passkeys Delete account and a retirement ask the device to delete: every one the account names (as built), or only those this browser created for that account (33.7, H1). */
  signal: 'named' | 'made-here';
  /** `tab`: Lock ends every session record and this tab's logins, and a switch keeps the account left open in the page (as built, the first design). `account`: Lock locks the shown account in every tab and ends its session, and a switch is a Lock, then a login (ruling 1). */
  lock: 'tab' | 'account';
  /** A tab showing an account idle for READ_AWAY_MS goes to the gate at its next check (ruling 4). */
  idleLocks: boolean;
  /** The first tab that finds an account idle writes its last Lock, and every tab's check compares its own login with it, so a tab that slept through the limit cannot stay open on a login made before it (review 33b, N5). */
  lastLock: boolean;
  /** "Remove from this browser" and Delete account take one account (33.7). As built: everything. */
  removeOne: boolean;
};

/** The rules of DESIGN 33. */
export const DESIGN: Variant = {
  session: 'account',
  keyBy: 'session',
  unlockBy: 'project',
  queue: 'account',
  usage: 'account',
  s1: 'both',
  bridge: 'before-prompt',
  gate: 'login',
  resolveHeldFirst: true,
  proof: 'handle',
  valueFirst: true,
  restore: 'login',
  signal: 'made-here',
  lock: 'account',
  idleLocks: true,
  lastLock: true,
  removeOne: true,
};

/** Section 33 as design review 33 attacked it (45a7aa12, 0c386d2d), with ruling 3's one login in place of each account's Unlock. */
export const FIRST: Variant = { ...DESIGN, usage: 'page', s1: 'key', bridge: 'dispatch', proof: 'credential', valueFirst: false, restore: 'gate', signal: 'named', lock: 'tab', idleLocks: false, lastLock: false };

/** Studio as built on main (2026-11-25), which assumes one account per browser and so needs none of the rules. */
export const AS_BUILT: Variant = {
  session: 'browser',
  keyBy: 'session',
  unlockBy: 'publisher',
  queue: 'browser',
  usage: 'page',
  s1: 'off',
  bridge: 'open',
  gate: 'one',
  resolveHeldFirst: false,
  proof: 'signature',
  valueFirst: false,
  restore: 'empty-gate',
  signal: 'named',
  lock: 'tab',
  idleLocks: false,
  lastLock: false,
  removeOne: false,
};

/** DESIGN with one rule taken away or changed. */
export const without = (change: Partial<Variant>): Variant => ({ ...DESIGN, ...change });

export const READ_CAP_MS = 8 * 60 * 60_000;
export const READ_AWAY_MS = 30 * 60_000;
export const MAX_REPORTS = 3;
export const MINUTE = 60_000;

/** `founding`: the credential of its epoch-0 key. `keys`: the public key its history gives each credential id it names. `epoch`: how many key-history changes this browser holds. */
export type Account = { project: string; publisher: string; founding: string; active: string[]; retired: string[]; keys: Map<string, string>; epoch: number; addedAt: number; copy: 'current' | 'ahead' };
/** What a login can check an account or a file against. */
type Claim = Pick<Account, 'publisher' | 'founding' | 'keys'>;
/** `madeFor`: the account whose read made it. */
export type Session = { id: string; madeFor: string; credential: string; readAt: number; activeAt: number; awayFor: number };
type Key = { session: string; credential: string };
/** Where a tab's login came from: the step of the read, the local account it was for, whether its passkey was active there after the read, whether that passkey was made for another publisher (a fact of the world, not of any rule), and how many times that account had been locked before it (N5). */
type Earned = { step: number; project: string; activeAfter: boolean; foreign: boolean; locks: number };
/** `page`: counts reloads, so a ceremony handed out before one is void. `pending`: a backup chosen on the gate at `pendingAt`, waiting for the next login in this page. `sealed`: the page's usage queue is sealed (L3, as built). */
export type Tab = { shown: string | null; unlocked: Map<string, Earned>; keys: Map<string, Key>; page: number; pending: File | null; pendingAt: number; sealed: boolean };
/** What a passkey holds: the value of `publisher`, whose key history at `epoch` named `history` active, sealed with the key of `sealedWith`. */
export type Value = { publisher: string; history: string[]; epoch: number; sealedWith: string };
/** `key`: the public key it signs with. `handle`: the user handle its device returns, `founding:<publisher>` for the passkey that founded that publisher, null for one added later (a test may set another, as a device that returns a handle other than the one created would, 33.12). `madeFor`: the publisher it was made for, a fact of the world that no browser holds. */
export type Passkey = { credential: string; key: string; handle: string | null; foundedFor: string | null; madeFor: string | null; value: Value | null };
/** A prepared write: the stream is packed at the prepare, for one passkey, under one session. */
export type Armed = { project: string; publisher: string; history: string[]; epoch: number; credential: string; session: string };
/** `over`: the publisher whose value the write replaced on the passkey, or null for an empty passkey. `shown`: the account the tab showed at the prompt. */
export type Write = { project: string; publisher: string; credential: string; sealedWith: string; sessionMadeFor: string; over: string | null; shown: string | null; committed: boolean };
/** A prompt that signs and writes nothing (a handed ceremony with no write). */
export type Signature = { project: string; shown: string | null };
export type Signal = { credential: string; project: string; publisher: string };
export type Request = { step: number; publishers: string[] };
/** A backup: its publisher, its key history, and the key it gives each credential id (by default that passkey's own). */
export type File = { publisher: string; founding: string; active: string[]; retired: string[]; epoch: number; keys?: Record<string, string> };
/** A ceremony a page script was handed through the bridge, kept by the page until the person taps. */
export type Ceremony = { project: string; page: number; armed: Armed | null };
export type Refusal = 'ambiguous' | 'removed' | 'unvouched' | 'shared-key' | 'no-passkey' | 'inactive' | 'locked' | 'not-offered' | 'another-account';
export type Outcome = { prompts: number; refused?: Refusal; project?: string; file?: 'merged' | 'another-account' | 'expired'; departure?: 'asked' | 'manual' };
export type TapOutcome = 'committed' | 'session-changed' | 'read-needed' | 'keyless';

export class Browser {
  step = 0;
  now = 0;
  prompts = 0;
  readonly accounts = new Map<string, Account>();
  readonly sessions = new Map<string, Session>();
  /** Every per-passkey record (pin, capacity, verdict, last value, roaming, replaced), as one entry per credential naming the account that wrote it. */
  readonly local = new Map<string, string>();
  /** Which account this browser created each passkey for: a local record that no file carries (33.7). */
  readonly madeHere = new Map<string, string>();
  /** When each account last had trusted input in a tab of this browser, or a login (ruling 4). */
  readonly lastActive = new Map<string, number>();
  /** Each account's last Lock, as a count that only rises, so a clock set back cannot move it (N5). */
  readonly locks = new Map<string, number>();
  /** Accounts a login added and did not open (N1): none may stay held. */
  readonly unopened = new Set<string>();
  readonly queues = new Map<string, string[]>();
  readonly requests: Request[] = [];
  readonly removedAt = new Map<string, number>();
  readonly signals: Signal[] = [];
  readonly passkeys = new Map<string, Passkey>();
  readonly writes: Write[] = [];
  readonly signatures: Signature[] = [];
  readonly tabs = new Map<string, Tab>();
  /** Accounts a tab kept showing past the inactivity limit at a check (ruling 4). */
  readonly idleActs: string[] = [];
  /** Reports of a committed write for a held account that a sealed page dropped (L3). */
  lost = 0;
  private readonly sessionMade = new Map<string, string>();
  private serial = 0;

  constructor(readonly v: Variant = DESIGN) {}

  get signalled(): string[] {
    return this.signals.map((s) => s.credential);
  }

  // ---- What the browser holds ----

  tab(id: string): Tab {
    let tab = this.tabs.get(id);
    if (!tab) this.tabs.set(id, (tab = { shown: null, unlocked: new Map(), keys: new Map(), page: 0, pending: null, pendingAt: 0, sealed: false }));
    return tab;
  }
  account(project: string): Account {
    const found = this.accounts.get(project);
    if (!found) throw new Error(`no account ${project}`);
    return found;
  }
  byPublisher(publisher: string): Account | undefined {
    return [...this.accounts.values()].find((a) => a.publisher === publisher);
  }
  private scope = (project: string) => (this.v.session === 'account' ? project : 'browser');
  sessionFor(project: string): Session | undefined {
    return this.sessions.get(this.scope(project));
  }
  flagOf = (account: Account) => (this.v.unlockBy === 'project' ? account.project : account.publisher);
  isUnlocked(tabId: string, project: string): boolean {
    const account = this.accounts.get(project);
    return account !== undefined && this.tab(tabId).unlocked.has(this.flagOf(account));
  }
  counts(s: Session): boolean {
    const away = Math.max(s.awayFor, this.now - s.activeAt);
    return this.now >= s.readAt && this.now - s.readAt < READ_CAP_MS && away < READ_AWAY_MS;
  }
  private keyFor(tab: Tab, project: string, session: string): Key | undefined {
    return tab.keys.get(this.v.keyBy === 'session' ? session : project);
  }
  private queueKey = (project: string) => (this.v.queue === 'account' ? project : 'browser');
  private next = (prefix: string) => `${prefix}${++this.serial}`;
  private keyOfPasskey = (credential: string) => this.passkeys.get(credential)?.key ?? `k:${credential}`;
  private opened(credential: string): Value | null {
    const value = this.passkeys.get(credential)?.value ?? null;
    return value && value.sealedWith === credential ? value : null;
  }
  passkeyOf(project: string): string | undefined {
    return this.account(project).active.find((c) => this.passkeys.has(c));
  }

  /** Every account this browser names `credential` in, active or retired, by credential id. */
  naming(credential: string): Account[] {
    return [...this.accounts.values()].filter((a) => a.keys.has(credential));
  }

  /** S1 (33.9): whether a history naming `credentials` clashes with another held account, by key id and, as designed, by credential id. */
  private clashes(credentials: readonly string[], keyOf: (c: string) => string, except?: Account): boolean {
    if (this.v.s1 === 'off') return false;
    const others = [...this.accounts.values()].filter((a) => a !== except);
    return credentials.some((c) => others.some((a) => [...a.keys.values()].includes(keyOf(c)) || (this.v.s1 === 'both' && a.keys.has(c))));
  }

  /** The store's commit of a new account, its whole history in one transaction: refused when it clashes with another account here (S1, L4). */
  private add(file: File): Account | Refusal {
    const keyOf = (c: string) => file.keys?.[c] ?? this.keyOfPasskey(c);
    const named = [...new Set([...file.active, ...file.retired])];
    if (this.clashes(named, keyOf)) return 'shared-key';
    const account: Account = {
      project: this.next('project-'),
      publisher: file.publisher,
      founding: file.founding,
      active: [...file.active],
      retired: [...file.retired],
      keys: new Map(named.map((c) => [c, keyOf(c)])),
      epoch: file.epoch,
      addedAt: this.step,
      copy: 'current',
    };
    this.accounts.set(account.project, account);
    return account;
  }

  /** Takes a longer key history into an account: every key it leaves out is retired. */
  private take(account: Account, history: readonly string[], epoch: number, keys?: Record<string, string>): void {
    account.retired = [...new Set([...account.retired, ...account.active.filter((c) => !history.includes(c))])];
    account.active = [...history];
    for (const c of history) if (!account.keys.has(c)) account.keys.set(c, keys?.[c] ?? this.keyOfPasskey(c));
    account.epoch = epoch;
  }

  /**
   * Whether a login with `credential` proves `claim` under `rule` (33.3). `handle` is the full rule: the
   * signature verifies under the key the claim gives the credential id, and a founding key also shows a
   * user handle or a value that names the claim.
   */
  private proves(claim: Claim, credential: string, value: Value | null, rule: Variant['proof']): boolean {
    const passkey = this.passkeys.get(credential);
    if (!passkey || !claim.keys.has(credential)) return false;
    if (rule === 'credential') return true;
    if (claim.keys.get(credential) !== passkey.key) return false;
    if (rule === 'signature' || claim.founding !== credential) return true;
    return passkey.handle === `founding:${claim.publisher}` || value?.publisher === claim.publisher;
  }

  // ---- The passkeys (the world outside the browser) ----

  /** A passkey on this device: made here, or made on another device and synced. */
  passkey(credential: string, foundedFor: string | null, value: Value | null = null, madeFor: string | null = foundedFor): Passkey {
    const made: Passkey = { credential, key: `k:${credential}`, handle: foundedFor === null ? null : `founding:${foundedFor}`, foundedFor, madeFor, value };
    this.passkeys.set(credential, made);
    return made;
  }

  // ---- One read: the session, the key, the merge, the login ----

  /**
   * A read of `credential` for `account` in a tab. The merge runs first. A login opens the account only
   * by a passkey active in the history held after it (as designed); only then is the session replaced
   * whole, the key held, the per-passkey records written and the tab shown in that account (L6).
   */
  private read(tabId: string, account: Account, credential: string, kind: 'login' | 'write'): boolean {
    const tab = this.tab(tabId);
    const value = this.opened(credential);
    // Judged under the history this browser holds: another publisher's value is refused, and the copy is `ahead`.
    if (value && value.publisher !== account.publisher) account.copy = 'ahead';
    // A longer history is taken only when it names the passkey that was read active (29.5), and never when it clashes with another account here (S1): the copy is then `ahead`.
    if (value && value.publisher === account.publisher && value.epoch > account.epoch && value.history.includes(credential)) {
      if (this.clashes(value.history, this.keyOfPasskey, account)) account.copy = 'ahead';
      else this.take(account, value.history, value.epoch);
    }
    const activeAfter = account.active.includes(credential);
    // As built, the tab is marked whatever the merge answered, and the read's records are written before it.
    if (this.v.resolveHeldFirst && !activeAfter) return false;
    const session: Session = { id: this.next('session-'), madeFor: account.project, credential, readAt: this.now, activeAt: this.now, awayFor: 0 };
    this.sessionMade.set(session.id, account.project);
    this.sessions.set(this.scope(account.project), session);
    tab.keys.set(this.v.keyBy === 'session' ? session.id : account.project, { session: session.id, credential });
    this.local.set(credential, account.project);
    if (kind === 'login' && this.v.lock === 'account') tab.unlocked.clear();
    tab.unlocked.set(this.flagOf(account), { step: this.step, project: account.project, activeAfter, foreign: (this.passkeys.get(credential)?.madeFor ?? account.publisher) !== account.publisher, locks: this.locks.get(account.project) ?? 0 });
    tab.shown = account.project;
    this.lastActive.set(account.project, this.now);
    return true;
  }

  // ---- The gate ----

  /** What a locked tab's gate offers. As built, one account's Unlock. As designed, one login, whatever the browser holds, and no account's name or mark (rulings 2 and 3). */
  gateOffers(): string[] {
    if (this.accounts.size === 0) return ['create', 'sign-in', 'restore'];
    if (this.v.gate === 'one') return [`unlock:${[...this.accounts.keys()][0]}`, 'remove'];
    return this.v.restore === 'login' ? ['sign-in', 'create', 'remove-everything'] : ['sign-in', 'create', 'restore', 'remove-everything'];
  }

  /** "Create a passkey": one prompt. The creation's key is the read key (Chromium, 32.21), so the session starts here. From inside an account it is a Lock first (ruling 1). */
  create(tabId: string): Outcome {
    this.step++;
    const tab = this.tab(tabId);
    if (this.v.lock === 'account' && tab.shown !== null) this.lockTab(tab);
    // A backup waiting on this gate goes: the gate will hold an account, where Restore is not offered (N6).
    tab.pending = null;
    const credential = this.next('key-');
    const publisher = `publisher-of-${credential}`;
    this.passkey(credential, publisher);
    this.prompts++;
    const added = this.add({ publisher, founding: credential, active: [credential], retired: [], epoch: 0 });
    if (typeof added === 'string') return { prompts: 1, refused: added };
    this.madeHere.set(credential, added.project);
    this.read(tabId, added, credential, 'login');
    return { prompts: 1, project: added.project };
  }

  /** As built: the locked gate's Unlock, one read whose request names that account's active keys. As designed there is none (ruling 3). */
  unlock(tabId: string, project: string, credential?: string): Outcome {
    this.step++;
    if (this.v.gate !== 'one') return { prompts: 0, refused: 'not-offered' };
    return this.readFor(tabId, project, credential, 'login');
  }

  /** A read whose request names one account's active keys: the as-built Unlock, and the read in front of a write. The possession check verifies the signature under the key that answered. */
  private readFor(tabId: string, project: string, credential: string | undefined, kind: 'login' | 'write'): Outcome {
    const account = this.account(project);
    const picked = credential ?? account.active.find((c) => this.passkeys.has(c));
    if (picked === undefined || !account.active.includes(picked) || !this.passkeys.has(picked)) return { prompts: 0, refused: 'no-passkey' };
    this.prompts++;
    if (!this.proves(account, picked, this.opened(picked), 'signature')) return { prompts: 1, refused: 'unvouched' };
    return this.read(tabId, account, picked, kind) ? { prompts: 1, project } : { prompts: 1, refused: 'inactive' };
  }

  /**
   * The login: one discovery read, any passkey of the site, and the passkey that answered decides
   * (33.3). As designed: a held account it proves; else its own value; else a backup chosen on this
   * gate that it proves; else recovery from a founding handle. As built, the path assumes nothing is
   * held: a value of a held publisher lands in that publisher's project, whatever the merge said.
   */
  signIn(tabId: string, credential: string): Outcome {
    this.step++;
    const tab = this.tab(tabId);
    const passkey = this.passkeys.get(credential);
    if (!passkey) return { prompts: 0, refused: 'no-passkey' };
    this.prompts++;
    // A backup chosen on this gate waits for the login that opens an account, for at most READ_AWAY_MS. One that waited longer is not restored, and the gate says so; a refused login leaves it waiting (N6).
    const expired = tab.pending !== null && this.now - tab.pendingAt >= READ_AWAY_MS;
    if (expired) tab.pending = null;
    const out = this.resolve(tabId, passkey);
    if (out.project !== undefined) tab.pending = null;
    return expired ? { ...out, file: 'expired' } : out;
  }

  private resolve(tabId: string, passkey: Passkey): Outcome {
    const { credential } = passkey;
    const value = this.opened(credential);
    const pending = this.tab(tabId).pending;
    const opened = (account: Account, prompts = 1, added = false): Outcome => {
      if (this.read(tabId, account, credential, 'login')) return { prompts, project: account.project, ...this.mergeFile(account, pending) };
      if (added) this.unopened.add(account.project);
      return { prompts, refused: 'inactive' };
    };
    if (this.v.resolveHeldFirst) {
      const naming = this.naming(credential).filter((a) => this.proves(a, credential, value, this.v.proof));
      const holders = naming.filter((a) => a.active.includes(credential));
      if (holders.length > 1) return { prompts: 1, refused: 'ambiguous' };
      if (holders.length === 1) return opened(holders[0]!);
      if (naming.length > 0) return { prompts: 1, refused: 'removed' };
    }
    const fromValue = (): Outcome | null => {
      if (!value) return null;
      const held = this.byPublisher(value.publisher);
      if (held) {
        // As designed: a passkey this browser does not name joins a held account only through a longer history that names it.
        if (this.v.resolveHeldFirst && !(value.epoch > held.epoch && value.history.includes(credential))) return { prompts: 1, refused: 'unvouched' };
        return opened(held);
      }
      // N1: a publisher not held is added only when its history names this passkey active, as the sign-in path does today.
      if (this.v.resolveHeldFirst && !value.history.includes(credential)) return { prompts: 1, refused: 'unvouched' };
      const founding = value.history.find((c) => this.passkeys.get(c)?.foundedFor === value.publisher) ?? `founding-of-${value.publisher}`;
      const added = this.add({ publisher: value.publisher, founding, active: value.history, retired: [], epoch: value.epoch });
      return typeof added === 'string' ? { prompts: 1, refused: added } : opened(added, 1, true);
    };
    const fromFile = (): Outcome | null => {
      if (!this.waits() || !pending || !pending.active.includes(credential) || this.byPublisher(pending.publisher)) return null;
      const keys = new Map([...pending.active, ...pending.retired].map((c) => [c, pending.keys?.[c] ?? this.keyOfPasskey(c)]));
      if (!this.proves({ publisher: pending.publisher, founding: pending.founding, keys }, credential, value, this.v.proof)) return null;
      const added = this.add(pending);
      return typeof added === 'string' ? { prompts: 1, refused: added } : opened(added, 1, true);
    };
    for (const step of this.v.valueFirst ? [fromValue, fromFile] : [fromFile, fromValue]) {
      const out = step();
      if (out) return out;
    }
    // No value of ours: recovery from the user handle the device returned, two more prompts, an account founded on this passkey.
    const founded = passkey.handle?.startsWith('founding:') ? passkey.handle.slice('founding:'.length) : null;
    if (!value && founded !== null) {
      const held = this.byPublisher(founded);
      if (held) return opened(held);
      this.prompts += 2;
      const added = this.add({ publisher: founded, founding: credential, active: [credential], retired: [], epoch: 0 });
      return typeof added === 'string' ? { prompts: 3, refused: added } : opened(added, 3, true);
    }
    return { prompts: 1, refused: 'unvouched' };
  }

  /** A backup into the account a login opened: merged when it is that account's (a longer history taken), refused when it is another's. */
  private mergeFile(account: Account, file: File | null): Pick<Outcome, 'file'> {
    if (!file) return {};
    if (file.publisher !== account.publisher) return { file: 'another-account' };
    const keyOf = (c: string) => file.keys?.[c] ?? this.keyOfPasskey(c);
    if (file.epoch > account.epoch && !this.clashes([...file.active, ...file.retired], keyOf, account)) this.take(account, file.active, file.epoch, file.keys);
    return { file: 'merged' };
  }

  /**
   * "Restore a backup" on the gate: no prompt. As designed it is offered only on a gate that holds no
   * account, and it adds nothing: the file waits in this page for the next login, which decides the
   * account. As built only on a gate that holds nothing, and in the first design on any gate, it adds a
   * locked account at once.
   */
  restore(tabId: string, file: File): Outcome {
    this.step++;
    const tab = this.tab(tabId);
    if (tab.shown !== null) throw new Error('restore on the gate only; restoreHere in an account');
    if (this.waits()) {
      // A file of a held account's publisher, chosen at its locked gate, would merge at its owner's next login, chosen by whoever held the device.
      if (this.v.restore === 'login' && this.accounts.size > 0) return { prompts: 0, refused: 'not-offered' };
      tab.pending = file;
      tab.pendingAt = this.now;
      return { prompts: 0 };
    }
    if (this.v.restore === 'empty-gate' && this.accounts.size > 0) return { prompts: 0, refused: 'not-offered' };
    const held = this.byPublisher(file.publisher);
    if (held) return { prompts: 0, project: held.project, ...this.mergeFile(held, file) };
    const added = this.add(file);
    return typeof added === 'string' ? { prompts: 0, refused: added } : { prompts: 0, project: added.project };
  }

  /** "Restore" in the account menu: no prompt. The open account's own backup merges; as designed another account's is refused. */
  restoreHere(tabId: string, file: File): Outcome {
    this.step++;
    const shown = this.tab(tabId).shown;
    if (shown === null) throw new Error('locked');
    const account = this.account(shown);
    if (file.publisher === account.publisher) return { prompts: 0, project: shown, ...this.mergeFile(account, file) };
    if (this.waits()) return { prompts: 0, refused: 'another-account' };
    const added = this.add(file);
    return typeof added === 'string' ? { prompts: 0, refused: added } : { prompts: 0, project: added.project };
  }

  // ---- Lock, switching, reloading, presence ----

  /** A reload of `tab` into the gate: the page's memory goes (keys, handed ceremonies, a chosen backup) and, as designed, the tab's one login. */
  private toGate(tab: Tab): void {
    tab.unlocked.clear();
    tab.keys.clear();
    tab.shown = null;
    tab.page++;
    tab.pending = null;
    tab.sealed = false;
  }

  /** Lock in `tab`. As designed (ruling 1): the account it shows is locked in every tab that shows it, and its session ends. As built: every session record ends, and this tab forgets its logins. */
  private lockTab(tab: Tab): void {
    const shown = tab.shown;
    if (this.v.lock === 'account' && shown !== null) {
      this.lockCount(shown);
      for (const [scope, s] of this.sessions) if (s.madeFor === shown) this.sessions.delete(scope);
      for (const other of this.tabs.values()) if (other.shown === shown) this.toGate(other);
    } else if (this.v.lock === 'tab') this.sessions.clear();
    this.toGate(tab);
  }

  lock(tabId: string): void {
    this.step++;
    this.lockTab(this.tab(tabId));
  }

  /** The account menu's switch. As designed it is a Lock, then a login with a passkey of the other account (ruling 1). In the first design, in the page, at no prompt where this tab logged in already. */
  switchTo(tabId: string, project: string): Outcome {
    const tab = this.tab(tabId);
    const credential = this.passkeyOf(project);
    if (this.v.lock === 'account') {
      this.step++;
      this.lockTab(tab);
      return credential === undefined ? { prompts: 0, refused: 'no-passkey' } : this.signIn(tabId, credential);
    }
    if (!this.isUnlocked(tabId, project)) {
      if (this.v.gate === 'one') return this.unlock(tabId, project);
      return credential === undefined ? { prompts: 0, refused: 'no-passkey' } : this.signIn(tabId, credential);
    }
    this.step++;
    tab.shown = project;
    return { prompts: 0, project };
  }

  /** A reload, or a tab the phone discarded: the page's memory goes; the login flags stay (sessionStorage), and the tab shows the account its flag names. */
  reload(tabId: string): void {
    this.step++;
    const tab = this.tab(tabId);
    tab.keys.clear();
    tab.page++;
    tab.pending = null;
    tab.sealed = false;
    const flagged = [...this.accounts.values()].find((a) => tab.unlocked.has(this.flagOf(a)));
    tab.shown = tab.shown !== null && this.isUnlocked(tabId, tab.shown) ? tab.shown : (flagged?.project ?? null);
    this.checkIdle(tab);
  }

  private waits = () => this.v.restore === 'login' || this.v.restore === 'login-any-gate';

  private idle(project: string): boolean {
    return this.now - (this.lastActive.get(project) ?? Number.NEGATIVE_INFINITY) >= READ_AWAY_MS;
  }

  private lockCount(project: string): void {
    this.locks.set(project, (this.locks.get(project) ?? 0) + 1);
  }

  /**
   * Ruling 4's check, run at every trusted input, every return to the tab and a timer: a tab showing an
   * account idle for READ_AWAY_MS goes to the gate, and as designed writes that account's last Lock; a
   * tab whose login is older than that account's last Lock goes too (N5). Returns whether it went.
   */
  private checkIdle(tab: Tab): boolean {
    const shown = tab.shown;
    const account = shown === null ? undefined : this.accounts.get(shown);
    if (shown === null || !account) return false;
    const idle = this.idle(shown);
    const earned = tab.unlocked.get(this.flagOf(account));
    const stale = earned !== undefined && earned.locks < (this.locks.get(shown) ?? 0);
    if (!idle && !stale) return false;
    if (this.v.idleLocks && (idle || this.v.lastLock)) {
      if (idle) this.lockCount(shown);
      this.toGate(tab);
      return true;
    }
    this.idleActs.push(shown);
    return false;
  }

  /** The timer, or a return to the tab. */
  tick(tabId: string): void {
    this.checkIdle(this.tab(tabId));
  }

  /** Trusted input in a tab moves the account it shows: its last activity, and its session at most once a minute. A gap past the away limit ends that session. */
  activity(tabId: string): void {
    const tab = this.tab(tabId);
    if (this.checkIdle(tab) || tab.shown === null) return;
    const shown = tab.shown;
    this.lastActive.set(shown, this.now);
    const s = this.sessionFor(shown);
    if (!s) return;
    if (!this.counts(s)) return void this.sessions.delete(this.scope(shown));
    if (this.now - s.activeAt < MINUTE) return;
    s.awayFor = Math.max(s.awayFor, this.now - s.activeAt);
    s.activeAt = this.now;
  }

  wait(ms: number): void {
    this.now += ms;
  }

  // ---- Writing ----

  /** Core's prepare: only under the account's session, for a passkey active there, while the read counts and this tab holds the key. Nothing over bytes it could not take (`ahead`). */
  prepare(tabId: string, project: string | null = this.tab(tabId).shown): Armed | 'read-needed' {
    const tab = this.tab(tabId);
    if (project === null) throw new Error('locked');
    const account = this.account(project);
    const s = this.sessionFor(account.project);
    if (!s || !account.active.includes(s.credential) || !this.counts(s) || !this.keyFor(tab, account.project, s.id) || account.copy === 'ahead') return 'read-needed';
    return { project: account.project, publisher: account.publisher, history: [...account.active], epoch: account.epoch, credential: s.credential, session: s.id };
  }

  private enqueue(project: string, publisher: string): void {
    const q = this.queueKey(project);
    this.queues.set(q, [...(this.queues.get(q) ?? []), publisher]);
  }

  /**
   * The tap: the check against the tab's mirror, the seal with the key the tab holds, the prompt that
   * writes, then core's commit, which asks for the session again. `heard` false: another tab's change
   * has not reached this tab yet (the BroadcastChannel latency of build review 32's L3), so the tab
   * still shows what it showed when the write was armed.
   */
  tap(tabId: string, armed: Armed, { heard = true }: { heard?: boolean } = {}): TapOutcome {
    this.step++;
    const tab = this.tab(tabId);
    const s = this.sessionFor(armed.project);
    if (heard && (!s || s.id !== armed.session || !this.counts(s) || !this.accounts.has(armed.project))) return 'read-needed';
    const key = this.keyFor(tab, armed.project, armed.session);
    if (!key) return 'keyless';
    this.prompts++;
    const shown = heard ? tab.shown : armed.project;
    if (shown === armed.project) this.lastActive.set(armed.project, this.now);
    const passkey = this.passkeys.get(armed.credential)!;
    const over = passkey.value?.publisher ?? null;
    passkey.value = { publisher: armed.publisher, history: armed.history, epoch: armed.epoch, sealedWith: key.credential };
    const committed = this.sessionFor(armed.project)?.id === armed.session && this.accounts.has(armed.project);
    this.writes.push({ project: armed.project, publisher: armed.publisher, credential: armed.credential, sealedWith: key.credential, sessionMadeFor: this.sessionMade.get(armed.session) ?? '?', over, shown, committed });
    // L3. As built, the report is queued at the signature from any page not sealed. As designed, with the commit, which holds only for an account the store holds.
    if (this.v.usage === 'page') {
      if (!tab.sealed) this.enqueue(armed.project, armed.publisher);
      else if (committed) this.lost++;
    } else if (committed) this.enqueue(armed.project, armed.publisher);
    if (!committed) {
      // A write whose commit was refused ends the session (32.8): the next tap reads the passkey back.
      for (const [scope, held] of this.sessions) if (held.id === armed.session) this.sessions.delete(scope);
      return 'session-changed';
    }
    return 'committed';
  }

  /** Publish from one tap: the inactivity check, the read the prepare asks for first (its request names the account's keys), chained from the same tap, then the write. */
  publish(tabId: string, credential?: string): Outcome {
    const before = this.prompts;
    const tab = this.tab(tabId);
    if (this.checkIdle(tab) || tab.shown === null) return { prompts: 0, refused: 'locked' };
    let armed = this.prepare(tabId);
    if (armed === 'read-needed') {
      const account = this.account(tab.shown);
      const last = this.sessionFor(account.project)?.credential;
      const read = this.readFor(tabId, account.project, credential ?? (last !== undefined && account.active.includes(last) ? last : undefined), 'write');
      if (read.refused) return { prompts: this.prompts - before, refused: read.refused };
      armed = this.prepare(tabId);
      if (armed === 'read-needed') return { prompts: this.prompts - before, refused: 'inactive' };
    }
    const tapped = this.tap(tabId, armed);
    return tapped === 'committed' ? { prompts: this.prompts - before, project: armed.project } : { prompts: this.prompts - before, refused: 'inactive' };
  }

  /** Adding a passkey (as built): four prompts. The creation's key starts the session on the new passkey. */
  addPasskey(tabId: string): Outcome {
    this.step++;
    const account = this.account(this.tab(tabId).shown!);
    const credential = this.next('key-');
    this.passkey(credential, null, null, account.publisher);
    account.active = [...account.active, credential];
    account.keys.set(credential, this.keyOfPasskey(credential));
    account.epoch++;
    this.madeHere.set(credential, account.project);
    this.prompts += 4;
    this.read(tabId, account, credential, 'write');
    return { prompts: 4, project: account.project };
  }

  /** Which passkeys of `account` this browser may ask the device to delete (33.7). */
  private mayAsk(account: Account, credential: string): boolean {
    return this.v.signal === 'named' || this.madeHere.get(credential) === account.project;
  }

  /** Retiring a passkey (as built): one prompt by a passkey that stays. Its stored value stays on it. The device is asked to delete it when this browser may ask. */
  retirePasskey(tabId: string, credential: string): Outcome {
    this.step++;
    const account = this.account(this.tab(tabId).shown!);
    if (account.active.length < 2 || !account.active.includes(credential)) return { prompts: 0, refused: 'inactive' };
    account.active = account.active.filter((c) => c !== credential);
    account.retired = [...account.retired, credential];
    account.epoch++;
    for (const [scope, s] of this.sessions) if (s.credential === credential && s.madeFor === account.project) this.sessions.delete(scope);
    this.prompts++;
    if (this.mayAsk(account, credential)) this.signals.push({ credential, project: account.project, publisher: account.publisher });
    return { prompts: 1, project: account.project };
  }

  // ---- A page script, through the bridge ----

  /** A page script's request through the bridge, naming a project. As designed, the shown one only; any other is answered as missing. */
  bridge(tabId: string, project: string): 'ok' | 'not-found' | 'locked' {
    const tab = this.tab(tabId);
    if (this.checkIdle(tab) || tab.shown === null) return 'locked';
    if (!this.accounts.has(project)) return 'not-found';
    if (this.v.bridge !== 'open' && project !== tab.shown) return 'not-found';
    return 'ok';
  }

  /** A ceremony a page script asks for: a write prepared for `project`, or a signature alone. The page keeps it until the person taps. */
  handOut(tabId: string, project: string, write = true): Ceremony | 'not-found' | 'locked' | 'read-needed' {
    const answer = this.bridge(tabId, project);
    if (answer !== 'ok') return answer;
    const page = this.tab(tabId).page;
    if (!write) return { project, page, armed: null };
    const armed = this.prepare(tabId, project);
    return armed === 'read-needed' ? armed : { project, page, armed };
  }

  /** The person taps a handed ceremony's button. A reload has emptied the page's ceremonies. As designed the account check runs before any prompt; in the first design, in dispatch, after it (M2). */
  commit(tabId: string, ceremony: Ceremony): 'void' | 'not-found' | 'signed' | TapOutcome {
    this.step++;
    const tab = this.tab(tabId);
    if (ceremony.page !== tab.page || this.checkIdle(tab)) return 'void';
    const here = tab.shown === ceremony.project && this.accounts.has(ceremony.project);
    if (this.v.bridge === 'before-prompt' && !here) return 'not-found';
    let out: 'signed' | TapOutcome = 'signed';
    if (ceremony.armed) out = this.tap(tabId, ceremony.armed);
    else {
      this.prompts++;
      this.signatures.push({ project: ceremony.project, shown: tab.shown });
    }
    return this.v.bridge === 'dispatch' && !here ? 'not-found' : out;
  }

  // ---- Leaving ----

  /**
   * "Remove from this browser" in `tabId`: no prompt. As designed, from the account menu, the account
   * the tab is logged into (M3), and the tab reloads into the gate. The last one takes everything. As
   * built, everything. A tab can clear only its own sessionStorage, so the login flags other tabs hold
   * stay; those tabs hear the store's change and show the gate.
   */
  remove(tabId: string, project: string): Outcome {
    this.step++;
    const tab = this.tab(tabId);
    if (this.v.gate === 'login' && tab.shown !== project) return { prompts: 0, refused: 'not-offered' };
    if (!this.v.removeOne || this.accounts.size === 1) return this.removeEverything(tabId);
    const account = this.account(project);
    this.accounts.delete(project);
    for (const [scope, s] of this.sessions) if (s.madeFor === project) this.sessions.delete(scope);
    // Every per-passkey record that no remaining account names goes: the account's passkeys, active and retired, and any abandoned creation.
    for (const c of [...this.local.keys()]) if (this.naming(c).length === 0) this.local.delete(c);
    this.queues.delete(this.queueKey(project));
    this.removedAt.set(account.publisher, this.step);
    if (this.v.lock === 'account') this.toGate(tab);
    else {
      tab.unlocked.delete(this.flagOf(account));
      // L3: the page lives on, and as built its usage queue is sealed as a whole.
      if (this.v.usage === 'page') tab.sealed = true;
    }
    for (const other of this.tabs.values()) if (other.shown === project) other.shown = null;
    return { prompts: 0 };
  }

  /** "Remove everything from this browser", the gate's one removal (as designed), and the last account's. */
  removeEverything(tabId: string): Outcome {
    this.step++;
    for (const a of this.accounts.values()) this.removedAt.set(a.publisher, this.step);
    this.accounts.clear();
    this.sessions.clear();
    this.local.clear();
    this.queues.clear();
    this.tab(tabId).unlocked.clear();
    for (const tab of this.tabs.values()) {
      tab.keys.clear();
      tab.shown = null;
    }
    this.tab(tabId).page++;
    return { prompts: 0 };
  }

  /** Delete account: one prompt (the account close, which also reads). Its report goes alone, its own queue is sent, then it is removed and the device is asked to delete the passkeys this browser may ask about. */
  deleteAccount(tabId: string, project: string): Outcome {
    this.step++;
    const tab = this.tab(tabId);
    if (this.v.gate === 'login' && tab.shown !== project) return { prompts: 0, refused: 'not-offered' };
    const account = this.account(project);
    this.prompts++;
    this.requests.push({ step: this.step, publishers: [account.publisher] });
    this.flushQueue(this.queueKey(project));
    const named = [...new Set([...account.active, ...account.retired])];
    const asked = named.filter((c) => this.mayAsk(account, c));
    this.signals.push(...asked.map((credential) => ({ credential, project, publisher: account.publisher })));
    this.remove(tabId, project);
    tab.shown = null;
    // "Your device was asked to delete the passkey" only when every passkey of the account was asked; else the line that sends the person to the device's settings.
    return { prompts: 1, departure: asked.length > 0 && asked.length === named.length ? 'asked' : 'manual' };
  }

  // ---- What leaves the browser ----

  /** After a login: the reports waiting are sent, MAX_REPORTS to a request. As designed, the shown account's only. */
  flush(tabId: string): void {
    this.step++;
    const tab = this.tab(tabId);
    if (this.checkIdle(tab) || tab.shown === null) return;
    this.flushQueue(this.queueKey(tab.shown));
  }
  private flushQueue(key: string): void {
    const queue = this.queues.get(key) ?? [];
    for (let i = 0; i < queue.length; i += MAX_REPORTS) this.requests.push({ step: this.step, publishers: [...new Set(queue.slice(i, i + MAX_REPORTS))] });
    this.queues.delete(key);
  }

  /** A backup of an account as it stands: its publisher, its key history and the keys it gives each credential. */
  backup(project: string): File {
    const a = this.account(project);
    return { publisher: a.publisher, founding: a.founding, active: [...a.active], retired: [...a.retired], epoch: a.epoch, keys: Object.fromEntries(a.keys) };
  }
}

/**
 * Every invariant of DESIGN 33 that must hold in any state, as the names of the ones broken. A test
 * runs it after each step.
 *
 * - `wrong-key`: a value was sealed with another passkey's key, so every reader refuses it.
 * - `cross-account`: a write for one account went under a session another account's read made.
 * - `overwrote-another-account`: a write replaced another publisher's value on a passkey.
 * - `wrote-foreign-passkey`: an account wrote its value onto a passkey made for another publisher (H1 b).
 * - `prompt-for-hidden-account`: a prompt was made for an account the tab did not show (M2).
 * - `unlock-not-earned`: a tab shows an account its flag was not earned for (another local account, or one added since).
 * - `unlocked-by-inactive-key`: a tab shows an account through a read of a passkey not active there.
 * - `opened-by-foreign-passkey`: a tab shows an account through a read of a passkey made for another publisher (H1, M1).
 * - `held-unopened`: the browser holds an account a login added and did not open (review 33b, N1).
 * - `two-open-in-a-tab`: a tab holds logins to two held accounts (ruling 1).
 * - `open-while-idle`: a tab kept showing an account idle past the limit at a check (ruling 4).
 * - `shared-key`: two accounts here name one key id. `shared-credential`: two name one credential id (M1).
 * - `signalled-foreign`: the device was asked to delete a passkey made for another publisher (H1 a).
 * - `mixed-request`: one usage request carried two accounts' reports.
 * - `sent-after-removal`: a report of a removed account left the browser after its removal.
 * - `report-lost`: a sealed page dropped the report of a held account's committed write (L3).
 * - `stray-queue`: a usage queue is kept for an account the browser no longer holds (L3).
 */
export function violations(b: Browser): string[] {
  const found = new Set<string>();
  for (const w of b.writes) {
    if (w.sealedWith !== w.credential) found.add('wrong-key');
    if (w.sessionMadeFor !== w.project) found.add('cross-account');
    if (w.over !== null && w.over !== w.publisher) found.add('overwrote-another-account');
    const madeFor = b.passkeys.get(w.credential)?.madeFor ?? null;
    if (madeFor !== null && madeFor !== w.publisher) found.add('wrote-foreign-passkey');
    if (w.shown !== w.project) found.add('prompt-for-hidden-account');
  }
  for (const s of b.signatures) if (s.shown !== s.project) found.add('prompt-for-hidden-account');
  for (const tab of b.tabs.values()) {
    if ([...b.accounts.values()].filter((a) => tab.unlocked.has(b.flagOf(a))).length > 1) found.add('two-open-in-a-tab');
    const account = tab.shown === null ? undefined : b.accounts.get(tab.shown);
    if (!account) continue;
    const earned = tab.unlocked.get(b.flagOf(account));
    if (!earned || earned.project !== account.project || earned.step < account.addedAt) found.add('unlock-not-earned');
    else if (!earned.activeAfter) found.add('unlocked-by-inactive-key');
    else if (earned.foreign) found.add('opened-by-foreign-passkey');
  }
  if (b.idleActs.length > 0) found.add('open-while-idle');
  for (const project of b.unopened) if (b.accounts.has(project)) found.add('held-unopened');
  const keys = new Map<string, number>();
  const credentials = new Map<string, number>();
  for (const a of b.accounts.values()) {
    for (const k of new Set(a.keys.values())) keys.set(k, (keys.get(k) ?? 0) + 1);
    for (const c of a.keys.keys()) credentials.set(c, (credentials.get(c) ?? 0) + 1);
  }
  if ([...keys.values()].some((n) => n > 1)) found.add('shared-key');
  if ([...credentials.values()].some((n) => n > 1)) found.add('shared-credential');
  for (const s of b.signals) {
    const madeFor = b.passkeys.get(s.credential)?.madeFor ?? null;
    if (madeFor !== null && madeFor !== s.publisher) found.add('signalled-foreign');
  }
  for (const r of b.requests) {
    if (r.publishers.length > 1) found.add('mixed-request');
    for (const p of r.publishers) {
      const at = b.removedAt.get(p);
      if (at !== undefined && r.step > at && !b.byPublisher(p)) found.add('sent-after-removal');
    }
  }
  if (b.lost > 0) found.add('report-lost');
  for (const [key, queue] of b.queues) if (key !== 'browser' && queue.length > 0 && !b.accounts.has(key)) found.add('stray-queue');
  return [...found].sort();
}
