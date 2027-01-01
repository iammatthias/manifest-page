<script lang="ts">
  // "List of issues" in a publication's settings (DESIGN 34.6, 34.13): off or on, as the server holds
  // it, so every device sees one state. Each change is one passkey prompt. The list's key comes from
  // any link of the publication, so one of its issues is exported to read it.
  import { untrack } from 'svelte';
  import type { StudioStore } from '@manifest/adapters-browser';
  import { iconMarkup } from '@manifest/brand';
  import { listOff, listOn, listState, shortUrl, warm, type ListSecrets } from '../../short/client';
  import type { ListState } from '../../short/shape';
  import type { Author } from '../author';
  import { readShelf } from '../shelf';
  import ShortUrl from './ShortUrl.svelte';
  import { exportedLink } from './link';
  import { shortDeps, shortPage } from './signer';
  import { failureText } from './words';

  let { author, store, publisher, publicationId }: { author: Author; store: StudioStore; publisher: string; publicationId: string } = $props();

  const page = shortPage();
  let list = $state.raw<{ secrets: ListSecrets; state: ListState } | null>(null);
  let why = $state('');
  let busy = $state(false);
  let problem = $state('');

  /** The list secrets of this publication, from the first of its issues that has a link. */
  async function secretsOf(): Promise<ListSecrets | { why: string }> {
    const item = (await readShelf(author, store)).publications.find((publication) => publication.publicationId === publicationId);
    let refused = 'Publish an issue first.';
    for (const edition of item?.editions.filter((held) => held.whole) ?? []) {
      const exported = await exportedLink(author, { publicationId }, edition.editionId, page);
      if (!('why' in exported)) return exported.list;
      refused = exported.why;
    }
    return { why: refused };
  }

  async function load() {
    const secrets = await secretsOf();
    if ('why' in secrets) return void (why = secrets.why);
    const deps = await shortDeps(store, author.projectId, page);
    const state = await listState(deps, publisher, secrets.locator);
    await warm(deps, publisher);
    list = { secrets, state };
  }

  $effect(() => untrack(() => void load().catch((error: unknown) => (problem = failureText(error)))));

  /** The switch stays as the server has it until the change has been signed and taken. */
  async function change(event: MouseEvent) {
    event.preventDefault();
    const current = list;
    if (!current || busy) return;
    busy = true;
    problem = '';
    const { secrets, state } = current;
    try {
      const deps = await shortDeps(store, author.projectId, page);
      const next = state.on ? await listOff(deps, publisher, secrets, state.generation) : await listOn(deps, publisher, secrets, state.generation);
      list = { secrets, state: next };
      void warm(deps, publisher).catch(() => {});
    } catch (error) {
      problem = failureText(error);
      await load().catch(() => {});
    }
    busy = false;
  }
</script>

<div class="mp-field">
  <label class="mp-switch">List of issues <input type="checkbox" checked={list?.state.on ?? false} disabled={!list || busy} onclick={change} data-part="short-list-switch" /></label>
  {#if list?.state.on && list.state.slug}
    <ShortUrl url={shortUrl(page.readerOrigin, list.state.slug, list.secrets.listKey)} label="Short link to the list" />
    <p class="mp-hint">Lists only the issues you add. Choose Short link in an issue's menu to add it.</p>
  {/if}
  {#if why}<p class="mp-hint">{why}</p>{:else if !list && !problem}<p class="mp-hint" role="status">Checking…</p>{/if}
  {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
</div>
