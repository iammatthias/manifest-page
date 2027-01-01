// Studio's page script. Opens this browser's Studio storage and shows the passkey gate until this tab
// is logged into an account (gate.ts, DESIGN 33). Nothing of the writer's is read, drawn
// or answered over the operations bridge before that. A browser with no named publication then asks
// for the first one's name (NamePublication.svelte) and opens the writing page on a first draft in
// it. Otherwise Studio mounts on the page the address names: home, or the writing page.
import { openStudio, STUDIO_CHANNEL, studioMigrationsV2, type LocalId } from '@manifest/adapters-browser';
import { AuthorService, SignerError, oneProjectStore, type CurrentLocalPublication } from '@manifest/core';
import { flushSync, mount, unmount } from 'svelte';
import { decodeBase64Url } from '@manifest/protocol';
import type { WebAuthnProof2 } from '@manifest/protocol/v2';
import { failure, type Performed } from '../bridge/bridge';
import { installStudioBridge, studioHostFacts } from '../bridge/studio';
import { Author } from './author';
import { workerCompiler } from './compile';
import { studioMedia } from './images';
import { gateFor, type GateState } from './gate';
import { firstDraft } from './assign';
import { landsOnWriting, openDraft } from './place';
import { pathOf, viewOf, type View } from './route';
import { PublishStates } from './publish';
import { passkeyCredentials } from './credentials';
import { pointerBudgetFor } from './verdicts';
import { loadPrfInput } from './passkey-value';
import { sessions } from './session';
import Studio from './Studio.svelte';
import './drawn-lockup';
import { departureOf, type Departure } from './delete-account';
import { REMOVED } from './local-keys';
import { joinTabs } from './forget';
import { listPublications } from './shelf';
import { hasNamedPublication, placeholderToName } from './start';
import { withdraw } from './withdraw';
import { armAny, armRead, holdCeremony, read, settleWrite, type Assertion, type Outcome } from './passkey';
import { lockAccount } from './accounts';
import { watchAccount } from './watch';
import { identityKeys } from './gate';
import { readOwn } from './read';
import { bridgeSettled, changedElsewhere, current, sessionChanged } from './held';
import { fingerprint } from './publisher';
import type { Review } from './BridgeReview.svelte';
import { accountUsage, flushUsage } from '../usage/report';
import { reportSigned, usageBefore, type Before } from './usage';
import { showPress } from '@manifest/brand';

// A finger's press shows on every control of the page (press.ts).
showPress(document);

const root = document.querySelector<HTMLElement>('[data-studio]')!;
const profile = { origin: root.dataset['origin']!, rpId: root.dataset['rpId']! };
const readerOrigin = root.dataset['readerOrigin']!;
const buildNote = root.dataset['buildNote'] || null;

function stop(message: string) {
  const page = document.createElement('main');
  page.className = 'mp-page';
  const line = page.appendChild(document.createElement('p'));
  line.className = 'mp-hint';
  line.setAttribute('role', 'status');
  line.textContent = message;
  root.replaceChildren(page);
}

const STORAGE = 'Studio cannot store drafts in this browser. Allow this site to store data, then reload.';

// Other Studio tabs can tell that this one is open (forget.ts), so removing Studio never waits on it.
joinTabs();

/** Studio was just removed from this browser or its account deleted: said once, for this page load. */
function leftJustNow(): Departure | null {
  try {
    const left = departureOf(sessionStorage.getItem(REMOVED));
    sessionStorage.removeItem(REMOVED);
    return left;
  } catch {
    return null;
  }
}

// A newer build that opens the database, or another tab that deletes it, closes this tab's
// connection: every prompt this tab prepared is withdrawn (DESIGN 29.9, "Tabs").
// The store announces each commit on this channel object, which hears only other tabs' commits:
// each one withdraws the prompts this tab prepared on what moved, and they are prepared again (held.ts).
const changes = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(STUDIO_CHANNEL);
if (changes) changes.onmessage = () => changedElsewhere();
// The session (DESIGN 32.16, 32.20): this tab takes the stored record and notes the person's activity.
// When the session changes here or in another tab (a read, an end, a lapse), the buttons keep what they
// hold: each tap checks the session and reads first where it no longer allows the write (act.ts), so a
// lapse noticed at the tap's own pointerdown does not take the tap away. Home lists again (held.ts).
// The PRF input is computed before anything that can prompt is drawn (32.19 part 3).
await Promise.all([loadPrfInput(), sessions().load().catch(() => {})]);
sessions().watchActivity(document);
sessions().onChange(() => sessionChanged());

const opened = await openStudio({ migrations: studioMigrationsV2, channel: changes, onClose: (closed) => withdraw(closed.detail === 'upgraded' ? 'updated' : 'removed') });
const gate = opened.kind === 'ok' ? await gateFor(opened.value) : ({ kind: 'unavailable' } as const);

if (opened.kind !== 'ok' || gate.kind === 'unavailable') {
  stop(STORAGE);
} else {
  const store = opened.value;
  const states = new PublishStates();
  let author: Author | null = null;
  /** The check points of the account this tab is logged into (DESIGN 33.6), from the login until the page leaves or switches. */
  let watch: ReturnType<typeof watchAccount> | null = null;
  /** Counts this page's logins: a ceremony the bridge handed out under one is void under the next (a switch keeps the page). */
  let logins = 0;
  // One compile Worker client serves both the author service and Preview.
  const compile = workerCompiler();
  const credentials = passkeyCredentials(profile);
  const deps: ConstructorParameters<typeof AuthorService>[0] = {
    store,
    // Version 2 never asks the signer: every signature is a ceremony Studio performs on a tap (passkey.ts).
    signer: async () => {
      throw new SignerError('unavailable');
    },
    credentials: credentials.port,
    compile,
    media: studioMedia(),
    profile,
    readerOrigin,
    now: () => new Date().toISOString(),
    random: (length) => crypto.getRandomValues(new Uint8Array(length)),
    onPublishState: states.observe,
    describeHost: studioHostFacts().describe,
    // 0 for a passkey this browser may not write (a read's verdict, verdicts.ts): core signs without a write.
    pointerBudget: pointerBudgetFor,
    // The host's session for core (32.20): the key never crosses the port.
    session: { session: (projectId) => sessions().snapshot(projectId), verify: (projectId, input, tag) => sessions().verify(projectId, input, tag) },
  };
  const service = new AuthorService(deps);
  // The bridge's own service sees only the account this tab is logged into (DESIGN 33.8, L1): another project is one that does not exist.
  const bridged = new AuthorService({ ...deps, store: oneProjectStore(store, () => author?.projectId ?? null) });

  // The bridge is installed once, so it answers through the gate: while locked, every operation but
  // system.describe is refused before anything is read.
  type Call = AuthorService['call'];
  const gated = Object.create(bridged) as AuthorService;
  // Every bridge call checks the account first (33.6): an idle or locked one answers as locked before anything is read, and so
  // does a tab with no check points running (build review 33b F1). The commit of a ceremony whose prompt already ran goes on to
  // core, as Studio's own does, which answers it (N2; build review 33b F4).
  gated.call = ((request: Parameters<Call>[0]) => {
    const { operation, params } = (request ?? {}) as { operation?: unknown; params?: { ceremonyId?: unknown; proof?: unknown } };
    // Only the bridge adds a proof to a commit (bridge.ts refuses a script's), once the review's prompt ran.
    const commit = (operation === 'edition.publish' || operation === 'ceremony.commit') && params && 'proof' in params;
    if (commit && signedByScript !== null && params.ceremonyId === signedByScript.ceremony.ceremonyId) return holdCeremony(bridged.call(request));
    return (author !== null && watch !== null && watch.check()) || operation === 'system.describe'
      ? bridged.call(request)
      : Promise.resolve(failure(request, 'INTERACTION_REQUIRED', 'Studio is locked. Sign in on this page first.', { resolution: 'Sign in to Studio, then try again.' }));
  }) as Call;
  // A script commits a ceremony (edition.publish, ceremony.commit) only through Studio's review,
  // whose button makes the passkey prompt (BridgeReview.svelte). A credential change is approved in
  // a browser dialog before its own prompts.
  let reviewer: { ask: (review: Review, ready: ReturnType<typeof armAny>, stillHeld: () => boolean) => Promise<Performed>; check: (review: Review, run: () => Promise<void>) => Promise<Performed>; lastOutcome: () => Outcome | null } | null = null;
  // The review is fetched when a script first needs one, before it is shown, so no prompt waits on a download after a tap.
  const theReviewer = async () => {
    if (!reviewer) {
      const { default: BridgeReview } = await import('./BridgeReview.svelte');
      reviewer ??= mount(BridgeReview, { target: document.body }) as unknown as typeof reviewer;
      flushSync();
    }
    return reviewer!;
  };
  /** The signature a script's review just made, until its commit answers, with what its prompt did to the passkey. */
  let signedByScript: { ceremony: Parameters<typeof armAny>[1]; proof: WebAuthnProof2 | null; before: Before | null; outcome: Outcome | null } | null = null;
  installStudioBridge(gated, {
    login: () => logins,
    // No dialog and no prompt for any account but the one this tab is logged into, still held and open (33.6, M2, N4; build review 33b F4).
    scope: async (projectId) => {
      if (author === null || watch === null || !watch.check() || projectId !== author.projectId) return false;
      const loaded = await store.project(author.projectId as LocalId).load();
      return loaded.kind === 'ok' && loaded.value !== null;
    },
    approve: async ({ operation }) => (window.confirm(`Sign ${operation} with your passkey?`) ? 'approved' : 'declined'),
    perform: async ({ params, ceremony }) => {
      // A ceremony a later prepare replaced would be refused after its prompt had written the passkey.
      if (!current(ceremony)) return { kind: 'failed', code: 'STALE_PREPARATION', message: 'This changed. Try again.' };
      const review = author ? await reviewOf(author, ceremony, params).catch(() => null) : null;
      if (!review) return { kind: 'failed', code: 'STALE_PREPARATION', message: 'Studio could not read what this would sign. Prepare it again.' };
      const done = await (await theReviewer()).ask(review, armAny(profile, ceremony), () => current(ceremony));
      if (done.kind !== 'performed') bridgeSettled();
      // What the commit replaces is read before the bridge sends it on; the report follows the commit. The ceremony stays in
      // flight until its commit answers (gated.call), so a Lock lets it end (33.6, N2).
      signedByScript = done.kind === 'performed' && author ? { ceremony, proof: done.proof as WebAuthnProof2 | null, before: await holdCeremony(usageBefore(author, store, ceremony)), outcome: reviewer!.lastOutcome() } : null;
      return done;
    },
    // A script's prepare after a page load answers read-needed: the review's "Check passkey" makes the read, the person's tap (bridge.ts).
    readFirst: async ({ operation, params }) => {
      const review = author ? await prepareReviewOf(author, operation, params).catch(() => null) : null;
      const [key] = author ? await identityKeys(author).catch(() => []) : [];
      if (!review || !key || !author) return { kind: 'failed', code: 'STALE_PREPARATION', message: 'Studio could not read what this would sign. Prepare it again.', diagnosticCode: 'read-needed' };
      const by = author;
      const reading = armRead(profile, [key.credentialId]);
      return (await theReviewer()).check(review, () => {
        const answered = read(reading);
        return answered.then((assertion) => readOwn(profile, by, store, assertion)).then(() => undefined);
      });
    },
    onMutation: (operation) => {
      if (operation !== 'edition.publish' && operation !== 'ceremony.commit') return;
      bridgeSettled();
      if (signedByScript && author) reportSigned(author, store, signedByScript.ceremony, signedByScript.proof, signedByScript.before);
      // The script's commit was taken: the session moves to the name its write carried (32.18 N4).
      if (signedByScript?.outcome) void settleWrite(signedByScript.ceremony.write, signedByScript.outcome, true);
      signedByScript = null;
    },
  });

  /** What a script's ceremony would sign, read from what Studio holds: the request names only ids. */
  async function reviewOf(author: Author, ceremony: Parameters<typeof armAny>[1], params: Record<string, unknown>): Promise<Review | null> {
    const { projectId } = author;
    const publisher = (await author.call('publisher.read', { projectId })).publisher;
    if (!publisher) return null;
    const titleOf = async (publicationId: string | null) => (publicationId === null ? null : ((await listPublications(author)).find((p) => p.publicationId === publicationId)?.title ?? null));
    const base = { fingerprint: fingerprint(decodeBase64Url(publisher.publisherId)), publication: await titleOf(ceremony.publicationId), entry: null };
    if (ceremony.kind === 'sign' && ceremony.deletes) {
      // A delete (MP2-216): the entry the signed head names, by the title Studio holds for it.
      const held = await store.getRecord(ceremony.deletes);
      const record = held.kind === 'ok' ? held.value?.record : undefined;
      return { kind: 'delete', ...base, entry: record && 'title' in record && typeof record.title === 'string' ? record.title : null };
    }
    if (ceremony.kind !== 'publish') return { kind: ceremony.kind, ...base };
    const prepared = await author.call2('preparation.read', { projectId, preparationId: String(params['preparationId']) });
    const edition = prepared.preview.records.find((r) => r.hash === prepared.editionId)?.record;
    return { kind: 'publish', ...base, entry: edition && 'title' in edition && typeof edition.title === 'string' ? edition.title : null };
  }

  /** What a script's prepare would come to sign, from what Studio holds, for the review that reads the passkey first: the request names only ids. */
  async function prepareReviewOf(author: Author, operation: string, params: unknown): Promise<Review | null> {
    const { projectId } = author;
    const publisher = (await author.call('publisher.read', { projectId })).publisher;
    if (!publisher) return null;
    const fields = typeof params === 'object' && params !== null ? (params as Record<string, unknown>) : {};
    const text = (value: unknown) => (typeof value === 'string' ? value : null);
    const publications = await listPublications(author);
    const titleOf = (publicationId: string | null) => publications.find((p) => p.publicationId === publicationId)?.title ?? null;
    const base = { fingerprint: fingerprint(decodeBase64Url(publisher.publisherId)), publication: titleOf(text(fields['publicationId'])), entry: null };
    switch (operation) {
      case 'edition.prepare': {
        const { draft } = await author.call('draft.read', { projectId, draftId: String(fields['draftId']) });
        return { kind: 'publish', ...base, publication: titleOf(draft.publicationId ?? null), entry: draft.title };
      }
      case 'edition.prepareDelete': {
        const held = await store.getRecord(String(fields['editionId']));
        const record = held.kind === 'ok' ? held.value?.record : undefined;
        return { kind: 'delete', ...base, entry: record && 'title' in record && typeof record.title === 'string' ? record.title : null };
      }
      case 'publication.prepareSign':
        return { kind: 'sign', ...base };
      case 'publication.prepareClose':
        return { kind: 'close', ...base };
      case 'value.prepareSave':
        return { kind: 'save', ...base };
      default:
        return null;
    }
  }

  /** The first publication's name, asked on a page of its own before any writing. */
  async function nameFirst(author: Author, placeholder: CurrentLocalPublication | null) {
    const { default: NamePublication } = await import('./NamePublication.svelte');
    root.replaceChildren();
    return new Promise<CurrentLocalPublication>((resolve) => {
      const shown = mount(NamePublication, {
        target: root,
        props: {
          author,
          rename: placeholder,
          onNamed: (publication: CurrentLocalPublication) => {
            void unmount(shown);
            resolve(publication);
          },
        },
      });
    });
  }

  async function enter(projectId: LocalId) {
    logins++;
    author = new Author(service, projectId);
    // The account's check points start with the login, before anything is awaited, so they reach the screens before Studio
    // too (the first publication's name). The open draft is saved once Studio is mounted (33.6; build review 33b F1).
    let studio: ReturnType<typeof mount> | null = null;
    watch = watchAccount(projectId, () => studio?.flush() ?? Promise.resolve());
    // Activity moves this account's session (33.2).
    sessions().show(projectId);
    // This account's reports the endpoint did not answer go again once it is open, and no other account's (DESIGN 33.8).
    void flushUsage(accountUsage(projectId));
    try {
      const asked = viewOf(new URL(location.href));
      // No named publication, however the gate was passed: name the first one, then open a draft in it.
      // The name goes to a first-build placeholder only when it is the writer's own (DESIGN 29.3 item 11).
      const first = (await hasNamedPublication(author)) ? null : await firstDraft(author, (await nameFirst(author, await placeholderToName(author))).publicationId);
      const view: View = first
        ? { kind: 'write', draftId: first }
        : asked?.kind === 'settings' || (asked?.kind === 'home' && !(await landsOnWriting(author)))
          ? asked
          : { kind: 'write', draftId: await openDraft(author, asked?.kind === 'write' ? asked.draftId : null) };
      history.replaceState(history.state, '', pathOf(view));
      // Home is its own file, so it is fetched before the page is cleared and does not flash empty.
      if (view.kind !== 'write') await import('./Home.svelte');
      root.replaceChildren();
      const shown = mount(Studio, { target: root, props: { author, store, compile, states, readerOrigin, view, buildNote, credentials, profile, onSwitch: (reading: Promise<Assertion>) => void switchAccount(shown, reading) } });
      studio = shown;
    } catch (error) {
      console.warn(error);
      // Nothing of the account is shown, so the bridge answers for none.
      watch?.stop();
      watch = null;
      author = null;
      stop('Drafts could not be opened. Reload Studio.');
    }
  }

  /** The gate, until a login opens an account. `reading`: the read a "Switch account" tap started, which it takes as a "Sign in". */
  async function showGate(state: GateState, reading: Promise<Assertion> | null) {
    const { default: Gate } = await import('./Gate.svelte');
    root.replaceChildren();
    const shown = mount(Gate, {
      target: root,
      props: {
        gate: state,
        store,
        service,
        profile,
        left: reading ? null : leftJustNow(),
        reading,
        onEnter: (projectId: LocalId) => {
          void unmount(shown);
          void enter(projectId);
        },
      },
    });
  }

  /**
   * "Switch account" (33.6, R1): the account locks in every tab, and the read its tap started goes on
   * at the gate. The page is not reloaded in between, since a reload would drop the read and its tap;
   * what the page held for the account left is refused from here: the bridge has no account until the
   * login (and checks each ceremony's project, unit 5), and Studio and its prepared prompts are unmounted.
   */
  async function switchAccount(studio: ReturnType<typeof mount>, reading: Promise<Assertion>) {
    const left = author?.projectId;
    watch?.stop();
    watch = null;
    author = null;
    sessions().show(null);
    if (left) await lockAccount(left);
    void unmount(studio);
    await showGate({ kind: 'locked' }, reading);
  }

  if (gate.kind === 'open') {
    await enter(gate.projectId);
  } else {
    // The address keeps the page asked for, so a login lands there. The gate loads here, before it
    // is shown, so no passkey prompt waits on a download after a tap.
    await showGate(gate, null);
  }
}
