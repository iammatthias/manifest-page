<script lang="ts">
  // "Short link" for one issue (DESIGN 34.6, 34.14 item 2): make one, copy the ones this browser made,
  // list or unlist them while the publication's list is on, and remove them. Each change is one passkey
  // prompt. The list's state is read from the server, so every device sees the same one.
  import { untrack } from 'svelte';
  import type { StudioStore } from '@manifest/adapters-browser';
  import { iconMarkup, openDialog } from '@manifest/brand';
  import { decodeBase64Url } from '@manifest/protocol';
  import { ShortError, addToList, canList, isSettled, listState, removeShortLink, shorten, unlist, warm, type KeptShortLink } from '@manifest/short/client';
  import type { ListState } from '@manifest/short/shape';
  import type { Author } from '../author';
  import type { EditionSource } from '../shelf';
  import ShortUrl from './ShortUrl.svelte';
  import { dropLink, keepLink, keptLinks, linkStore } from './kept';
  import { exportedLink, type Exported } from './link';
  import { NextNonce } from './next-nonce.svelte';
  import { shortDeps, shortPage } from './signer';
  import { failureText } from './words';

  interface Props {
    author: Author;
    store: StudioStore;
    publisher: string;
    source: EditionSource;
    /** `number` is null for an issue without a publication, which has no list (DESIGN 34.8). */
    edition: { editionId: string; number: number | null; title: string };
    opener: HTMLElement;
    onClosed: () => void;
  }
  let { author, store, publisher, source, edition, opener, onClosed }: Props = $props();

  type Ready = Exported & { state: ListState; listable: ReadonlySet<string> };
  const page = shortPage();
  let dialog = $state<HTMLDialogElement>();
  let ready = $state.raw<Ready | null>(null);
  let why = $state('');
  let links = $state.raw<KeptShortLink[]>([]);
  /** No short link of this issue is known to work, so "Make short link" is offered. */
  const none = $derived(links.every((link) => link.unconfirmed));
  let busy = $state(false);
  let problem = $state('');
  const nonce = new NextNonce(() => shortDeps(store, author.projectId, page), untrack(() => publisher), (text) => (problem = text));
  /** No tap can sign now. */
  const held = $derived(busy || nonce.refreshing);
  /** The short link "Remove short link" asks about. */
  let removing = $state.raw<KeptShortLink | null>(null);

  const here = () => keptLinks(author.projectId).filter((link) => link.editionId === edition.editionId);

  async function load() {
    links = here();
    // A link made before can be removed whatever the issue's state is now, so its nonce does not wait for an export.
    void recheck(null).catch(() => {});
    const exported = await exportedLink(author, source, edition.editionId, page);
    if ('why' in exported) return void (why = exported.why);
    const deps = await shortDeps(store, author.projectId, page);
    const state = edition.number === null ? { on: false, generation: 0, slug: null } : await listState(deps, publisher, exported.list.locator);
    await recheck({ ...exported, state });
  }

  /** The next tap's nonce, and which links the keys it accepts can list. */
  async function recheck(current: Omit<Ready, 'listable'> | null = ready) {
    await nonce.refresh();
    if (!current) return;
    const deps = await shortDeps(store, author.projectId, page);
    const granted = await warm(deps, publisher);
    ready = { ...current, listable: new Set(granted ? here().filter((link) => canList(deps, granted, link)).map((link) => link.slug) : []) };
  }

  $effect(() => {
    if (!dialog) return;
    void openDialog(dialog, { opener });
    untrack(() => void load().catch((error: unknown) => (problem = failureText(error))));
    return nonce.keep();
  });

  async function act(work: () => Promise<void>) {
    if (busy || !nonce.canSign()) return;
    busy = true;
    problem = '';
    try {
      await work();
    } catch (error) {
      problem = failureText(error);
    }
    links = here();
    // Ready for the next tap. A refusal can mean the list changed on another device: read it again.
    void (problem ? load() : recheck()).catch(() => {});
    busy = false;
  }

  const make = (current: Ready) =>
    act(async () => {
      const deps = await shortDeps(store, author.projectId, page);
      const { verified, link, list, state } = current;
      await shorten(deps, {
        publisher,
        link,
        publicationId: source.publicationId,
        editionId: edition.editionId,
        expiresAt: verified.expiresAt === null ? null : new Date(verified.expiresAt).toISOString(),
        linkKeys: [...verified.authority.keys.keys()],
        list: state.on ? { ...list, generation: state.generation } : null,
      }, linkStore(author.projectId));
    });

  const add = (current: Ready, kept: KeptShortLink) =>
    act(async () => {
      const deps = await shortDeps(store, author.projectId, page);
      const { generation } = current.state;
      await addToList(deps, publisher, kept, { ...current.list, generation }, decodeBase64Url(kept.key));
      keepLink(author.projectId, { ...kept, listed: generation });
    });

  const takeOff = (kept: KeptShortLink) =>
    act(async () => {
      await unlist(await shortDeps(store, author.projectId, page), publisher, kept.slug);
      keepLink(author.projectId, { ...kept, listed: null });
    });

  const remove = (kept: KeptShortLink) =>
    act(async () => {
      try {
        await removeShortLink(await shortDeps(store, author.projectId, page), publisher, kept.slug);
      } catch (error) {
        // Already gone, as after an admin removed this account's short links, or never made: only this browser's copy is left.
        if (!(error instanceof ShortError && error.code === 'not-found')) throw error;
        if (!isSettled(kept)) throw new ShortError('not-settled', 0);
      }
      dropLink(author.projectId, kept.slug);
      removing = null;
    });

  const listedNow = (current: Ready, kept: KeptShortLink) => !kept.unconfirmed && current.state.on && kept.listed === current.state.generation;
</script>

<dialog class="mp-dialog" aria-labelledby="mp-short-title" data-part="short-dialog" bind:this={dialog} onclose={onClosed}>
  <button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close" disabled={busy} onclick={() => dialog?.close()}>{@html iconMarkup('close')}</button>
  <h2 class="mp-dialog-title" id="mp-short-title">{removing ? 'Remove short link' : 'Short link'}</h2>
  <div class="mp-dialog-body">
    {#if removing}
      <p>This short link stops working. The full link still works.</p>
      <p class="mp-hint">{removing.slug}</p>
    {:else}
      <p class="mp-hint" data-part="short-issue">{edition.number === null ? '' : `No. ${edition.number} · `}{edition.title || 'Untitled'}</p>
      {#if why}<p data-part="short-why">{why}</p>{/if}
      {#each links as kept (kept.slug)}
        <div class="mp-field" data-part="short-link" data-listed={ready && listedNow(ready, kept) ? '' : undefined}>
          <ShortUrl url={kept.url} label="Short link" />
          {#if kept.unconfirmed}
            <p class="mp-hint" role="status" data-part="short-unconfirmed">Studio got no answer when it made this short link. Open it to check that it works.</p>
          {:else if ready}
            {@const current = ready}
            {#if listedNow(current, kept)}<p class="mp-hint">In the list of issues.</p>{/if}
          {/if}
          <div class="mp-step-actions">
            {#if ready && !kept.unconfirmed}
              {@const current = ready}
              {#if listedNow(current, kept)}
                <button type="button" class="mp-button mp-button-text" disabled={held} onclick={() => takeOff(kept)} data-part="short-unlist">Remove from list</button>
              {:else if current.state.on && current.listable.has(kept.slug)}
                <button type="button" class="mp-button mp-button-text" disabled={held} onclick={() => add(current, kept)} data-part="short-add">Add to list</button>
              {:else if current.state.on}
                <button type="button" class="mp-button mp-button-text" disabled={held} onclick={() => make(current)} data-part="short-remake">Make a new short link</button>
              {/if}
            {/if}
            <button type="button" class="mp-button mp-button-text mp-button-danger" disabled={busy} onclick={() => ((problem = ''), (removing = kept))} data-part="short-remove">Remove short link</button>
          </div>
        </div>
      {/each}
      {#if !ready && !why && !problem}<p class="mp-hint" role="status">Checking…</p>{/if}
      {#if ready?.state.on && none}<p class="mp-hint">A new short link joins the list of issues.</p>{/if}
    {/if}
    {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
  </div>
  <div class="mp-dialog-actions">
    {#if removing}
      {@const kept = removing}
      <button type="button" class="mp-button" disabled={busy} onclick={() => ((problem = ''), (removing = null))}>Cancel</button>
      <button type="button" class="mp-button mp-button-danger" disabled={held} onclick={() => remove(kept)} data-part="short-remove-confirm">{@html iconMarkup('passkey')}Remove</button>
    {:else}
      <button type="button" class="mp-button" disabled={busy} onclick={() => dialog?.close()}>Close</button>
      {#if ready && none}
        {@const current = ready}
        <button type="button" class="mp-button mp-button-primary" disabled={held} onclick={() => make(current)} data-part="short-make">{@html iconMarkup('passkey')}Make short link</button>
      {/if}
    {/if}
  </div>
</dialog>
