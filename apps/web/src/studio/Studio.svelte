<script lang="ts">
  // Studio's one document. Three pages inside it: home (`/`), the writing page (`/write?draft=…`) and a
  // publication's settings (`/settings?publication=…`), switched with the History API so Back, reload
  // and bookmarks work. Settings is opened from one of the other two, which stays as it was, out of
  // sight, until the writer is back on it. Starting a publication and publishing open over either. The editor owns the writing page; this
  // file owns everything that touches publishers, publications and editions.
  import type { StudioStore } from '@manifest/adapters-browser';
  import { htmlToMarkdown, keepAsLiteral } from '@manifest/content';
  import type { Compile, CurrentLocalPublication } from '@manifest/core';
  import type { VerifierProfile } from '@manifest/protocol';
  import type { CornerNote, DraftContent, DraftId, DraftPublication, InertNode, SavedDraft, SaveState } from '@manifest/editor';
  import { workerAnalysis } from '@manifest/editor';
  import Workspace from '@manifest/editor/Workspace.svelte';
  import { tick, untrack } from 'svelte';
  import type { Author } from './author';
  import type { Assertion } from './passkey';
  import type { WatchedCredentials } from './credentials';
  import { draftAssets, draftService } from './drafts';
  import type Home from './Home.svelte';
  import { notePublished } from './home';
  import { LAST_PUBLICATION_PREFIX, accountKey, readKey, writeKey } from './local-keys';
  import { lookOf, publicationSeed } from './look';
  import { rememberDraft } from './place';
  import { workerPreview } from './preview';
  import type PublishDialog from './PublishDialog.svelte';
  import { emptyDraftBlocker, type PublishStates } from './publish';
  import { StudioImages } from './images';
  import { learnedBudget } from './capacity';
  import { renderEdition, useAssets } from './render';
  import { pathOf, viewOf, type SettingsView, type View } from './route';
  import { SHELL } from '@manifest/brand';
  import type SettingsPage from './SettingsPage.svelte';
  import { latestEdition, listTargets, readShelf, settingsContext, type SettingsContext } from './shelf';
  import { FILE_NOTE } from './size';
  import { markedStandalone, standaloneIds, type Standalone } from './standalone';
  import { isNamed, routePublish, usualPublication } from './start';
  import { reportUnsavedWork } from './update';
  import { routeNotices } from '../sw/notice';

  interface Props {
    author: Author;
    store: StudioStore;
    compile: Compile;
    states: PublishStates;
    readerOrigin: string;
    view: View;
    buildNote: string | null;
    credentials: WatchedCredentials;
    /** The origin and RP ID, for every passkey prompt after the gate. */
    profile: VerifierProfile;
    /** "Switch account" (DESIGN 33.6): the read its tap started, for the gate to take as a "Sign in". */
    onSwitch: (reading: Promise<Assertion>) => void;
  }

  let { author, store, compile, states, readerOrigin, view: initialView, buildNote, credentials, profile, onSwitch }: Props = $props();

  /** Saves the open draft, before the page leaves for the gate (watch.ts). True when nothing is left unsaved. */
  export async function flush(): Promise<boolean> {
    return under.kind === 'write' ? !!(await workspace?.flush()) : true;
  }

  let view = $state.raw<View>(untrack(() => initialView));
  /** The page settings was opened from, or the page itself. */
  let under = $state.raw<Exclude<View, SettingsView>>(untrack(() => (initialView.kind === 'settings' ? { kind: 'home' } : initialView)));
  function show(next: View) {
    if (next.kind === 'settings') underScroll = window.scrollY;
    else under = next;
    view = next;
  }
  /** Where the page under settings was scrolled to, and what opened settings there. */
  let underScroll = 0;
  let settingsOpener: HTMLElement | null = null;
  /** The edition just published, marked on home until the writer moves on. */
  let justPublished = $state<string | null>(null);
  let publication = $state.raw<DraftPublication | null>(null);
  let ownPublication = $state.raw<CurrentLocalPublication | null>(null);
  /** The publication "Look" opens for the open draft: its own, else the one Publish would send it to. Null with no named publication. */
  let lookTarget = $state<string | null>(null);
  let publishNote = $state<string | null>(null);
  /** The site's own news for this tab (an update, working offline), shown under the corner, never over the writing. */
  let shellNote = $state.raw<CornerNote | null>(null);
  $effect(() => {
    routeNotices((notice) => (shellNote = notice ? { text: notice.text, action: notice.action ?? null } : null));
    return () => routeNotices(null);
  });
  const note = $derived<CornerNote | null>(shellNote ?? (publishNote ? { text: publishNote } : null));
  /** Starting a publication: on the way to publishing this draft, or a new one from home. */
  let starting = $state.raw<{ purpose: 'publish' | 'new'; draft: SavedDraft; nodes: readonly InertNode[] | null; rename: CurrentLocalPublication | null; standalone: Standalone } | null>(null);
  let workspace = $state<ReturnType<typeof Workspace>>();
  /** Home loads when it is first shown: the writing page, where most visits start, never needs it. */
  let HomePage = $state.raw<typeof Home | null>(null);
  let home = $state<ReturnType<typeof Home>>();
  $effect(() => {
    if (under.kind !== 'home' || HomePage) return;
    import('./Home.svelte').then(
      (loaded) => (HomePage = loaded.default),
      (error) => (console.warn(error), announce('Home could not open. Reload Studio.')),
    );
  });
  /** The publish dialog and the settings page load when first asked for, not with the page. */
  let PublishCard = $state.raw<typeof PublishDialog | null>(null);
  let publishDialog = $state<ReturnType<typeof PublishDialog>>();
  let Settings = $state.raw<typeof SettingsPage | null>(null);
  /** What the settings page shows, once read. */
  let settings = $state.raw<{ target: CurrentLocalPublication; context: SettingsContext; sample: { title: string; nodes: readonly InertNode[] | null }; showing: SettingsView['show'] } | null>(null);
  let announcement = $state('');
  /** The measured length of a link to the latest catalog; the next edition's link adds to it. */
  let linkBefore = 0;

  const draftId = $derived(under.kind === 'write' ? under.draftId : null);
  /** The publication this account published to last (per account, DESIGN 33.1). */
  const lastPublication = () => readKey(accountKey(LAST_PUBLICATION_PREFIX, author.projectId));
  /** Images on this page: optimized on this device, carried by the draft's saves, drawn from Blob URLs. */
  const images = new StudioImages(untrack(() => author), (message) => announce(message), learnedBudget);
  const imageTool = images.tool(() => linkBefore);
  const drafts = images.drafts(draftService(untrack(() => author)));
  $effect(() => useAssets(images.renderAsset));
  $effect(() => () => images.dispose());
  const preview = workerPreview(untrack(() => compile), () => (draftId ? draftAssets(author, draftId) : Promise.resolve([])));
  const conversions = { htmlToMarkdown, keepAsLiteral };
  /** Large drafts, imports and pastes are read off the page thread. */
  const analysis = workerAnalysis(() => new Worker(new URL('./analysis-worker.ts', import.meta.url), { type: 'module' }));

  function announce(text: string) {
    announcement = '';
    requestAnimationFrame(() => (announcement = text));
  }

  // ---- Pages ----

  /** Shows `next` and records it in the address; `push` adds a history entry, else it replaces the current one. */
  function go(next: View, how: 'push' | 'replace') {
    if (how === 'push') history.pushState({ fromHome: view.kind === 'home' }, '', pathOf(next));
    else history.replaceState(history.state, '', pathOf(next));
    show(next);
    window.scrollTo(0, 0);
  }

  $effect(() => {
    const onPop = () => {
      const left = view.kind === 'settings';
      show(viewOf(new URL(location.href)) ?? { kind: 'home' });
      if (left && view.kind !== 'settings') void settingsLeft();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  });

  function openDraft(id: DraftId) {
    justPublished = null;
    go({ kind: 'write', draftId: id }, 'push');
  }

  /** Home, after saving the open draft. Back to the entry home came from, so Back does not cycle. */
  async function goHome(marked: string | null = null) {
    if (view.kind === 'write' && !(await workspace?.flush())) return;
    justPublished = marked;
    if (history.state?.fromHome) history.back();
    else go({ kind: 'home' }, 'push');
  }

  async function newDraft() {
    try {
      openDraft((await drafts.create({ title: '', markdown: '' })).id);
    } catch (error) {
      console.warn(error);
      announce('The draft was not made. Try again.');
    }
  }

  // ---- The open draft's publication ----

  /** Reads what the open draft belongs to: its publication, its mark and the next number. */
  async function readContext() {
    if (!draftId) return;
    const { projectId } = author;
    try {
      const { draft } = await author.call('draft.read', { projectId, draftId });
      const { publications, notSigned } = await listTargets(author);
      const own = draft.publicationId ? publications.find((p) => p.publicationId === draft.publicationId) : undefined;
      ownPublication = own ?? null;
      // With no publication a signature here covers, Look still opens on the usual one: there it offers nothing and says to change the look from home.
      const { marked, apart } = await standaloneIds(author, store);
      const named = publications.filter((p) => isNamed(p) && !apart.has(p.publicationId));
      const usual = usualPublication(named, lastPublication(), notSigned) ?? usualPublication(named, lastPublication(), new Set());
      lookTarget = (own && isNamed(own) ? own : usual)?.publicationId ?? null;
      // A draft made to stand alone is written under no publication's name or number.
      if (!own || !isNamed(own) || marked.has(own.publicationId)) {
        publication = null;
        linkBefore = 0;
        return;
      }
      const latest = await latestEdition(author, store, own.publicationId);
      publication = { name: own.title, look: lookOf(own.branding), markSeed: publicationSeed(own.publicationId), nextNumber: (latest?.size ?? 0) + 1 };
    } catch (error) {
      console.warn(error);
      announce('This draft could not be opened. Reload Studio.');
    }
  }

  $effect(() => {
    const id = draftId;
    if (!id) return;
    rememberDraft(author.projectId, id);
    publication = null;
    publishNote = null;
    void untrack(readContext);
  });

  let sizeTimer: ReturnType<typeof setTimeout> | undefined;
  function onSaveState(save: SaveState, content: DraftContent) {
    reportUnsavedWork(save.status !== 'saved');
    if (save.status !== 'saved') return;
    clearTimeout(sizeTimer);
    sizeTimer = setTimeout(async () => {
      // Images are most of a link: the edition may no longer fit one at all.
      const fit = await images.fit(content.title, content.markdown, linkBefore).catch(() => null);
      // Only what changes how the edition is shared shows while writing. A long link is said at publish.
      publishNote = fit?.kind === 'file' ? FILE_NOTE : null;
    }, 600);
  }

  /**
   * The first blocks of a draft, compiled, for the cards and the look samples. A draft with no text has
   * none (an empty list, for which the look chooser shows its sample entry); null is a draft that did not compile.
   *
   * It compiles with the sampled draft's own pictures and reads them into the page first. The shared
   * `preview` knows only the draft open for writing, so from home, where none is open, a draft with a
   * picture did not compile and the card showed no text at all.
   */
  async function firstBlocks(draft: Pick<SavedDraft, 'id' | 'markdown'> | null): Promise<readonly InertNode[] | null> {
    if (!draft?.markdown.trim()) return [];
    const { id, markdown } = draft;
    // The draft open for writing already has its pictures here, and the image store's record of what it last
    // saved must not be rewritten under a save on its way. Only a draft sampled from elsewhere is read.
    if (id && id !== draftId) await images.open(id).catch(() => undefined);
    const sampler = workerPreview(compile, () => (id ? draftAssets(author, id) : Promise.resolve([])));
    const compiled = await sampler.compile(markdown, new AbortController().signal).catch(() => null);
    return compiled?.ok ? compiled.nodes.slice(0, 3) : null;
  }

  // ---- Publishing ----

  /** The publish dialog, loaded and mounted on first use. Resolves before any passkey prompt, which only the dialog's own button starts. */
  async function publishCard() {
    try {
      if (!PublishCard) {
        PublishCard = (await import('./PublishDialog.svelte')).default;
        await tick();
      }
    } catch (error) {
      console.warn(error);
      announce('Publish could not open. Try again.');
    }
    return publishDialog;
  }

  async function publish(draft: SavedDraft) {
    const opener = document.querySelector<HTMLElement>('.mp-corner-primary');
    const empty = emptyDraftBlocker(draft);
    if (empty) return (await publishCard())?.showProblem(empty, opener);
    // The card's sample compiles in the background, so a slow compile never holds the dialog back.
    const sample = firstBlocks(draft);
    try {
      const standalone = await standaloneIds(author, store);
      const route = await routePublish(author, draft.id, lastPublication(), standalone);
      if (route.kind === 'start') {
        starting = { purpose: 'publish', draft, nodes: null, rename: route.rename, standalone };
        void sample.then((nodes) => {
          if (starting?.draft.id === draft.id) starting = { ...starting, nodes };
        });
        return;
      }
      const card = await publishCard();
      void sample.then((nodes) => card?.setNodes(draft.id, nodes));
      if (route.kind === 'choose') card?.ask({ draft, choices: route.choices, notSigned: route.notSigned, nodes: null }, opener);
      else await card?.open({ draft, publication: route.publication, alone: standalone.marked.has(route.publication.publicationId), choices: route.choices, notSigned: route.notSigned, nodes: null }, opener);
    } catch (error) {
      console.warn(error);
      announce('Publish could not open. Try again.');
    }
  }

  /** A sample for the look chooser when no draft is open: the most recent draft (of `publicationId` when given), or nothing. */
  async function sampleDraft(publicationId: string | null): Promise<SavedDraft> {
    const { items } = await author.call('draft.list', { projectId: author.projectId, publicationId: null, cursor: null, limit: 50 });
    const pick = items.find((item) => publicationId === null || item.publicationId === publicationId);
    if (!pick) return { id: '' as DraftId, title: '', markdown: '', revision: 0 as SavedDraft['revision'] };
    return readDraft(pick.id);
  }

  async function readDraft(id: string): Promise<SavedDraft> {
    const { draft } = await author.call('draft.read', { projectId: author.projectId, draftId: id });
    return { id: draft.id as DraftId, title: draft.title, markdown: draft.markdown, revision: draft.revision as SavedDraft['revision'] };
  }

  async function newPublication() {
    try {
      const draft = await sampleDraft(null);
      starting = { purpose: 'new', draft, nodes: null, rename: null, standalone: await standaloneIds(author, store) };
      void firstBlocks(draft).then((nodes) => {
        if (starting?.draft.id === draft.id) starting = { ...starting, nodes };
      });
    } catch (error) {
      console.warn(error);
      announce('The publication was not made. Try again.');
    }
  }

  async function started(made: CurrentLocalPublication) {
    const draft = starting?.draft;
    const purpose = starting?.purpose;
    starting = null;
    if (purpose === 'new') {
      await home?.refresh();
      return;
    }
    await readContext();
    // The draft is saved and unchanged: go on to publish it.
    const saved = await workspace?.flush();
    if (saved ?? draft) void publish(saved ?? draft!);
  }

  /** "No publication" from the step that would have started one: the publish dialog, already on it. */
  async function publishAlone() {
    const draft = starting?.draft;
    const nodes = starting?.nodes ?? null;
    starting = null;
    if (!draft) return;
    const card = await publishCard();
    card?.ask({ draft, choices: [], notSigned: [], nodes }, document.querySelector<HTMLElement>('.mp-corner-primary'), true);
  }

  /** A publication's settings, from home; or its look alone, from the writing page, Preview or Publish, with the open draft as its sample. */
  async function openSettings(publicationId: string, show: SettingsView['show'], opener: HTMLElement | null) {
    if (under.kind === 'write' && !(await workspace?.flush())) return;
    settingsOpener = opener;
    go({ kind: 'settings', publicationId, show }, 'push');
  }

  /**
   * Reads what the settings page shows from the address alone, so a reload or Forward opens it too. It is
   * read as home reads it, so a publication with no entry saves with no prompt and a published one
   * keeps Save, then Sign. An address of a publication this account does not hold goes home.
   */
  async function readSettings(asked: SettingsView) {
    try {
      const item = (await readShelf(author, store)).publications.find((candidate) => candidate.publicationId === asked.publicationId);
      if (!item?.publication) return go({ kind: 'home' }, 'replace');
      const draft = under.kind === 'write' ? await readDraft(under.draftId) : await sampleDraft(asked.publicationId).catch(() => null);
      const nodes = await firstBlocks(draft);
      Settings ??= (await import('./SettingsPage.svelte')).default;
      if (view === asked) settings = { target: item.publication, context: settingsContext(item), sample: { title: draft?.title ?? '', nodes }, showing: asked.show };
    } catch (error) {
      console.warn(error);
      leaveSettings();
      announce('Settings could not open. Try again.');
    }
  }
  $effect(() => {
    const asked = view;
    if (asked.kind !== 'settings') return;
    void untrack(() => readSettings(asked));
    return () => (settings = null);
  });

  /** Back to the page settings was opened from. */
  function leaveSettings() {
    if (view.kind !== 'settings') return;
    if (history.state && 'fromHome' in history.state) history.back();
    else go(under, 'replace');
  }

  /** Publish waits behind the look it opened: it opens again when the look is left, saved or not. */
  let publishAfterLook = false;

  async function settingsLeft() {
    await tick();
    window.scrollTo(0, underScroll);
    settingsOpener?.focus({ preventScroll: true });
    settingsOpener = null;
    if (!publishAfterLook) return;
    publishAfterLook = false;
    const draft = await workspace?.flush();
    if (draft) void publish(draft);
  }

  async function published(publicationId: string, editionId: string | null, publishedDraft: string) {
    // An issue without a publication leaves the last one used as it was.
    if (!markedStandalone(author.projectId).has(publicationId)) writeKey(accountKey(LAST_PUBLICATION_PREFIX, author.projectId), publicationId);
    void readContext();
    const { draft } = await author.call('draft.read', { projectId: author.projectId, draftId: publishedDraft }).catch(() => ({ draft: null }));
    if (draft && editionId) notePublished({ id: draft.id as DraftId, revision: draft.revision }, editionId);
  }
</script>

<div class={SHELL.page} hidden={view.kind === 'settings'}>
{#if under.kind === 'write'}
  <Workspace
    bind:this={workspace}
    draftId={under.draftId}
    {drafts}
    {analysis}
    {preview}
    assets={images.resolver}
    images={imageTool}
    {publication}
    {renderEdition}
    {conversions}
    {note}
    onOpenShelf={() => void goHome()}
    onPublish={publish}
    onLook={lookTarget ? (opener) => void openSettings(lookTarget!, 'look', opener) : undefined}
    {onSaveState}
    onDraftChange={(id) => go({ kind: 'write', draftId: id }, 'replace')}
  />
{:else if HomePage}
  <HomePage
    bind:this={home}
    {author}
    {store}
    {compile}
    {note}
    docs={`${readerOrigin}/docs`}
    {buildNote}
    {credentials}
    {profile}
    {justPublished}
    onOpenDraft={openDraft}
    onNewDraft={newDraft}
    onSettings={(publication, opener) => void openSettings(publication.publicationId, 'all', opener)}
    onNewPublication={newPublication}
    {onSwitch}
  />
{/if}
</div>

{#if PublishCard}
<PublishCard
  bind:this={publishDialog}
  {author}
  {store}
  {compile}
  {profile}
  {states}
  {preview}
  onBound={(draft) => {
    workspace?.rebase(draft);
    void readContext();
  }}
  onReveal={(place, range) => (place === 'title' ? workspace?.focusTitle() : place === 'image' ? void workspace?.describeImage() : void workspace?.reveal(range))}
  onPublished={published}
  onDone={(editionId) => void goHome(editionId)}
  onLook={(publicationId) => {
    publishAfterLook = true;
    void openSettings(publicationId, 'look', document.querySelector<HTMLElement>('.mp-corner-primary'));
  }}
/>
{/if}

{#if Settings && settings}
<div class={SHELL.page}>
<Settings
  {...settings}
  {author}
  {store}
  {profile}
  onRead={(read) => home?.took(read)}
  onSaved={async (updated) => {
    announce('Saved.');
    if (ownPublication?.publicationId === updated.publicationId) void readContext();
    await home?.refresh();
  }}
  onDeleted={() => {
    announce('Deleted.');
    void home?.refresh();
  }}
  onLeave={leaveSettings}
/>
</div>
{/if}

{#if starting}
  {#await import('./StartPublication.svelte') then { default: StartPublication }}
    <StartPublication
      {author}
      draft={starting.draft}
      nodes={starting.nodes}
      rename={starting.rename}
      standalone={starting.standalone.apart}
      onAlone={starting.purpose === 'publish' ? () => void publishAlone() : undefined}
      onDone={started}
      onCancel={() => (starting = null)}
    />
  {/await}
{/if}

<div class="mp-visually-hidden" role="status" aria-live="polite">{announcement}</div>
