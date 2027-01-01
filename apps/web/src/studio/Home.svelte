<script lang="ts">
  // Studio's home (flow.md, screen 5): drafts in progress and each publication in its own look with
  // its entries. Everything about the account (the passkeys by name, backups, lock, docs) is in one
  // menu behind the publisher's mark, top right beside "New draft".
  // One identity passkey holds every publication (DESIGN 27.5). Each prompt home makes is prepared
  // before its button is enabled: "Save" at the top when the passkey's copy is stale, "Sign" on a
  // publication whose settings wait ("Sign again" when a read kept them over another browser's head), and the share buttons of a publication whose head lacks its
  // proof (27.4), whose first tap signs it. An entry or publication no signature here covers carries
  // the mark "Not signed here" (DESIGN 29.11), and whatever a prompt would sign beyond those marks is
  // named on one "Also signs" line before its button is enabled (29.3 item 4, unsigned.ts).
  import { tick, untrack } from 'svelte';
  import type { StudioStore } from '@manifest/adapters-browser';
  import { applyPublicationLook, createMark, iconMarkup, menu, showId } from '@manifest/brand';
  import type { Compile, CopyState, CurrentLocalPublication, DataOf2, Unread } from '@manifest/core';
  import type { CornerNote, DraftId } from '@manifest/editor';
  import type { VerifierProfile } from '@manifest/protocol';
  import { AuthorCallError, errorMessage, type Author } from './author';
  import { forgetPublished, readPublishedDrafts } from './home';
  import { lookOf, publicationSeed } from './look';
  import { identityKeys } from './gate';
  import { accountName, lockAccount } from './accounts';
  import { readOwn, type Read } from './read';
  import type { Act, ActResult } from './act';
  import { armSlot, commitTap, slotAct, slotCeremony, wroteBy, type Slot } from './slot';
  import { sessions } from './session';
  import { mayWrite, verdictOf } from './verdicts';
  import { replaceOffered, wrongKeyOf } from './wrong-key';
  import WrongKey from './WrongKey.svelte';
  import { storageNotes, type StorageNote } from './persistence';
  import { bundleFileName } from './publish';
  import { downloadBackup } from './backup';
  import type { PasskeyList, WatchedCredentials } from './credentials';
  import DraftRow from './DraftRow.svelte';
  import { standaloneIds } from './standalone';
  import EditionRow from './EditionRow.svelte';
  import { readKey, studioStorage, writeKey } from './local-keys';
  import PasskeysDialog from './PasskeysDialog.svelte';
  import type { ShortUi } from './short';
  import { shortLinks } from './short-gate';
  import PasskeyChoice from './PasskeyChoice.svelte';
  import DeleteAccountDialog from './DeleteAccountDialog.svelte';
  import RemoveDialog from './RemoveDialog.svelte';
  import StudioFooter from './StudioFooter.svelte';
  import StudioHeader from './StudioHeader.svelte';
  import RestoreDialog from './RestoreDialog.svelte';
  import { draftExcerpt, editionFile, editionLink, numbersText, readShelf, unstored, whenText, settingsContext, type EditionSource, type SettingsContext, type Shelf, type ShelfDraft, type ShelfPublication } from './shelf';
  import AdoptDialog from './AdoptDialog.svelte';
  import { ADOPT_WARNED, GATE_NOTE, PASSKEY_VALUE, PASSKEY_VALUE_SHOWN } from './local-keys';
  import { LINE_TEXT, NOTICE_TEXT, actionOf, homeLines } from './notices';
  import { carryOf, readCame, writeCame, type Came, type Republished } from './passkey-value';
  import { CHANGED, NOT_DELETED, NOT_SIGNED, PASSKEY_CANCELLED, PasskeyError, TOO_LARGE, armRead, read, refusedAfterPrompt, type ArmedCeremony, type ArmedRead, type Assertion, type Performed } from './passkey';
  import { current, isClaimed, onBridgeSettled, onChangedElsewhere, onReplaced, onSessionChanged } from './held';
  import Covers from './Covers.svelte';
  import { NOT_SIGNED_HERE, prepareSigning } from './unsigned';
  import { counted } from './usage';
  import { cannotReplace, capacityOf, writesLimited } from './capacity';
  import { passkeyNote } from './passkey-note';
  import { canRenamePasskey } from './platform';
  import { WITHDRAWN_TEXT, onWithdraw, withdrawn } from './withdraw';

  interface Props {
    author: Author;
    store: StudioStore;
    compile: Compile;
    /** The site's own news (an update, working offline), under the corner. */
    note: CornerNote | null;
    /** The site's docs, for the account menu's one link. */
    docs: string;
    /** A chip for a test build, whose editions do not verify on manifest.page. */
    buildNote: string | null;
    /** The passkey ceremonies, for adding and removing identity passkeys. */
    credentials: WatchedCredentials;
    /** For the passkey prompts home makes. */
    profile: VerifierProfile;
    /** The edition just published, marked until the next visit. */
    justPublished: string | null;
    onOpenDraft: (id: DraftId) => void;
    onNewDraft: () => void;
    onSettings: (publication: CurrentLocalPublication, context: SettingsContext, opener: HTMLElement) => void;
    onNewPublication: () => void;
    /** "Switch account": the read the tap started; the account is locked and the gate takes the read (DESIGN 33.6). */
    onSwitch: (reading: Promise<Assertion>) => void;
  }

  let { author, store, compile, note: cornerNote, docs, buildNote, credentials, profile, justPublished, onOpenDraft, onNewDraft, onSettings, onNewPublication, onSwitch }: Props = $props();

  let shelf = $state.raw<Shelf | null>(null);
  /** Short links, once the Worker accepts this publisher. */
  let short = $state.raw<ShortUi | null>(null);
  $effect(() => void shortLinks(store, author.projectId).then((ui) => (short = ui)));
  /** Drafts that are exactly an edition, by draft id: the edition's id. */
  let published = $state.raw<Map<DraftId, string>>(new Map());
  let publisherId = $state<string | null>(null);
  /** The publisher's name, which heads the menu: typed here (33.5), or the name this browser gave one of its passkeys; '' when it knows none. */
  let publisherName = $state('');
  const canRename = canRenamePasskey();
  /** The identity passkeys a read may answer with, the one Studio asks for first at the top. Loaded before Refresh is enabled. */
  let identityIds = $state.raw<string[]>([]);
  let identityCopy = $state<CopyState | null>(null);
  /** Why the copy is `ahead` (identity.read), or null when it is not. */
  let identityUnread = $state<Unread | null>(null);
  /** MP2-193 rule 6: this browser read a larger value from its passkey than it may write, a value of ours or not (MP2-202). */
  let readLarger = $state(false);
  /** This browser's writes to its passkey are held to about 2 KB (capacity.ts `browser`): entries past that are not on the passkey. */
  /** The passkey this browser signs with cannot carry issues to another device (`carryOf`). */
  let cannotCarry = $state(false);
  let limited = $state(false);
  let choice = $state<PasskeyChoice>();
  let problem = $state('');
  /** What became of a backup that waited on the gate, said once (DESIGN 33.4). */
  let note = $state(
    (() => {
      try {
        const left = sessionStorage.getItem(GATE_NOTE) ?? '';
        sessionStorage.removeItem(GATE_NOTE);
        return left;
      } catch {
        return '';
      }
    })(),
  );
  let links = $state.raw<Record<string, string | null>>({});
  let excerpts = $state.raw<Record<string, string>>({});
  let loading = $state(true);
  /** The publications that hold an issue without one (standalone.ts): listed apart, once published. */
  let apart = $state.raw<ReadonlySet<string>>(new Set());
  const zines = $derived(shelf?.publications.filter((item) => !apart.has(item.publicationId)) ?? []);
  /** One never published was made for a publish that was not signed: its draft says all there is. */
  const issues = $derived(shelf?.publications.filter((item) => apart.has(item.publicationId) && item.log !== null) ?? []);
  let storage = $state.raw<StorageNote[]>([]);
  let remove = $state<RemoveDialog>();
  let deleteAccount = $state<DeleteAccountDialog>();
  let restore = $state<RestoreDialog>();
  let passkeys = $state<PasskeysDialog>();
  /**
   * The prompts home's buttons cause, prepared before they are enabled: "Save" (value.prepareSave),
   * and per publication its "Sign" or its first share (publication.prepareSign). When Save signs a
   * waiting rename, that publication's buttons use the same ceremony (one slot in core).
   */
  let save = $state.raw<Slot | null>(null);
  let signs = $state.raw<Record<string, Slot>>({});
  /** The read a button's tap makes first when the session does not allow its write (act.ts): of the passkey this browser signs with. */
  let reading = $state.raw<ArmedRead | null>(null);
  /** One line of status while a tap's read and act run (act.ts), by what caused it. */
  let acting = $state.raw<{ id: string; line: string } | null>(null);
  /** A prompt in flight, by what caused it: 'identity', 'save', or a publication id. */
  let busy = $state<string | null>(null);
  /** One line on a publication after its prompt: cancelled, refused, or what changed. */
  let lines = $state.raw<Record<string, string>>({});
  /** Entries inside the signed part whose link core still refused (`head-unsigned`): their share buttons sign, as after it. */
  let refusedInside = $state.raw<Set<string>>(new Set());
  /** Set once this tab's prompts are withdrawn (withdraw.ts): nothing is prepared again. */
  let withdrawnLine = $state('');
  $effect(() =>
    onWithdraw((why) => {
      withdrawnLine = WITHDRAWN_TEXT[why];
      save = null;
      signs = {};
      disarmDelete();
    }),
  );

  let adoptDialog = $state<AdoptDialog>();
  /** The tab's session storage (gate.ts writes PASSKEY_VALUE there), or null. */
  const tabSession = (() => {
    try {
      return globalThis.sessionStorage;
    } catch {
      return null;
    }
  })();
  const cameAtGate = readCame(tabSession, untrack(() => author.projectId));
  let came = $state.raw<Came | null>(cameAtGate);
  /** Publications that need their newest link here, and editions republished on top of another browser's, from this session's reads. */
  let needs = $state.raw<Set<string>>(new Set(cameAtGate?.kind === 'identity' ? (cameAtGate.needs ?? []) : []));
  let forks = $state.raw<Map<string, Republished['moves']>>(new Map(cameAtGate?.kind === 'identity' ? (cameAtGate.forks ?? []).map((fork) => [fork.publicationId, fork.moves] as const) : []));
  /** Publications whose settings signed here another browser's head replaced, from this session's reads: kept here, "Sign again". */
  let resign = $state.raw<Set<string>>(new Set(cameAtGate?.kind === 'identity' ? (cameAtGate.resign ?? []) : []));
  /** True once this session's news ("Updated from another browser") was shown: said once. */
  let seen = $state(markShown());
  /** Marks the stored value as shown; true when it had been shown before. */
  function markShown(): boolean {
    try {
      const raw = tabSession?.getItem(PASSKEY_VALUE) ?? null;
      const before = tabSession?.getItem(PASSKEY_VALUE_SHOWN) ?? null;
      if (raw !== null) tabSession?.setItem(PASSKEY_VALUE_SHOWN, raw);
      return raw === null || before === raw;
    } catch {
      return true;
    }
  }
  /** The last read's verdict, when it is one home must name with its own line and offers (wrong-key.ts). */
  const wrongKey = $derived(shelf && identityIds[0] ? wrongKeyOf(verdictOf(identityIds[0]), { holds: shelf.publications.length > 0, unread: identityUnread }) : null);
  const topLines = $derived(shelf ? homeLines({ came, seen, publications: shelf.publications, copy: identityCopy }) : []);

  const drafts = $derived(shelf ? shelf.drafts.filter((draft) => !published.has(draft.id)) : []);
  /** The draft each edition was published from, while that draft still says exactly what it says. */
  const draftOf = $derived(new Map([...published].map(([draft, edition]) => [edition, draft])));

  /**
   * What has failed or will fail without action, first in the account menu and as the dot on its
   * button: the passkey cannot store the publications, or storage is nearly full. A browser that may
   * delete drafts is a plain line in the menu with "Back up", with no dot.
   */
  const alerts = $derived<('unsupported' | StorageNote)[]>([...(identityCopy === 'unsupported' || (identityCopy === 'ahead' && readLarger) || limited || cannotCarry ? (['unsupported'] as const) : []), ...storage.filter((note) => note.urgent)]);
  const plainStorage = $derived(storage.filter((note) => !note.urgent));

  /** The project revision this page last listed, to tell another tab's change from this tab's own. */
  let listedRevision = 0;

  /** Counts listings: one that a later listing overtook keeps none of the prompts it prepared, since the later one's replaced them in core. */
  let refreshTicket = 0;

  /** A dialog's change, listed once no tap is in flight: listing prepares home's prompts again, and core would refuse the commit of a tap whose prompt was replaced. */
  function refreshWhenIdle() {
    if (busy !== null) return void setTimeout(refreshWhenIdle, 300);
    void refresh();
  }

  export async function refresh() {
    const mine = ++refreshTicket;
    problem = '';
    loading = true;
    // Prepared prompts are stale once anything changed: their buttons stay disabled until prepared again.
    save = null;
    signs = {};
    continuing = null;
    // Not tracked: the effect that lists home must not run again each time a confirm's delete is prepared.
    untrack(disarmDelete);
    try {
      void storageNotes().then((notes) => (storage = notes));
      const [read, publisher, keys] = await Promise.all([readShelf(author, store), author.call('publisher.read', { projectId: author.projectId }), identityKeys(author)]);
      published = await readPublishedDrafts(author, store, compile, read.drafts, read.publications).catch(() => new Map());
      publisherId = publisher.publisher?.publisherId ?? null;
      listedRevision = publisher.projectRevision;
      identityIds = keys.map((key) => key.credentialId);
      reading = identityIds[0] !== undefined && !withdrawn() ? armRead(profile, [identityIds[0]]) : null;
      // Never a file's label: the name typed here, else the one this browser gave a passkey of this publisher (DESIGN 33.5).
      publisherName = accountName(studioStorage(), author.projectId) ?? keys.map((key) => passkeyNote(key.credentialId).name).find((name) => !!name) ?? '';
      const identity = publisherId ? await author.call2('identity.read', { projectId: author.projectId }).catch(() => null) : null;
      identityCopy = identity?.passkey ?? null;
      identityUnread = identity?.unread ?? null;
      // Rule 6 as it binds the person's choice: a value of ours larger than this browser may write, not bytes it could not read (29.9).
      readLarger = identityIds[0] !== undefined && cannotReplace(capacityOf(identityIds[0]));
      cannotCarry = identityIds[0] !== undefined && carryOf(identityIds[0]) === 'cannot';
      limited = identityIds[0] !== undefined && writesLimited(capacityOf(identityIds[0]));
      // The shelf, its marks among it, is on screen before any prompt is prepared over what it marks.
      apart = (await standaloneIds(author, store)).apart;
      shelf = read;
      settled(read);
      await tick();
      const prepared = await prepareCeremonies(read, identityCopy);
      if (mine !== refreshTicket) return;
      // A prompt another prepare replaced while this listing ran (the Passkeys dialog's "Save", a script) is not kept: core would refuse its commit.
      const held = (slot: Slot | null) => (slot && (slot.kind !== 'ready' || current(slot.ready.ceremony)) ? slot : null);
      save = held(prepared.save);
      signs = Object.fromEntries(Object.entries(prepared.signs).filter(([, slot]) => held(slot) !== null));
      // An entry's confirm that is still open gets its delete prepared again, on what is there now.
      const asked = deleting;
      const item = asked ? read.publications.find((p) => p.editions.some((edition) => edition.editionId === asked.editionId)) : undefined;
      if (asked && item) void prepareDelete(item, asked.editionId);
      else deleting = null;
    } catch (error) {
      console.warn(error);
      problem = 'Drafts could not be read. Reload Studio.';
    } finally {
      loading = false;
    }
  }

  /** "Sign again" lasts while the settings a read kept still wait: once they are signed (here, in settings, by a publish or a "Save"), the note goes. */
  function settled(read: Shelf) {
    const waiting = new Set(read.publications.filter((item) => item.log?.settingsWait).map((item) => item.publicationId));
    if ([...resign].every((id) => waiting.has(id))) return;
    resign = new Set([...resign].filter((id) => waiting.has(id)));
    if (came?.kind !== 'identity') return;
    came = { ...came, resign: [...resign] };
    writeCame(tabSession, author.projectId, came);
    markShown();
  }

  /** Save first, then each publication's Sign or first share that has work, so each tap does nothing but its prompt. */
  async function prepareCeremonies(read: Shelf, copy: CopyState | null) {
    const ready: Record<string, Slot> = {};
    let saving: Slot | null = null;
    if (withdrawn()) return { save: saving, signs: ready };
    // A publication's settings are open: "Save" could sign its waiting rename in the slot their "Sign" holds (held.ts `claim`).
    if (copy === 'stale' && !isClaimed()) {
      saving = await prepareSave();
      const ceremony = slotCeremony(saving);
      if (ceremony?.kind === 'sign') ready[ceremony.publicationId] = saving!;
    }
    for (const item of read.publications) {
      // Its settings are open and hold its "Sign" (held.ts `claim`).
      if (!item.log || ready[item.publicationId] || isClaimed(item.publicationId) || (item.log.signed && actionOf(item) !== 'sign')) continue;
      const slot = await prepareSign(item.publicationId);
      if (slot) ready[item.publicationId] = slot;
    }
    return { save: saving, signs: ready };
  }

  /** "Save"'s prompt, or `read-first` when the passkey must be read before a write can be prepared. */
  const prepareSave = () => armSlot(profile, () => prepareSigning(author, 'value.prepareSave', { projectId: author.projectId }));
  /** A publication's "Sign" or first share. */
  const prepareSign = (publicationId: string) => armSlot(profile, () => prepareSigning(author, 'publication.prepareSign', { projectId: author.projectId, publicationId }));

  $effect(() => {
    void refresh();
  });

  // Another tab of this browser changed the project (the store announces every commit, held.ts):
  // every prompt prepared here is withdrawn at once, since it may be built on what moved (release
  // review S3), and home lists again and prepares them again, so two tabs show the same
  // publications. A prompt in flight finishes first. A script's commit on this page lists again too.
  $effect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const settle = () => {
      if (busy !== null || loading) timer = setTimeout(settle, 300);
      else {
        links = {};
        void refresh();
      }
    };
    const later = () => {
      clearTimeout(timer);
      timer = setTimeout(settle, 300);
    };
    const stopElsewhere = onChangedElsewhere(() => {
      if (busy === null) {
        save = null;
        signs = {};
        disarmDelete();
      }
      later();
    });
    const stopSettled = onBridgeSettled(later);
    // The session changed (a read, an end, a lapse): what home shows may have moved, and its buttons keep what they hold until it lists again.
    const stopSession = onSessionChanged(later);
    // A script's prepare replaced a ceremony a button here held: that button waits until home prepares again.
    const stopReplaced = onReplaced((id) => {
      if (slotCeremony(save)?.ceremonyId === id) save = null;
      if (Object.values(signs).some((slot) => slotCeremony(slot)?.ceremonyId === id)) signs = Object.fromEntries(Object.entries(signs).filter(([, slot]) => slotCeremony(slot)?.ceremonyId !== id));
      if (slotCeremony(deleting?.ready)?.ceremonyId === id) disarmDelete();
    });
    return () => {
      clearTimeout(timer);
      stopElsewhere();
      stopSettled();
      stopSession();
      stopReplaced();
    };
  });

  async function linkFor(source: EditionSource | null, editionId: string): Promise<string | null> {
    if (editionId in links) return links[editionId]!;
    if (!source) return null;
    let refused = false;
    const link = await editionLink(author, source, editionId).catch((error: unknown) => {
      refused = error instanceof AuthorCallError && error.error.diagnosticCode === 'head-unsigned';
      return null;
    });
    if (refused) {
      refusedInside = new Set([...refusedInside, editionId]);
      return null;
    }
    links = { ...links, [editionId]: link };
    return link;
  }

  async function copy(source: EditionSource | null, editionId: string) {
    const link = await linkFor(source, editionId);
    if (!link) {
      note = 'Too long for a link. Download it as a file.';
      return;
    }
    try {
      await navigator.clipboard.writeText(link);
      note = 'Link copied.';
    } catch {
      note = 'Copying was blocked. Use Open, then copy the address.';
    }
  }

  async function backUp(): Promise<string> {
    problem = '';
    const saved = await downloadBackup(author.service, author.projectId);
    if (saved.kind === 'failed') problem = saved.message;
    else note = saved.message;
    return saved.message;
  }

  function restored() {
    note = 'Restored.';
    void refresh();
  }

  function excerptWhenSeen(row: HTMLElement, draft: ShelfDraft) {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      void draftExcerpt(author, draft).then((text) => (excerpts = { ...excerpts, [draft.id]: text }), () => {});
    });
    observer.observe(row);
    return () => observer.disconnect();
  }

  async function download(source: EditionSource, edition: { editionId: string; title: string }) {
    try {
      const url = URL.createObjectURL(await editionFile(author, source, edition.editionId));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = bundleFileName(edition.title);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      console.warn(error);
      note = 'The file could not be made. Try again.';
    }
  }

  // ---- The prompts home makes, each the first thing its tap does ----

  /** Each act's own line after a read (32.18, "One tap, two prompts"). */
  const SIGNING_LINE = 'Signing…';
  const SAVING_LINE = 'Saving…';
  const DELETING_LINE = 'Deleting…';

  const lineOf = (id: string, text: string) => (lines = { ...lines, [id]: text });
  const prompted = (error: unknown, cancelled: string) => {
    if (!(error instanceof PasskeyError)) return errorMessage(error);
    if (error.reason === 'cancelled') return cancelled;
    if (error.reason === 'too-large') return TOO_LARGE;
    if (error.reason === 'withdrawn') return error.message;
    // The detail is for the console; the screen says what to do.
    console.warn(error.message);
    return 'The passkey could not be verified. Try again.';
  };

  /** "Check passkey" in Passkeys: one read of the identity passkey, the person's own choice to look for changes. */
  function readList() {
    if (identityIds.length === 0 || busy) return;
    const answered = read(armRead(profile, identityIds));
    busy = 'identity';
    note = '';
    void answered
      .then((assertion) => readOwn(profile, author, store, assertion))
      .then(async (got: Read) => {
        took(got);
        await refresh();
        // A read the copy could not take is not "nothing new": its line says why.
        if (!got.changed && identityCopy !== 'ahead') note = 'Nothing new.';
      })
      .catch((error) => (note = prompted(error, PASSKEY_CANCELLED)))
      .finally(() => (busy = null));
  }

  /** What a read of the passkey brought (Refresh, or the read before a settings change): home's notes for this session. */
  export function took(got: Read) {
    const { judged: _, outcome: __, ...news } = got;
    came = { via: came?.via ?? 'unlock', kind: 'identity', ...news };
    writeCame(tabSession, author.projectId, came);
    markShown();
    seen = !got.changed;
    needs = new Set(got.needs);
    resign = new Set([...resign, ...got.resign]);
    if (got.forks.length > 0) forks = new Map([...forks, ...got.forks.map((fork) => [fork.publicationId, fork.moves] as const)]);
    links = {};
  }

  const stale = (error: unknown) => error instanceof AuthorCallError && error.error.code === 'STALE_PREPARATION';

  const context = $derived({ profile, author, store });
  const commitCounted = (ready: ArmedCeremony, performed: Performed, uncounted = false) => commitTap(context, ready, performed, uncounted);
  /** One of home's acts (slot.ts): a read that changed what the act would sign stops the chain, and home lists again. */
  const runAct = (id: string, slot: Slot, again: () => Promise<Slot | null>, finish: Act<void>['finish'], actLine: string) => slotAct(context, slot, reading, again, finish, (line) => (acting = { id, line }), actLine);

  /**
   * A publication's "Sign" (a waiting rename), or the first tap on a share button of a publication
   * whose head lacks its proof: one prompt that signs its head and writes the whole value, or the read
   * and then that prompt from the same tap.
   */
  function signPublication(publicationId: string) {
    const slot = signs[publicationId];
    if (!slot || busy) return;
    // "Sign again" puts this browser's settings back over another device's head: not counted.
    const again = resign.has(publicationId);
    let wrote: boolean | null = false;
    const tapped = runAct(
      publicationId,
      slot,
      async () => {
        const next = await prepareSign(publicationId);
        signs = next ? { ...signs, [publicationId]: next } : Object.fromEntries(Object.entries(signs).filter(([id]) => id !== publicationId));
        return next;
      },
      async (ready, performed) => {
        wrote = wroteBy(ready, performed);
        await commitCounted(ready, performed, again);
      },
      SIGNING_LINE,
    );
    busy = publicationId;
    lineOf(publicationId, '');
    note = '';
    settleAct(
      publicationId,
      tapped,
      () => {
        links = {};
        lineOf(publicationId, 'Signed');
      },
      (error) => lineOf(publicationId, refusedAfterPrompt(wrote, 'Not signed', stale(error) ? CHANGED : prompted(error, NOT_SIGNED))),
    );
  }

  /** "Save": one prompt that writes the whole value (and signs a waiting rename), or the read and then that prompt. */
  function saveNow() {
    const slot = save;
    if (!slot || busy) return;
    let wrote: boolean | null = false;
    const tapped = runAct(
      'save',
      slot,
      async () => (save = await prepareSave()),
      async (ready, performed) => {
        wrote = wroteBy(ready, performed);
        await commitCounted(ready, performed);
      },
      SAVING_LINE,
    );
    busy = 'save';
    note = '';
    settleAct(
      'save',
      tapped,
      () => {
        links = {};
        note = 'Saved';
      },
      (error) => (note = refusedAfterPrompt(wrote, 'Not saved', stale(error) ? CHANGED : prompted(error, PASSKEY_CANCELLED))),
    );
  }

  /**
   * A second prompt that did not start on its own (act.ts): its "Continue" makes it. Home stays busy
   * while it waits (`busy` keeps the act's id), so the refresh a session change queues waits too and
   * nothing is prepared again, since a new prepare would replace the ceremony it holds.
   */
  let continuing = $state.raw<{ id: string; run: () => void } | null>(null);

  /** What follows a tap's act on home: its result, then home listed again, except while "Continue" waits. */
  function settleAct(id: string, tapped: Promise<ActResult<void>>, done: () => void, failed: (error: unknown) => void) {
    const finish = async () => {
      busy = null;
      acting = null;
      await refresh();
    };
    void tapped.then(
      (result) => {
        if (result.kind === 'continue') {
          acting = null;
          continuing = { id, run: () => ((continuing = null), void result.run().then((again) => (again.kind === 'done' ? done() : undefined), failed).finally(finish)) };
          return;
        }
        if (result.kind === 'done') done();
        if (result.kind === 'stopped') took(result.read);
        return finish();
      },
      (error: unknown) => {
        failed(error);
        return finish();
      },
    );
  }

  /**
   * The delete an entry's confirm prepared (DESIGN 29.6, MP2-216): `ready` is its one prompt, which
   * signs the head that names the entry and writes the passkey; `free` is an entry no signature here
   * covers, dropped with no prompt (29.3 item 6). What the prompt signs besides is drawn from `ready`'s ceremony (Covers.svelte).
   */
  let deleting = $state.raw<{ editionId: string; ready: Slot | null; free: boolean } | null>(null);
  /** Counts preparations of a delete: one that a later preparation, or a change under it, overtook is dropped. */
  let deleteTicket = 0;
  /**
   * The confirm's prompt may be built on what moved (another tab's commit, a script's prepare, this
   * tab withdrawn; release review S3 and S4): its "Delete" is disabled until `refresh` prepares it again.
   */
  function disarmDelete() {
    deleteTicket++;
    if (deleting) deleting = { editionId: deleting.editionId, ready: null, free: false };
  }
  /** The confirm closed without a delete: nothing is kept prepared for it. */
  function dismissDelete(editionId: string) {
    if (busy === null && deleting?.editionId === editionId) {
      deleteTicket++;
      deleting = null;
    }
  }

  /** Whether a signature here covers the entry: then deleting it is signed. */
  // Signed state here covers it, proven or vouched (32.4: `coveredSize`): then deleting it is signed.
  const covered = (log: ShelfPublication['log'], number: number) => log !== null && (log.signed || (log.coveredSize !== null && number <= log.coveredSize));

  /** The confirm of an entry opened: its prompt is prepared before "Delete" is enabled. */
  async function prepareDelete(item: ShelfPublication, editionId: string) {
    const ticket = ++deleteTicket;
    deleting = { editionId, ready: null, free: false };
    if (withdrawn()) return;
    const current = () => ticket === deleteTicket && deleting?.editionId === editionId;
    let free = false;
    const slot = await armSlot(profile, async () => {
      const answer = await prepareSigning(author, 'edition.prepareDelete', { projectId: author.projectId, publicationId: item.publicationId, editionId });
      free = answer.ceremony === null;
      return answer;
    });
    if (!current() || (slot === null && !free)) return;
    deleting = { editionId, ready: slot, free };
  }

  const deletionOf = ({ log }: ShelfPublication, { number, editionId }: { number: number; editionId: string }) => {
    const mine = deleting?.editionId === editionId ? deleting : null;
    return { signs: covered(log, number), ready: busy === null && mine !== null && (mine.ready !== null || mine.free), ceremony: slotCeremony(mine?.ready) };
  };

  /**
   * "Delete" in an entry's confirm. For an entry a signature here covers, the tap is one prompt: it
   * signs the head that names the deletion and writes the passkey, and the entry goes once that is
   * committed. A cancelled or refused prompt deletes nothing. An entry no signature covers is dropped
   * with no prompt. Resolves to the line to show, or null once the entry is deleted.
   */
  async function deleteEdition(item: ShelfPublication, editionId: string): Promise<string | null> {
    const { publicationId } = item;
    const mine = deleting?.editionId === editionId ? deleting : null;
    // Not prepared (its ground moved since the button was drawn): nothing is asked, and the confirm says so.
    if (!mine || busy || (!mine.ready && !mine.free)) return CHANGED;
    const slot = mine.ready;
    let wrote: boolean | null = false;
    // The prompt is the first thing the tap does: the delete's, or the read in front of it (act.ts).
    const done = slot
      ? runAct(
          publicationId,
          slot,
          async () => {
            let next: Slot | null = null;
            await prepareDelete(item, editionId).then(() => (next = deleting?.editionId === editionId ? deleting.ready : null));
            return next;
          },
          async (ready, performed) => {
            wrote = wroteBy(ready, performed);
            await commitCounted(ready, performed);
          },
          DELETING_LINE,
        )
      : author.call2('edition.delete', { projectId: author.projectId, publicationId, editionId }).then(() => ({ kind: 'done' as const, value: undefined }));
    busy = publicationId;
    try {
      const result = await done;
      if (result.kind !== 'done') {
        acting = null;
        if (result.kind === 'continue') {
          // "Continue" on the publication's line makes the deletion's prompt; home stays busy and nothing is prepared again meanwhile.
          continuing = { id: publicationId, run: () => ((continuing = null), void result.run().catch((error: unknown) => lineOf(publicationId, prompted(error, NOT_DELETED))).finally(() => ((busy = null), (acting = null), void refresh()))) };
          return null;
        }
        busy = null;
        if (result.kind === 'stopped') took(result.read);
        await refresh();
        return CHANGED;
      }
    } catch (error) {
      busy = null;
      acting = null;
      void prepareDelete(item, editionId);
      return refusedAfterPrompt(wrote, 'Not deleted', stale(error) ? CHANGED : prompted(error, NOT_DELETED));
    }
    busy = null;
    acting = null;
    deleting = null;
    forgetPublished(editionId);
    links = {};
    await refresh();
    return null;
  }

  /** A publication taken up from its link, and a warning the first time. */
  function adopted(adoption: DataOf2['publication.adopt']) {
    const [one] = adoption.publications;
    const republished = adoption.merge.forks.filter((fork) => fork.kept === 'other-browser' && fork.republished.length > 0);
    if (republished.length > 0) forks = new Map([...forks, ...republished.map((fork) => [fork.publicationId, fork.republished.map(({ from, to }) => ({ from, to }))] as const)]);
    if (one) needs = new Set([...needs].filter((id) => id !== one.publicationId));
    if (one?.mayNotBeNewest && readKey(ADOPT_WARNED) === null) {
      writeKey(ADOPT_WARNED, '1');
      note = 'Issues published elsewhere after this link are missing.';
    }
    links = {};
    void refresh();
  }

  /** The share buttons of an entry after the signed part of its publication (or of one core refused under it): each signs the head first, once its prompt is prepared. */
  const signingOf = ({ log, publicationId }: ShelfPublication, { number, editionId }: { number: number; editionId: string }) =>
    log === null || log.signed || (log.provenSize !== null && number <= log.provenSize && !refusedInside.has(editionId)) ? null : { ready: busy === null && signs[publicationId] !== undefined && (signs[publicationId]!.kind === 'ready' || reading !== null), run: () => signPublication(publicationId) };
  /** An entry no signature here covers, under a publication that has a signed part: the mark is on its row. A publication with none carries it on its own. */
  const markedRow = (log: ShelfPublication['log'], number: number) => log !== null && log.coveredSize !== null && number > log.coveredSize;
  /**
   * What deleting an entry no signature here covers drops with it (DESIGN 29.3 item 6): every entry
   * after it, and the publication itself when it is entry 1 of one with no signature here. Null for
   * an entry a signature covers: only it goes.
   */
  function alsoDeletes({ log, publication, title }: ShelfPublication, number: number): string | null {
    if (log === null || (log.coveredSize !== null && number <= log.coveredSize)) return null;
    if (log.coveredSize === null && number === 1) return `Also deletes “${publication?.title ?? title}”.`;
    const gone = new Set([...log.expired, ...(log.deleted ?? [])]);
    const later = Array.from({ length: log.size - number }, (_, i) => number + 1 + i).filter((n) => !gone.has(n));
    return later.length > 0 ? `Also deletes ${numbersText(later)}.` : null;
  }

  /**
   * Lock (DESIGN 33.6, R1): the account locks in every tab of this browser that shows it, its session
   * and this tab's key end, and the page reloads into the gate. The pins stay: only a removal takes them.
   */
  function lockNow() {
    void lockAccount(author.projectId).finally(() => location.replace('/'));
  }

  /** "Switch account" (owner, 2026-11-25): the passkey picker is the first thing the tap does; this account locks behind it. */
  function switchAccount() {
    onSwitch(read(armRead(profile, [])));
  }

  /** A publication's name in its own look, with its own mark. */
  function strip(element: HTMLElement, item: ShelfPublication) {
    const { publication } = item;
    if (!publication) return;
    applyPublicationLook(element, lookOf(publication.branding));
    const masthead = element.querySelector('.mp-pub-masthead');
    masthead?.querySelector('.mp-mark')?.remove();
    if (publication.branding.publisherMark) masthead?.prepend(createMark(document, publicationSeed(publication.publicationId), 24));
  }

  // ---- Menus ----
  let accountButton = $state<HTMLButtonElement>();
  let accountMenu = $state<HTMLElement>();
  $effect(() => (accountMenu && accountButton ? menu(accountMenu, accountButton, { side: 'below', align: 'end' }) : undefined));
</script>

<StudioHeader end="mp-corner-end">
  <button type="button" class="mp-corner-control mp-corner-primary" aria-label="New draft" onclick={onNewDraft}>{@html iconMarkup('write')}<span class="mp-wide-only">New draft</span></button>
  {#if publisherId}
    <button type="button" class="mp-corner-button" aria-label={alerts.length > 0 ? 'Menu, needs action' : 'Menu'} data-tip="Menu" data-part="account" bind:this={accountButton}
      >{@html iconMarkup('menu')}{#if alerts.length > 0}<span class="mp-dot" data-part="account-dot"></span>{/if}</button
    >
    <div class="mp-menu" data-size="wide" id="mp-account-menu" popover role="menu" aria-label="Menu" bind:this={accountMenu} data-part="account-menu">
      <!-- The publisher's name heads what is that publisher's; then the tab's login; then what is the site's. -->
      <div role="group" aria-label={publisherName || 'Publisher'} data-part="publisher-group">
        {#if publisherName && canRename}
          <button type="button" class="mp-menu-item" role="menuitem" onclick={() => passkeys?.open(accountButton ?? null, 'name')} data-part="publisher"><span data-part="publisher-name">{publisherName}</span><span class="mp-menu-action">Rename</span></button>
        {:else if publisherName}
          <p class="mp-menu-note" role="presentation" data-part="publisher"><strong data-part="publisher-name">{publisherName}</strong></p>
        {/if}
        <button type="button" class="mp-menu-item" role="menuitem" data-part="publisher-id" aria-label="Copy Publisher ID" {@attach (element) => showId(element, { label: 'Publisher ID', value: publisherId! })}></button>
        {#each alerts as alert (typeof alert === 'string' ? alert : alert.text)}
          {#if alert === 'unsupported'}
            <button type="button" class="mp-menu-item" role="menuitem" data-tone="warning" onclick={backUp} data-part="passkey-unsupported">{@html iconMarkup('warning')}<span>{readLarger || (!cannotCarry && (limited || (identityIds[0] !== undefined && !mayWrite(identityIds[0])))) ? NOTICE_TEXT.cannotSave : NOTICE_TEXT.unsupported}</span></button>
          {:else}
            <button type="button" class="mp-menu-item" role="menuitem" data-tone="warning" onclick={backUp} data-part="storage-note">{@html iconMarkup('warning')}<span>{alert.text}</span><span class="mp-menu-action">Back up</span></button>
          {/if}
        {/each}
        {#each plainStorage as plain (plain.text)}
          <button type="button" class="mp-menu-item" role="menuitem" onclick={backUp} data-part="storage-note"><span>{plain.text}</span><span class="mp-menu-action">Back up</span></button>
        {/each}
        {#if identityCopy === 'ahead' && identityUnread === 'unrelated' && !readLarger && !wrongKey && replaceOffered(identityIds[0] ? verdictOf(identityIds[0]) : null)}
          <button type="button" class="mp-menu-item" role="menuitem" data-tone="warning" onclick={() => choice?.replace(accountButton ?? null)} data-part="replace-unrelated">{@html iconMarkup('warning')}Replace on passkey</button>
        {/if}
        <button type="button" class="mp-menu-item" role="menuitem" onclick={() => passkeys?.open(accountButton ?? null)} data-part="passkeys">{@html iconMarkup('passkey')}Passkeys</button>
        <button type="button" class="mp-menu-item" role="menuitem" onclick={backUp} data-part="back-up">{@html iconMarkup('download')}Back up</button>
        <button type="button" class="mp-menu-item" role="menuitem" onclick={() => restore?.choose(accountButton ?? null)} data-part="restore">{@html iconMarkup('publish')}Restore</button>
        <button type="button" class="mp-menu-item" role="menuitem" data-tone="danger" onclick={() => remove?.open(accountButton ?? null)} data-part="remove-from-browser">{@html iconMarkup('trash')}Remove from this browser</button>
        <button type="button" class="mp-menu-item" role="menuitem" data-tone="danger" onclick={() => deleteAccount?.open(accountButton ?? null)} data-part="delete-account">{@html iconMarkup('trash')}Delete account</button>
      </div>
      <hr class="mp-menu-separator" />
      <button type="button" class="mp-menu-item" role="menuitem" disabled={withdrawnLine !== ''} onclick={switchAccount} data-part="switch-account">{@html iconMarkup('switch')}Switch account</button>
      <button type="button" class="mp-menu-item" role="menuitem" onclick={lockNow} data-part="lock">{@html iconMarkup('lock')}Lock</button>
      <hr class="mp-menu-separator" />
      <button type="button" class="mp-menu-item" role="menuitem" onclick={() => adoptDialog?.open(accountButton ?? null)} data-part="open-link-menu">{@html iconMarkup('link')}Open a link</button>
      {#if short?.admin}<a class="mp-menu-item" role="menuitem" href="/admin" data-part="short-admin">{@html iconMarkup('settings')}Short link admin</a>{/if}
      <a class="mp-menu-item" role="menuitem" href={docs} data-part="docs">{@html iconMarkup('docs')}Docs</a>
      {#if buildNote}<p class="mp-menu-note" role="presentation"><span class="mp-chip" data-part="build-note" title="Issues signed here do not verify on manifest.page.">{buildNote}</span></p>{/if}
    </div>
  {/if}
  {#if cornerNote}
    <p class="mp-notice mp-corner-note" role="status" data-part="corner-note">
      <span>{cornerNote.text}</span>
      {#if cornerNote.action}
        {@const action = cornerNote.action}
        <button type="button" class="mp-button mp-button-text" onclick={() => action.run()}>{action.label}</button>
      {/if}
    </p>
  {/if}
</StudioHeader>

<main class="mp-page mp-shelf" data-part="home" aria-busy={loading}>
  <h1 class="mp-visually-hidden">Studio</h1>

  {#if withdrawnLine}<p class="mp-notice" data-tone="error" role="alert" data-part="withdrawn">{@html iconMarkup('warning')}<span>{withdrawnLine}</span></p>{/if}
  {#if problem}<p class="mp-notice" data-tone="error" role="alert" data-part="home-problem">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
  <p class="mp-hint mp-shelf-note" role="status" data-part="home-note">{note}</p>
  {#if wrongKey}
    <WrongKey shown={wrongKey} {author} credentialId={identityIds[0]} onBackUp={backUp} onAddPasskey={() => passkeys?.open(accountButton ?? null)} onChanged={() => void refresh()} />
  {:else if identityCopy === 'ahead' && identityUnread}
    <PasskeyChoice replaceOffered={replaceOffered(identityIds[0] ? verdictOf(identityIds[0]) : null)} holds={(shelf?.publications.length ?? 0) > 0} bind:this={choice} {author} unread={identityUnread} histories={came?.kind === 'identity' ? (came.histories ?? null) : null} credentialId={identityIds[0]} titles={shelf?.publications.filter((p) => needs.has(p.publicationId)).map((p) => p.publication?.title ?? p.title) ?? []} onChanged={() => void refresh()} onUsePasskeys={(opener) => remove?.open(opener)} />
  {/if}
  {#each topLines as line (line)}
    <p class="mp-notice" data-part="home-line" data-line={line}>
      {#if line === 'save'}
        <button type="button" class="mp-button mp-button-primary" disabled={busy !== null || save === null || (save.kind === 'read-first' && reading === null)} onclick={saveNow} data-part="save">{@html iconMarkup('passkey')}{NOTICE_TEXT.save}</button>
        <Covers ceremony={slotCeremony(save)} />
        {#if acting?.id === 'save'}<span role="status" data-part="act-status">{acting.line}</span>{/if}
        {#if continuing?.id === 'save'}{@const go = continuing}<button type="button" class="mp-button" onclick={() => go.run()} data-part="continue">Continue</button>{/if}
      {:else}<span>{LINE_TEXT[line]}</span>{/if}
      {#if line === 'none'}<button type="button" class="mp-button mp-button-text" onclick={(event) => adoptDialog?.open(event.currentTarget)} data-part="open-link">Open a link</button>
        <button type="button" class="mp-button mp-button-text" onclick={(event) => restore?.choose(event.currentTarget)}>Restore</button>{/if}
    </p>
  {/each}

  {#if shelf}
    {#if drafts.length > 0 || shelf.publications.length === 0}
      <section class="mp-shelf-group" aria-labelledby="mp-drafts-title">
        <h2 class="mp-section-label" id="mp-drafts-title">Drafts</h2>
        {#if drafts.length === 0}
          <p class="mp-hint">No drafts</p>
        {:else}
          <ul class="mp-list" data-part="drafts">
            {#each drafts as draft (draft.id)}
              <DraftRow {author} {draft} excerpt={excerpts[draft.id]} onSeen={(row) => excerptWhenSeen(row, draft)} onOpen={onOpenDraft} onDeleted={() => void refresh()} />
            {/each}
          </ul>
        {/if}
      </section>
    {/if}

    {#snippet group(item: ShelfPublication, alone: boolean)}
      {@const { publication, editions, log, source, publicationId } = item}
      {@const title = publication?.title ?? item.title}
      {@const headingId = `mp-pub-${publicationId}`}
      {@const unproven = log !== null && log.coveredSize === null}
      {@const missing = unstored(log, editions)}
      {@const action = actionOf(item)}
      {@const republished = forks.get(publicationId) ?? []}
      <section class="mp-shelf-group" aria-labelledby={headingId} data-part="publication" data-alone={alone ? '' : undefined} data-size={log?.size ?? editions.length} data-signed={log ? String(log.signed) : undefined}>
        {#if alone && editions.length > 0}
          <!-- Its one row says the title and holds the settings; the heading keeps the group named. No
               `mp-pub-name`: a prompt that signs it then names it on its own visible line (Covers). -->
          <h3 class="mp-visually-hidden" id={headingId}>{title}</h3>
        {:else}
          <div class="mp-list-item">
            {#if alone}
              <h3 class="mp-list-title" id={headingId}>{title}</h3>
            {:else}
              <h2 class="mp-pub" data-size="strip" id={headingId} {@attach (element) => strip(element, item)}>
                <span class="mp-pub-masthead"><span class="mp-pub-name">{title}</span></span>
              </h2>
            {/if}
            {#if publication}
              <button type="button" class="mp-icon-button" aria-label={`Settings for ${title}`} data-tip="Settings" data-part="settings" onclick={(event) => onSettings(publication, settingsContext(item), event.currentTarget)}>{@html iconMarkup('settings')}</button>
            {/if}
          </div>
        {/if}
        {#if action || unproven || signs[publicationId] || needs.has(publicationId) || republished.length > 0 || lines[publicationId] || acting?.id === publicationId || continuing?.id === publicationId}
          <p class="mp-list-meta" data-part="publication-notes">
            {#if unproven}<span class="mp-chip" data-part="not-signed">{NOT_SIGNED_HERE}</span>{/if}
            {#if action === 'sign'}
              <button type="button" class="mp-button mp-button-primary" disabled={busy !== null || !signs[publicationId] || (signs[publicationId]!.kind === 'read-first' && reading === null)} onclick={() => signPublication(publicationId)} data-part="passkey-action">{@html iconMarkup('check')}{resign.has(publicationId) ? NOTICE_TEXT.signAgain : NOTICE_TEXT.sign}</button>
            {/if}
            <!-- A share tap's entries are marked on their own rows; a "Sign" button's are named on this line. -->
            <Covers ceremony={slotCeremony(signs[publicationId])} named={() => document.getElementById(headingId)?.querySelector('.mp-pub-name')} marked={action === 'sign' ? null : new Set(editions.map((edition) => edition.number))} />
            {#if needs.has(publicationId)}<span class="mp-chip" data-part="needs-link">{NOTICE_TEXT.needs}</span>
              <button type="button" class="mp-button mp-button-text" onclick={(event) => adoptDialog?.open(event.currentTarget)}>Open a link</button>{/if}
            {#each republished as fork (fork.to)}<span class="mp-chip" data-part="fork">{NOTICE_TEXT.fork(fork.from, fork.to)}</span> {/each}
            {#if lines[publicationId]}<span role="status" data-part="publication-line">{lines[publicationId]}</span>{/if}
            {#if acting?.id === publicationId}<span role="status" data-part="act-status">{acting.line}</span>{/if}
            {#if continuing?.id === publicationId}{@const go = continuing}<button type="button" class="mp-button" onclick={() => go.run()} data-part="continue">Continue</button>{/if}
          </p>
        {/if}
        {#if editions.length === 0 && missing.length === 0}
          <p class="mp-hint">No issues</p>
        {:else}
          <ul class="mp-list mp-shelf-entries">
            {#each editions as edition (edition.editionId)}
              {@const draft = draftOf.get(edition.editionId)}
              <EditionRow
                {edition}
                justPublished={edition.editionId === justPublished}
                link={links[edition.editionId]}
                canWriteFrom={draft !== undefined}
                signing={signingOf(item, edition)}
                notSigned={markedRow(log, edition.number)}
                {alone}
                onSettings={alone && publication ? (opener) => onSettings(publication, settingsContext(item), opener) : undefined}
                alsoDeletes={alsoDeletes(item, edition.number)}
                onWarm={() => void linkFor(source, edition.editionId)}
                onCopy={() => copy(source, edition.editionId)}
                onDownload={() => source && download(source, edition)}
                onWriteFrom={() => draft && onOpenDraft(draft)}
                onShortLink={short && source ? (opener) => short?.openIssue(author, source, alone ? { ...edition, number: null } : edition, opener) : null}
                deletion={deletionOf(item, edition)}
                onAsk={() => void prepareDelete(item, edition.editionId)}
                onDismiss={() => dismissDelete(edition.editionId)}
                onDelete={() => deleteEdition(item, edition.editionId)}
              />
            {/each}
          </ul>
          {#if missing.length > 0}<p class="mp-hint" data-part="earlier">{numbersText(missing)} · in links already shared</p>{/if}
        {/if}
      </section>
    {/snippet}

    {#each zines as item (item.publicationId)}
      {@render group(item, false)}
    {/each}
    {#if issues.length > 0}
      <h2 class="mp-section-label" data-part="issues-alone">No publication</h2>
      {#each issues as item (item.publicationId)}
        {@render group(item, true)}
      {/each}
    {/if}

    {#if shelf.publications.length > 0}
      <p class="mp-shelf-end"><button type="button" class="mp-button mp-button-text" onclick={onNewPublication} data-part="new-publication">New publication</button></p>
    {/if}
  {:else if !problem}
    <p class="mp-hint">Opening…</p>
  {/if}
</main>
<StudioFooter />

<RemoveDialog bind:this={remove} {store} {author} {profile} onBackUp={backUp} />
<DeleteAccountDialog bind:this={deleteAccount} {author} {store} {profile} onBackUp={backUp} onRemove={(opener) => remove?.open(opener)} />
<RestoreDialog bind:this={restore} service={author.service} {profile} {publisherId} onRestored={restored} onRefused={(message) => ((problem = message), (note = ''))} />
<AdoptDialog bind:this={adoptDialog} {author} onAdopted={adopted} />
{#if publisherId}<PasskeysDialog bind:this={passkeys} service={author.service} projectId={author.projectId} {credentials} onChanged={refreshWhenIdle} onCheck={busy === null && identityIds.length > 0 && withdrawnLine === '' ? readList : null} />{/if}
