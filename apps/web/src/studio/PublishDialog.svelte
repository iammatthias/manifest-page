<script lang="ts">
  // Publish (flow.md, screen 4): confirm, then complete. The edition as a card in its publication's
  // look, one sentence, Details with what MP-PUB-007 requires, and "Sign and publish": one prompt on
  // the identity passkey that signs the head and writes the whole value (DESIGN 27.5). A real problem
  // replaces the button with the problem and a way back to its place in the text. When the head would
  // also sign what no signature here covers (another device's entries, settings or deletions, or a
  // publication with none), one "Also signs" line names it before the button is enabled (29.3 item 4).
  import type { StudioStore } from '@manifest/adapters-browser';
  import { applyFieldKind, iconMarkup, openDialog, showId } from '@manifest/brand';
  import { coverLines, type Compile, type CurrentLocalPublication, type DataOf, type HeadCeremony, type PublishState, type ReviewSummary } from '@manifest/core';
  import { readPublishedDrafts } from './home';
  import type { InertNode, PreviewService, SavedDraft, SourceRange } from '@manifest/editor';
  import { decodeBase64Url, type VerifierProfile } from '@manifest/protocol';
  import type { WebAuthnProof2 } from '@manifest/protocol/v2';
  import { standsAlone } from '@manifest/reader/standalone';
  import { tick } from 'svelte';
  import { AuthorCallError, errorMessage, type Author } from './author';
  import EditionCard from './EditionCard.svelte';
  import { EXPIRY_OPTIONS, expiresParam, expiryValue, type Expiry } from './expiry';
  import ExpiryField from './ExpiryField.svelte';
  import { lookOf, publicationSeed } from './look';
  import { keepWork } from './persistence';
  import { FILE_NOTE, LONG_LINK_NOTE } from './size';
  import { CHECK_PASSKEY, NOT_CHOSEN, PUBLISHING_LINE, cancelledLine, blockersOf, reviewedOf, expiresAtOf, type BlockerPlace, specPhaseOf, bundleFileName, bytes, count, phaseStatus, recoveryFor, reviewOf2, statusOf, type PublishStates, type Blocker, type Prepared, type PublishView, type Published } from './publish';
  import { fingerprint } from './publisher';
  import { editionFile, editionLink, latestEdition, neverPublished, readShelf, type EditionSource } from './shelf';
  import { assignDraft, type PickedBy } from './assign';
  import { standaloneFor } from './standalone-make';
  import { isPlaceholderTitle } from './start';
  import { PasskeyError, READ_FIRST, REPLACED, TOO_LARGE, armCeremony, armRead, committing, refusedAfterPrompt, type ArmedRead, type ArmedSign, type Performed } from './passkey';
  import { act, readNeeded } from './act';
  import { stoppedLine } from './wrong-key';
  import { identityKeys } from './gate';
  import { onChangedElsewhere, onReplaced } from './held';
  import { WITHDRAWN_TEXT, onWithdraw, withdrawn } from './withdraw';
  import Covers from './Covers.svelte';
  import { NOT_SIGNED_HERE, prepareEntry } from './unsigned';
  import type { ShortUi } from './short';
  import { reportSigned, usageBefore, type Before } from './usage';

  interface Props {
    author: Author;
    store: StudioStore;
    /** Compiles a draft to tell whether it is already published, when no preparation can say so before a read. */
    compile: Compile;
    /** The origin and RP ID the passkey prompts are for. */
    profile: VerifierProfile;
    states: PublishStates;
    /** Compiles the draft for blockers that point at a place in the text. */
    preview: PreviewService;
    /** The draft moved to a publication at a new revision; the editor continues from it. */
    onBound: (draft: SavedDraft) => void;
    /** Back to the title, or to the text at a range or at its start. */
    onReveal: (place: BlockerPlace, range: SourceRange | null) => void;
    /** A new edition was signed and stored from `draftId`. */
    onPublished: (publicationId: string, editionId: string | null, draftId: string) => void;
    /** Done: the dialog closes; the edition shown, if any, so home can mark it. */
    onDone: (editionId: string | null) => void;
    /** "Change look": the dialog has closed, and its prepared prompt is dropped; the caller opens this publication's look and comes back to Publish. */
    onLook: (publicationId: string) => void;
  }

  let { author, store, compile, profile, states, preview, onBound, onReveal, onPublished, onDone, onLook }: Props = $props();

  /** The prompt "Sign and publish" causes, prepared before it is enabled. */
  type Stage = { ceremony: HeadCeremony; armed: ArmedSign };
  let stage = $state.raw<Stage | null>(null);
  /** The read "Sign and publish" makes first when no ceremony can be prepared until the passkey is read (act.ts), armed when the dialog opens. */
  let reading = $state.raw<ArmedRead | null>(null);
  /** What the button's act publishes: the preparation and its review, from the ready view at the tap or after the act's read. */
  type Last = { prepared: Prepared; review: ReviewSummary };

  /**
   * `notSigned`: the ids among `choices` that no signature here covers, marked in "Publish to".
   * `alone`: the issue goes out without a publication (DESIGN 34.8), so `publication` is its own and is not named.
   */
  type Opened = { draft: SavedDraft; publication: CurrentLocalPublication; alone: boolean; choices: CurrentLocalPublication[]; notSigned: readonly string[]; nodes: readonly InertNode[] | null };
  /** Publish with no publication assumed (DESIGN 29.3 item 10): nothing is assigned or prepared until one is chosen by name. */
  type Asking = Omit<Opened, 'publication' | 'alone'>;
  /** "No publication" in "Publish to". Never a publication id. */
  const NONE = 'none';

  const fieldId = $props.id();
  /** "Short link" on the published issue, for an account that may make one (DESIGN 34.6): its code loads then. */
  let short = $state.raw<ShortUi | null>(null);
  $effect(() => {
    if (view.step === 'published') void import('./short-gate').then((gate) => gate.shortLinks(store, author.projectId)).then((ui) => (short = ui), () => {});
  });
  let dialog = $state<HTMLDialogElement>();
  let view = $state.raw<PublishView>({ step: 'preparing' });
  let opened = $state.raw<Opened | null>(null);
  let asking = $state.raw<Asking | null>(null);
  /** What "Publish to" lists: the publications to pick from, and "No publication". */
  const offered = $derived(asking ?? opened);
  let copyNote = $state('');
  let manualLink = $state<HTMLInputElement>();
  let showManual = $state(false);
  /** This entry's own length. It starts as the publication's default and changes this entry only. */
  let expiry = $state<Expiry>(null);
  let heading = $state<HTMLElement>();
  let signButton = $state<HTMLButtonElement>();
  let ticket = 0;

  /** Set once this tab's prompts are withdrawn (withdraw.ts): the prepared prompt is dropped and "Sign and publish" stays disabled. */
  let withdrawnLine = $state('');
  $effect(() =>
    onWithdraw((why) => {
      withdrawnLine = WITHDRAWN_TEXT[why];
      stage = null;
      ticket++;
    }),
  );

  // Another tab committed a change: the prepared prompt may be built on what moved, so it is
  // withdrawn and prepared again before "Sign and publish" is enabled (release review S3).
  $effect(() =>
    onChangedElsewhere(() => {
      if (withdrawnLine || !opened || (view.step !== 'ready' && view.step !== 'preparing' && view.step !== 'read-first')) return;
      stage = null;
      void prepare();
    }),
  );
  // A script's prepare replaced the ceremony core held for this button: core would refuse its commit
  // after the prompt had written the passkey, so the button waits for Try again.
  $effect(() =>
    onReplaced((id) => {
      if (stage?.ceremony.ceremonyId !== id || view.step !== 'ready') return;
      stage = null;
      ticket++;
      view = { step: 'failed', message: REPLACED, retry: 'prepare' };
    }),
  );

  const busy = $derived(view.step === 'preparing' || view.step === 'publishing' || view.step === 'reading');
  const status = $derived(withdrawnLine || statusOf(view));
  const look = $derived(opened ? lookOf(opened.publication.branding) : null);

  /** Opens for a draft the editor has just saved, on its way to `publication`. */
  export async function open(next: Opened, opener: HTMLElement | null) {
    opened = next;
    asking = null;
    expiry = next.publication.expiry ?? null;
    view = { step: 'preparing' };
    show(opener);
    if (next.alone) await bindAlone(next, next.publication);
    else await bindThenPrepare(next.publication, 'studio');
  }

  /** Opens for a draft with no publication to assume: "Publish to" with nothing chosen, and no prompt prepared. `none`: "No publication" was already picked. */
  export function ask(next: Asking, opener: HTMLElement | null, none = false) {
    opened = null;
    asking = next;
    ticket++;
    view = { step: 'choosing' };
    show(opener);
    if (none) void bindAlone(next, null);
  }

  /**
   * "No publication": the draft goes to a publication of its own, made now. `own` is the one it is in
   * already, kept when the draft says exactly what was published there (it is then shown, not signed
   * again); a changed draft is a new issue on its own.
   */
  async function bindAlone(from: Asking, own: CurrentLocalPublication | null) {
    const mine = ++ticket;
    view = { step: 'preparing' };
    stage = null;
    if (isPlaceholderTitle(from.draft.title)) {
      view = { step: 'blocked', blockers: [{ message: 'Give this issue another title.', range: null, place: 'title' }] };
      return;
    }
    try {
      const again = own !== null && !(await neverPublished(author)).has(own.publicationId) && (await alreadyPublished(from.draft.id, own.publicationId));
      const publication = again ? own : await standaloneFor(author, from.draft, own?.publicationId ?? null);
      if (mine !== ticket) return;
      opened = { ...from, publication, alone: true };
      asking = null;
      expiry = publication.expiry ?? null;
      await bindThenPrepare(publication, 'studio');
    } catch (error) {
      if (mine === ticket) view = { step: 'failed', message: errorMessage(error), retry: 'prepare' };
    }
  }

  function chooseNone() {
    const from = opened ?? asking;
    if (from) void bindAlone(from, null);
  }

  function show(opener: HTMLElement | null) {
    copyNote = '';
    showManual = false;
    stage = null;
    void armReading();
    if (dialog && !dialog.open) {
      // Whatever follows the dialog runs once it has closed and handed focus back.
      void openDialog(dialog, { opener, dismiss: 'explicit' }).then((how) => {
        if (how === 'done') onDone(view.step === 'published' ? view.published.editionId : null);
        if (how === 'reveal') onReveal(revealing.place, revealing.range);
        if (how === 'look' && opened) onLook(opened.publication.publicationId);
      });
      dialog.focus();
    }
  }

  /** The read of the passkey this browser signs with, armed before "Sign and publish" can need it. */
  async function armReading() {
    const [key] = await identityKeys(author).catch(() => []);
    reading = key && !withdrawn() ? armRead(profile, [key.credentialId]) : null;
  }

  /** The draft's first blocks, compiled after the dialog opened, for the card. */
  export function setNodes(draftId: string, nodes: readonly InertNode[] | null) {
    if (opened && opened.draft.id === draftId) opened = { ...opened, nodes };
    if (asking && asking.draft.id === draftId) asking = { ...asking, nodes };
  }

  /** Escape, the close button and Cancel all leave the same way: a published entry goes home like Done. */
  function leave() {
    dialog?.close(view.step === 'published' ? 'done' : 'dismiss');
  }

  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      leave();
    }
  }

  /** After a refused prompt the button is enabled again: focus returns to it, so Escape still works. */
  async function focusSign() {
    await tick();
    signButton?.focus();
  }

  /** `by`: who picked `publication`. Only a choice in "Publish to" is the writer's (DESIGN 29.3 item 11). */
  async function bindThenPrepare(publication: CurrentLocalPublication, by: PickedBy) {
    if (!opened) return;
    const mine = ++ticket;
    view = { step: 'preparing' };
    try {
      const { draft: stored } = await author.call('draft.read', { projectId: author.projectId, draftId: opened.draft.id });
      let draft = opened.draft;
      if (stored.publicationId !== publication.publicationId) {
        draft = await assignDraft(author, draft, publication.publicationId, by);
        onBound(draft);
      }
      if (mine !== ticket) return;
      opened = { ...opened, draft, publication };
      await prepare(mine);
    } catch (error) {
      if (mine === ticket) view = { step: 'failed', message: errorMessage(error), retry: 'prepare' };
    }
  }

  async function prepare(mine = ++ticket, outputFormat: 'url' | 'file' = 'url', notice: string | null = null): Promise<void> {
    if (!opened) return;
    const { draft } = opened;
    view = { step: 'preparing' };
    stage = null;
    const { projectId } = author;
    try {
      const { draft: stored } = await author.call('draft.read', { projectId, draftId: draft.id });
      if (mine !== ticket) return;
      // Before anything else is asked about this draft: core prepares this revision or none, so the publication holds from here.
      if (stored.publicationId !== opened.publication.publicationId) return chooseAgain(opened, stored);
      const prepared = await prepareEdition(stored.revision, outputFormat);
      if (mine !== ticket) return;
      if (prepared.state === 'blocked') {
        const compiled = await preview.compile(stored.markdown, new AbortController().signal).catch(() => null);
        view = { step: 'blocked', blockers: blockersOf(prepared.diagnostics, compiled?.diagnostics ?? []) };
        return;
      }
      const { result, review } = prepared;
      // Too large for a link (too many characters, or too many compressed bytes), but it may fit a file.
      if (outputFormat === 'url' && (review.sizes.overLimit || review.blockers.some((d) => d.code === 'SIZE_LIMIT'))) return prepare(mine, 'file', notice);
      // Anything else that stops this edition is shown in place of the button, before any passkey prompt.
      if (review.blockers.length > 0) {
        view = { step: 'blocked', blockers: blockersOf(review.blockers, []) };
        return;
      }
      // A reload after signing: this exact edition is already published, so show it instead of signing again.
      if (review.warnings.some((d) => d.code === 'repeats-latest-edition') && (await showLatest(mine))) return;
      if (!prepared.chosen) return chooseAgain(opened, stored);
      stage = { ceremony: prepared.ceremony, armed: armCeremony(profile, prepared.ceremony) };
      view = { step: 'ready', prepared: result, review, notice };
      if (notice) void focusSign();
    } catch (error) {
      if (mine !== ticket) return;
      // No write without a read of the passkey that still counts (MP2-227): the button's tap reads first.
      if (readNeeded(error)) {
        // A reload after signing: a draft that says exactly what its newest entry says shows that entry, with no prompt.
        if (opened && (await alreadyPublished(draft.id, opened.publication.publicationId))) {
          if (mine === ticket && (await showLatest(mine))) return;
        }
        // The card still shows the number the entry takes, from what this browser holds: if the read brings more, the act stops and the card says so.
        const held = opened ? await latestEdition(author, store, opened.publication.publicationId).catch(() => null) : null;
        if (mine !== ticket) return;
        view = { step: 'read-first', notice, number: (held?.size ?? 0) + 1 };
        if (notice) void focusSign();
        return;
      }
      const recovery = error instanceof AuthorCallError ? recoveryFor(error.error, null) : null;
      view = { step: 'failed', message: recovery?.message ?? errorMessage(error), retry: 'prepare' };
    }
  }

  /** The draft is not where it was chosen to go, as after another tab moved it: nothing is prepared until a publication is chosen again. */
  function chooseAgain({ draft, choices, notSigned, nodes }: Opened, stored: DataOf['draft.read']['draft']) {
    asking = { draft: { ...draft, title: stored.title, markdown: stored.markdown, revision: stored.revision as SavedDraft['revision'] }, choices, notSigned, nodes: stored.markdown === draft.markdown ? nodes : null };
    opened = null;
    view = { step: 'choosing' };
    if (stored.markdown === draft.markdown) return;
    void preview.compile(stored.markdown, new AbortController().signal).then(
      (compiled) => {
        if (compiled.ok && (opened ?? asking)?.draft.revision === stored.revision) setNodes(draft.id, compiled.nodes.slice(0, 3));
      },
      () => {},
    );
  }

  /** Whether this draft is in this publication and says exactly what an entry of it says (home.ts), read without a preparation. */
  async function alreadyPublished(draftId: string, publicationId: string): Promise<boolean> {
    const shelf = await readShelf(author, store).catch(() => null);
    const draft = shelf?.drafts.find((d) => d.id === draftId);
    if (!shelf || draft?.publicationId !== publicationId) return false;
    return (await readPublishedDrafts(author, store, compile, [draft], shelf.publications).catch(() => new Map())).has(draft.id);
  }

  type Preparation =
    | { state: 'blocked'; diagnostics: import('@manifest/core').Diagnostic[] }
    | { state: 'ready'; result: Prepared; review: ReviewSummary; ceremony: HeadCeremony; /** Whether an issue alone is entry 1 under its own title (DESIGN 34.8); always true for an issue of a publication. */ chosen: boolean };

  /** edition.prepare, with its review. A link carries the new edition alone; there is no catalog selection. */
  async function prepareEdition(expectedRevision: number, outputFormat: 'url' | 'file'): Promise<Preparation> {
    const { projectId } = author;
    const draftId = opened!.draft.id;
    const params = { projectId, draftId, expectedRevision, includeSource: false, outputFormat, ...expiresParam(expiry, opened!.publication.expiry) };
    const { publication, alone } = opened!;
    // What the head also signs that no signature here covers comes back on the ceremony; Covers.svelte draws it beside the button.
    const result = await prepareEntry(author, params);
    if (!result || result.state === 'unsigned') throw new Error('This changed. Try again.');
    if (result.state === 'blocked') return { state: 'blocked', diagnostics: result.diagnostics };
    const previous = await latestEdition(author, store, publication.publicationId).catch(() => null);
    const before = previous?.edition ?? (previous ? { editionId: '', number: previous.size, title: '' } : null);
    // What the review shows of this preparation, with the prompt's other lines as Covers.svelte words them.
    const lines = coverLines(result.ceremony, { named: null, marked: null, expiryLabel: (choice) => EXPIRY_OPTIONS.find((option) => option.value === expiryValue(choice))?.label });
    const review = reviewOf2(result, { publicationId: publication.publicationId, title: publication.title }, before);
    return {
      state: 'ready',
      result: { preparationId: result.preparationId, expiresAt: expiresAtOf(result), reviewed: reviewedOf(result, lines) },
      review,
      ceremony: result.ceremony,
      chosen: !alone || standsAlone(result.sequence, result.ceremony.covers.title, review.editionTitle),
    };
  }

  /** Shows the publication's newest edition as published. False when there is none to show. */
  async function showLatest(mine: number): Promise<boolean> {
    if (!opened) return false;
    const latest = await latestEdition(author, store, opened.publication.publicationId);
    if (mine !== ticket || !latest?.edition) return false;
    const { edition, source } = latest;
    const { exportedUrl, long, waits } = await linkOf(source, edition.editionId);
    view = {
      step: 'published',
      published: { source, editionId: edition.editionId, url: exportedUrl, number: edition.number, title: edition.title, date: edition.createdAt, expiresAt: edition.expiresAt ?? null, long, waits },
    };
    await focusHeading();
    return true;
  }

  async function linkOf(source: EditionSource, editionId: string): Promise<{ exportedUrl: string | null; long: boolean; waits: boolean }> {
    let waits = false;
    const exportedUrl = await editionLink(author, source, editionId).catch((error: unknown) => {
      waits = error instanceof AuthorCallError && error.error.diagnosticCode === 'head-unsigned';
      return null;
    });
    return { exportedUrl, long: !waits && (exportedUrl === null || exportedUrl.length > 8192), waits };
  }

  /**
   * The button's tap (act.ts): the prompt first, then what follows it. Where the session no longer
   * allows the prepared write, the same tap reads the passkey and then publishes, two prompts, but only
   * when the new preparation is what the review on the screen showed (MP-PUB-007). Otherwise the tap
   * ends after the read with the new review on the screen. "Check passkey" (no review could be
   * prepared before a read, as after a page load) always ends after its read: the review comes next.
   */
  function press() {
    if (!opened || withdrawnLine) return;
    if (view.step === 'continue') return view.run();
    if (view.step !== 'ready' && view.step !== 'read-first') return;
    let last: Last | null = view.step === 'ready' ? { prepared: view.prepared, review: view.review } : null;
    /** What the review on the screen showed at the tap; null when none was shown. */
    const reviewed = last?.prepared.reviewed ?? null;
    const keep = stage;
    const tapped = act(
      { profile, author, store },
      {
        ready: stage,
        reading,
        prepare: async () => {
          await prepare(++ticket);
          await tick();
          if (view.step !== 'ready' || !stage) return null;
          last = { prepared: view.prepared, review: view.review };
          return stage;
        },
        seen: () => reviewed !== null && last?.prepared.reviewed === reviewed,
        finish: (ready, performed) => finishPublish(ready as Stage, performed, last!),
        status: (line) => (view = { step: 'reading', line }),
        actLine: PUBLISHING_LINE,
      },
    );
    if (last) view = { step: 'publishing', phase: 'awaiting-proof', ...last };
    void tapped.then(
      (result) => {
        if (result.kind === 'stopped') {
          const line = stoppedLine(result.read.judged);
          // The read's preparation is on the screen, and it is not what was reviewed (or nothing was): its "Sign and publish" is one prompt.
          if (view.step === 'ready' && stage) {
            view = { ...view, notice: line };
            return void focusSign();
          }
          // The read changed what this would sign, or this browser may not write: the dialog shows what it has now.
          return void prepare(++ticket, 'url', line);
        }
        if (result.kind === 'continue' && last) {
          const shown = last;
          view = { step: 'continue', ...shown, run: () => void result.run().catch((error: unknown) => refused(error, shown, stage)) };
        }
      },
      (error: unknown) => refused(error, last, keep),
    );
  }

  /** What a refused prompt leaves: the same button with one line, prepared again when the refusal was the value's size. */
  function refused(error: unknown, last: Last | null, keep: Stage | null, wrote: boolean | null = false) {
    if (error instanceof PasskeyError && error.reason === 'too-large') return void prepare(++ticket, 'url', TOO_LARGE);
    if (error instanceof AuthorCallError && error.error.code === 'STALE_PREPARATION') return void prepare(++ticket, 'url', refusedAfterPrompt(wrote, 'Not published', recoveryFor(error.error, null).message));
    // This tab's prompts are withdrawn: the button stays as it is, under the tab's own line.
    if (error instanceof PasskeyError && error.reason === 'withdrawn' && (withdrawnLine || withdrawn())) return void (view = last ? { step: 'ready', ...last, notice: null } : { step: 'read-first', notice: null, number: null });
    // No prompt was made because what it would sign was not on the screen (shown.ts), or the session moved: prepared and drawn again.
    if (error instanceof PasskeyError && error.reason === 'withdrawn') return void prepare(++ticket, 'url', error.tap ? null : error.message);
    const message = error instanceof PasskeyError ? (error.reason === 'cancelled' ? cancelledLine() : 'The passkey could not be verified. Nothing was published.') : errorMessage(error);
    if (!last || !keep) {
      // A cancel at the read leaves no session change; at the write, the session the read made (32.18): either way the next tap starts again.
      void prepare(++ticket, 'url', message);
      return;
    }
    stage = keep;
    view = { step: 'ready', ...last, notice: message };
    void focusSign();
  }

  /** The prompt answered: edition.publish with the signature it made. */
  function finishPublish(ready: Stage, performed: Performed, last: Last): Promise<void> {
    const before = usageBefore(author, store, ready.ceremony);
    const params = { projectId: author.projectId, preparationId: last.prepared.preparationId, ceremonyId: ready.ceremony.ceremonyId, proof: performed.proof as WebAuthnProof2, written: performed.written };
    resend = () => {
      view = { step: 'ready', ...last, notice: null };
      void publishSigned(params, ready, before, last, performed);
    };
    return publishSigned(params, ready, before, last, performed);
  }

  /** A signed publish that could not be saved keeps its signature: Try again sends it once more, with no prompt. */
  let resend: (() => void) | null = null;

  /** edition.publish with the signature the tap made, and the session settled after it (passkey.ts `committing`). */
  async function publishSigned(params: { projectId: string; preparationId: string; ceremonyId: string; proof: WebAuthnProof2; written: boolean | null }, ready: Stage, before: Promise<Before | null>, last: Last, performed: Performed) {
    if (!opened) return;
    const { prepared, review } = last;
    const publication = opened.publication;
    const draftId = opened.draft.id;
    /** Whether the prompt wrote the passkey: a refusal from here on says so. */
    const wrote = ready.armed.write ? params.written : false;
    let phase: PublishState['phase'] | null = 'verifying';
    view = { step: 'publishing', phase: 'verifying', prepared, review };
    const stop = states.listen((state) => {
      phase = state.phase;
      if (state.phase !== 'failed' && state.phase !== 'signed-uncommitted' && state.phase !== 'published') view = { step: 'publishing', phase: state.phase, prepared, review };
    });
    try {
        const was = await before;
        const result = await committing(ready.armed.write, performed, () => author.call2('edition.publish', params));
        reportSigned(author, store, ready.ceremony, params.proof, was);
        const source: EditionSource = { publicationId: publication.publicationId };
        const isNew = review.catalog.flatMap((entry) => entry.editions).find((edition) => edition.isNew);
        view = {
          step: 'published',
          published: { source, editionId: result.editionId, url: result.url, number: isNew?.sequence ?? null, title: review.editionTitle, date: new Date().toISOString(), expiresAt: prepared.expiresAt, long: result.url === null || review.sizes.overWarning },
        };
        resend = null;
        void keepWork({ kind: 'edition-published' });
        onPublished(publication.publicationId, result.editionId, draftId);
        await focusHeading();
    } catch (error) {
      if (error instanceof AuthorCallError && error.error.code === 'STALE_PREPARATION') return refused(error, last, ready, wrote);
      const recovery = error instanceof AuthorCallError ? recoveryFor(error.error, phase, performed.asked) : null;
      if (recovery?.retry !== 'publish') resend = null;
      view = { step: 'failed', message: refusedAfterPrompt(wrote, 'Not published', recovery?.message ?? errorMessage(error)), retry: recovery?.retry ?? 'prepare' };
    } finally {
      stop();
    }
  }

  async function focusHeading() {
    await tick();
    heading?.focus();
  }

  /** Try again: prepare from the current draft, so the next tap has its prompt ready. A signed but unsaved edition is saved by core on that tap without signing again. */
  function retry() {
    if (view.step === 'failed' && view.retry === 'publish' && resend) return resend();
    resend = null;
    // "No publication" failed before there was one to prepare.
    if (!opened) return chooseNone();
    void prepare();
  }

  async function copyLink(published: Published) {
    if (!published.url) return;
    try {
      await navigator.clipboard.writeText(published.url);
      copyNote = 'Link copied.';
    } catch {
      copyNote = 'Copying was blocked. Copy the selected link.';
      showManual = true;
      await tick();
      manualLink?.focus();
      manualLink?.select();
    }
  }

  async function download(published: Published) {
    try {
      const blob = await editionFile(author, published.source, published.editionId);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = bundleFileName(published.title);
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      copyNote = 'Downloaded';
    } catch (error) {
      console.warn('The file could not be made', errorMessage(error));
      copyNote = 'The file could not be made. Try again.';
    }
  }

  let revealing: { place: BlockerPlace; range: SourceRange | null } = { place: 'text', range: null };
  const REVEAL: Record<BlockerPlace, string> = { title: 'Go to the title', text: 'Go to the text', image: 'Go to the image' };
  function reveal(place: BlockerPlace, range: SourceRange | null) {
    revealing = { place, range };
    dialog?.close('reveal');
  }

  /** Opens with a problem found before publishing starts, such as an empty draft. */
  export function showProblem(blocker: Blocker, opener: HTMLElement | null) {
    opened = null;
    asking = null;
    ticket++;
    view = { step: 'blocked', blockers: [blocker] };
    if (dialog && !dialog.open) {
      void openDialog(dialog, { opener, dismiss: 'explicit' }).then((how) => {
        if (how === 'reveal') onReveal(revealing.place, revealing.range);
      });
      dialog.focus();
    }
  }

  function choose(publicationId: string) {
    if (publicationId === NONE) return chooseNone();
    const from = opened ?? asking;
    const target = from?.choices.find((choice) => choice.publicationId === publicationId);
    if (!target || !from) return;
    // The target is the publication from now on, so a change to Expires before the bind finishes compares against its default.
    opened = { ...from, publication: target, alone: false };
    asking = null;
    expiry = target.expiry ?? null;
    void bindThenPrepare(target, 'writer');
  }

  function chooseExpiry(next: Expiry) {
    expiry = next;
    void prepare();
  }

  const shortPrint = (id: string) => fingerprint(decodeBase64Url(id));
</script>

<dialog class="mp-dialog" aria-labelledby="mp-publish-title" aria-describedby="mp-publish-status" bind:this={dialog} {onkeydown}>
  <button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close" disabled={busy} onclick={leave}
    >{@html iconMarkup('close')}</button
  >
  {#if view.step === 'published'}
    {@const published = view.published}
    <h2 class="mp-dialog-title" id="mp-publish-title" tabindex="-1" bind:this={heading}>Published</h2>
    <div class="mp-dialog-body">
      {#if opened && look}
        <EditionCard name={opened.alone ? null : opened.publication.title} {look} markSeed={!opened.alone && opened.publication.branding.publisherMark ? publicationSeed(opened.publication.publicationId) : null} title={published.title} nodes={opened.nodes} number={opened.alone ? null : published.number} date={published.date} expiresAt={published.expiresAt} />
      {/if}
      {#if published.waits}
        <p class="mp-notice" data-part="waits">{NOT_SIGNED_HERE}. Copy link on home signs it first.</p>
      {/if}
      {#if published.long}
        <p class="mp-notice">{published.url ? 'Too long for some apps. Send the file instead.' : 'This issue is too long for a link. Send the file.'}</p>
      {/if}
      {#if showManual && published.url}
        <div class="mp-field">
          <label class="mp-label" for="{fieldId}-link">Link</label>
          <input class="mp-input mp-mono" id="{fieldId}-link" readonly value={published.url} bind:this={manualLink} {@attach (element) => applyFieldKind(element, 'address')} data-part="link" />
        </div>
      {/if}
      <div data-part="issue-id" {@attach (element) => showId(element, { label: 'Issue ID', value: published.editionId })}></div>
      <p class="mp-hint" role="status" data-part="copy-status">{copyNote}</p>
    </div>
    {#if !published.waits}<div class="mp-dialog-actions">
      {#if published.url}
        <a class="mp-button" href={published.url} target="_blank" rel="noopener" data-part="open">{@html iconMarkup('open')}Open</a>
      {/if}
      {#if published.url}
        {#if short}<button type="button" class="mp-button" data-part="short-link-open" onclick={(event) => short?.openIssue(author, published.source, { editionId: published.editionId, number: opened?.alone ? null : published.number, title: published.title }, event.currentTarget)}>{@html iconMarkup('link')}Short link</button>{/if}
        <button type="button" class="mp-button mp-button-primary" data-link={published.url} onclick={() => copyLink(published)}>{@html iconMarkup('copy')}Copy link</button>
      {:else}
        <button type="button" class="mp-button mp-button-primary" onclick={() => download(published)}>{@html iconMarkup('download')}Download file</button>
      {/if}
    </div>{/if}
    <p class="mp-dialog-actions">{#if published.url && !published.waits}<button type="button" class="mp-button mp-button-text" onclick={() => download(published)}>Download file</button>{/if}<button type="button" class="mp-button mp-button-text" onclick={() => dialog?.close('done')}>Done</button></p>
  {:else}
    <h2 class="mp-dialog-title" id="mp-publish-title">Publish</h2>
    <div class="mp-dialog-body">
      {#if offered && view.step !== 'publishing'}
        <div class="mp-field">
          <label class="mp-label" for="{fieldId}-publish-to">Publish to</label>
          <select class="mp-input" id="{fieldId}-publish-to" value={opened ? (opened.alone ? NONE : opened.publication.publicationId) : ''} disabled={busy} onchange={(event) => choose(event.currentTarget.value)} data-part="publish-to">
            {#if asking}<option value="" disabled>{NOT_CHOSEN}</option>{/if}
            <!-- One no signature here covers carries home's mark beside its name, here and once it is chosen. -->
            {#each offered.choices as choice (choice.publicationId)}<option value={choice.publicationId}>{offered.notSigned.includes(choice.publicationId) ? `${choice.title} · ${NOT_SIGNED_HERE}` : choice.title}</option>{/each}
            <option value={NONE}>No publication</option>
          </select>
        </div>
      {/if}
      {#if opened && look}
        {@const isNew = view.step === 'ready' || view.step === 'publishing' ? view.review.catalog.flatMap((entry) => entry.editions).find((edition) => edition.isNew) : undefined}
        <EditionCard name={opened.alone ? null : opened.publication.title} {look} markSeed={!opened.alone && opened.publication.branding.publisherMark ? publicationSeed(opened.publication.publicationId) : null} title={opened.draft.title} nodes={opened.nodes} number={opened.alone ? null : (isNew?.sequence ?? (view.step === 'read-first' ? view.number : null))} />
        {#if view.step === 'preparing' || view.step === 'ready' || view.step === 'read-first'}
          <p><button type="button" class="mp-button mp-button-text" disabled={busy} onclick={() => dialog?.close('look')} data-part="change-look">Change look</button></p>
        {/if}
      {/if}

      {#if opened && (view.step === 'preparing' || view.step === 'ready' || view.step === 'publishing' || view.step === 'read-first')}
        <ExpiryField value={expiry} disabled={view.step === 'publishing'} onChange={chooseExpiry} />
        {#if opened.alone && expiry !== null}<p class="mp-hint" data-part="title-stays">The title stays in your account after the issue expires.</p>{/if}
      {/if}

      {#if view.step === 'blocked'}
        <p class="mp-notice" data-tone="error">{@html iconMarkup('warning')}<strong>Fix these first</strong></p>
        <ul class="mp-list" data-part="blockers">
          {#each view.blockers as blocker, index (index)}
            <li class="mp-notice">
              <span>{#if blocker.range}<strong>Line {blocker.range.start.line}</strong> {/if}{blocker.message}</span>
              {#if blocker.place}
                {@const place = blocker.place}
                <button type="button" class="mp-button mp-button-text" onclick={() => reveal(place, blocker.range)}>{REVEAL[place]}</button>
              {/if}
            </li>
          {/each}
        </ul>
      {:else if view.step === 'failed'}
        <p class="mp-notice" data-tone="error" role="alert" data-part="failure">{@html iconMarkup('warning')}<span>{view.message}</span></p>
      {:else if view.step !== 'choosing'}
        <p>It cannot be changed after it is signed.</p>
        {#if view.step === 'read-first' && !withdrawnLine}<p class="mp-hint" data-part="read-first">{READ_FIRST}</p>{/if}
        <!-- The card's masthead names the publication; without a card the line does. -->
        <Covers ceremony={stage?.ceremony} named={() => dialog?.querySelector('.mp-pub-name')} block />
        {#if withdrawnLine}
          <p class="mp-notice" data-tone="error" role="alert" data-part="withdrawn">{@html iconMarkup('warning')}<span>{withdrawnLine}</span></p>
        {:else if (view.step === 'ready' || view.step === 'read-first') && view.notice}
          <p class="mp-notice" data-tone="error" role="alert" data-part="failure">{@html iconMarkup('warning')}<span>{view.notice}</span></p>
        {/if}
        {#if view.step === 'ready' && view.review.sizes.overWarning}
          <p class="mp-notice">{view.review.outputFormat === 'file' ? FILE_NOTE : LONG_LINK_NOTE}</p>
        {/if}
      {/if}

      {#if (view.step === 'ready' || view.step === 'publishing') && opened}
        {@const review = view.review}
        {@const listing = review.catalog.find((entry) => entry.publicationId === review.publication.publicationId)}
        {@const newIndex = listing?.editions.findIndex((edition) => edition.isNew) ?? -1}
        {@const previous = newIndex > 0 ? listing?.editions[newIndex - 1] : undefined}
        <details class="mp-disclosure">
          <summary>{@html iconMarkup('caret')}Details</summary>
          <dl class="mp-facts" data-part="details">
            <dt>Fingerprint</dt>
            <dd>{shortPrint(review.publisherFingerprint)}</dd>
            <dt>Publisher ID</dt>
            <dd data-part="publisher-id" {@attach (element) => showId(element, { label: 'Publisher ID', value: review.publisherFingerprint })}></dd>
            <dt>Publication</dt>
            <dd>{opened.alone ? 'None' : review.publication.title}</dd>
            <dt>Issue</dt>
            <dd data-part="edition-title">{review.editionTitle}</dd>
            {#if !opened.alone}
              <dt>Follows</dt>
              <dd>{previous ? (previous.title ? `No. ${previous.sequence}, ${previous.title}` : `No. ${previous.sequence}`) : 'First issue'}</dd>
            {/if}
            <dt>In this link</dt>
            <dd>
              {#each review.catalog as entry (entry.publicationId)}
                <ol data-part="catalog">
                  {#each entry.editions as edition (edition.editionHash)}
                    <li value={edition.sequence}>{edition.title}{edition.isNew ? ' (new)' : edition.included ? '' : ' (not in this link)'}</li>
                  {/each}
                </ol>
              {/each}
            </dd>
            <dt>Source</dt>
            <dd>{review.sourceIncluded ? 'Markdown included' : 'Not included'}</dd>
            <dt>Shared as</dt>
            <dd>{review.outputFormat === 'url' ? 'Link' : 'File'}</dd>
            <dt>Link length</dt>
            <dd data-part="link-length">{count(review.sizes.urlCharacters)} of {count(review.sizes.limitCharacters)} characters. Some apps cut links over {count(review.sizes.warningCharacters)}.</dd>
            <dt>File size</dt>
            <dd>{bytes(review.sizes.compressedBytes)} compressed, {bytes(review.sizes.canonicalBytes)} before</dd>
          </dl>
        </details>
      {/if}
    </div>

    <div class="mp-dialog-actions">
      {#if view.step === 'blocked'}
        {@const first = view.blockers.find((b) => b.place) ?? null}
        <button type="button" class="mp-button mp-button-primary" onclick={() => reveal(first?.place ?? 'text', first?.range ?? null)}>Back to writing</button>
      {:else if view.step === 'failed'}
        <button type="button" class="mp-button" onclick={leave}>Cancel</button>
        <button type="button" class="mp-button mp-button-primary" onclick={retry}>Try again</button>
      {:else}
        <button type="button" class="mp-button" disabled={busy} onclick={leave}>Cancel</button>
        {@const armedNow = (view.step === 'ready' && stage !== null) || (view.step === 'read-first' && reading !== null) || view.step === 'continue'}
        {@const unarmed = !armedNow || withdrawnLine !== ''}
        <button type="button" class="mp-button mp-button-primary" disabled={unarmed} aria-disabled={unarmed ? 'true' : undefined} onclick={press} data-part="sign" bind:this={signButton}
          >{view.step === 'publishing' ? phaseStatus(view.phase) : view.step === 'reading' ? view.line : view.step === 'continue' ? 'Continue' : withdrawnLine || view.step === 'choosing' ? 'Sign and publish' : view.step === 'read-first' ? CHECK_PASSKEY : view.step === 'preparing' || (view.step === 'ready' && !stage) ? 'Getting ready' : 'Sign and publish'}</button
        >
      {/if}
    </div>
  {/if}
  <!-- One live region across every state, so each change is announced once. The button and the card show the same state. -->
  <p class="mp-visually-hidden" id="mp-publish-status" role="status" aria-live="polite" data-part="publish-status" data-phase={specPhaseOf(view)}>{status}</p>
</dialog>
