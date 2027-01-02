<script lang="ts">
  // "List of issues" in a publication's settings (DESIGN 34.6, 34.13): off or on, as the server holds
  // it, so every device sees one state. Each change is one passkey prompt. The list's key comes from
  // any link of the publication, so one of its issues is exported to read it. While the list is on, the
  // issues it lacks are made ready here, so adding them all is one tap and one prompt (34.19).
  import { untrack } from 'svelte';
  import type { StudioStore } from '@manifest/adapters-browser';
  import { iconMarkup } from '@manifest/brand';
  import { ShortError, listOff, listOn, listState, shortUrl, warm, type ListSecrets, type ShortDeps } from '@manifest/short/client';
  import { openItems } from '@manifest/short/item';
  import { addMany, isWaiting, lacks, prepareMany, readList, settle, type Missing, type Prepared } from '../../short/many';
  import type { ListState } from '@manifest/short/shape';
  import type { Author } from '../author';
  import { readShelf, unstored, type ShelfEdition } from '../shelf';
  import ShortUrl from './ShortUrl.svelte';
  import { isLinkKey, keptLinks, linkStore } from './kept';
  import { exportedLink, verifierOf } from './link';
  import { NextNonce } from './next-nonce.svelte';
  import { shortDeps, shortPage } from './signer';
  import { failureText } from './words';

  let { author, store, publisher, publicationId }: { author: Author; store: StudioStore; publisher: string; publicationId: string } = $props();

  const page = shortPage();
  type Current = { secrets: ListSecrets; state: ListState };
  let list = $state.raw<Current | null>(null);
  /** The issues the list lacks, ready to add; or that an answer was lost too recently to tell. Null while the list is read, and when it was not. */
  let adding = $state.raw<(Prepared & { deps: ShortDeps }) | 'waiting' | null>(null);
  let why = $state('');
  let busy = $state(false);
  let problem = $state('');
  const nonce = new NextNonce(() => shortDeps(store, author.projectId, page), untrack(() => publisher), (text) => (problem = text));

  /** Goes up when what is being read no longer matters. */
  let turn = 0;
  /** How many counts are under way: the timer starts none beside another, or a slow one would never finish. */
  let counting = 0;
  /** False once the Worker no longer had a short link this browser kept: new ones are made instead. */
  let reuse = true;

  const publication = async () => (await readShelf(author, store)).publications.find((item) => item.publicationId === publicationId);
  const kept = () => keptLinks(author.projectId).filter((link) => link.publicationId === publicationId);

  /** The list secrets of this publication, from the first of its issues that has a link. */
  async function secretsOf(): Promise<ListSecrets | { why: string }> {
    const item = await publication();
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
    await nonce.refresh();
    list = { secrets, state };
    void count(list);
  }

  async function* exported(editions: readonly ShelfEdition[], mine: number): AsyncGenerator<Missing | null> {
    for (const { editionId } of editions) {
      if (mine !== turn) return;
      const issue = await exportedLink(author, { publicationId }, editionId, page);
      if ('why' in issue || !issue.shown) yield null;
      else yield { editionId, link: issue.link, expiresAt: issue.verified.expiresAt === null ? null : new Date(issue.verified.expiresAt).toISOString(), linkKeys: [...issue.verified.authority.keys.keys()] };
    }
  }

  /** Reads the list as the Worker holds it, and makes the issues it lacks ready. */
  async function count({ secrets, state }: Current) {
    const mine = ++turn;
    if (adding !== 'waiting' || !state.on) adding = null;
    if (!state.on || !state.slug) return;
    const { generation } = state;
    counting++;
    try {
      const deps = await shortDeps(store, author.projectId, page);
      const asked = Date.now();
      const read = await readList(deps, state.slug, (items) => openItems(items, secrets.listKey, page, verifierOf(page)));
      const item = await publication();
      if (mine !== turn) return;
      const unsettled = await settle(deps, kept, read, generation, asked, linkStore(author.projectId));
      if (mine !== turn) return;
      if (unsettled) return void (adding = 'waiting');
      const granted = await warm(deps, publisher);
      if (!granted) throw new ShortError('not-allowed', 403);
      const editions = item?.editions ?? [];
      const { missing, left } = lacks(read.listing, editions, unstored(item?.log ?? null, editions));
      const ready = await prepareMany(deps, granted, { ...secrets, generation, publicationId }, exported(missing, mine), reuse ? kept() : [], linkStore(author.projectId));
      await nonce.refresh();
      if (mine === turn) adding = { ...ready, left: ready.left + left + (item?.log?.expired.length ?? 0), deps };
    } catch (error) {
      if (mine !== turn) return;
      adding = isWaiting(kept()) ? 'waiting' : null;
      if (!adding) problem ||= failureText(error);
    } finally {
      counting--;
    }
  }

  $effect(() => {
    untrack(() => void load().catch((error: unknown) => (problem = failureText(error))));
    const release = nonce.keep();
    const tick = setInterval(() => {
      if (list && adding === 'waiting' && counting === 0 && !isWaiting(kept())) void count(list);
    }, 30_000);
    // Another tab made, settled or removed short links: what is ready here may be in the list by now.
    // One batch is up to fifty of these events, and the list is read once for them all.
    let again: ReturnType<typeof setTimeout> | undefined;
    const elsewhere = ({ key }: StorageEvent) => {
      if (!isLinkKey(author.projectId, key) || busy) return;
      turn++;
      if (adding !== 'waiting') adding = null;
      clearTimeout(again);
      again = setTimeout(() => list && !busy && void count(list), 300);
    };
    addEventListener('storage', elsewhere);
    return () => {
      turn++;
      release();
      clearInterval(tick);
      clearTimeout(again);
      removeEventListener('storage', elsewhere);
    };
  });

  async function addAll() {
    const current = list;
    if (!current || busy || !adding || adding === 'waiting' || !adding.batch || !nonce.canSign()) return;
    const { deps, batch } = adding;
    busy = true;
    problem = '';
    try {
      await addMany(deps, publisher, batch, linkStore(author.projectId));
      void count(current);
    } catch (error) {
      adding = null;
      problem = failureText(error);
      if (error instanceof ShortError && error.code === 'not-found') reuse = false;
      await load().catch(() => {});
    }
    busy = false;
  }

  const issues = (n: number) => `${n} ${n === 1 ? 'issue' : 'issues'}`;
  const addText = ({ batch, missing }: Prepared) => (batch!.items.length < missing ? `Add ${batch!.items.length} of ${issues(missing)}` : missing === 1 ? 'Add 1 issue' : `Add all ${issues(missing)}`);

  /** The switch stays as the server has it until the change has been signed and taken. */
  async function change(event: MouseEvent) {
    event.preventDefault();
    const current = list;
    if (!current || busy || !nonce.canSign()) return;
    busy = true;
    problem = '';
    const { secrets, state } = current;
    try {
      const deps = await shortDeps(store, author.projectId, page);
      const next = state.on ? await listOff(deps, publisher, secrets, state.generation) : await listOn(deps, publisher, secrets, state.generation);
      list = { secrets, state: next };
      void nonce.refresh().catch(() => {});
      void count(list);
    } catch (error) {
      adding = null;
      problem = failureText(error);
      await load().catch(() => {});
    }
    busy = false;
  }
</script>

<div class="mp-field">
  <label class="mp-switch">List of issues <input type="checkbox" checked={list?.state.on ?? false} disabled={!list || busy || nonce.refreshing} onclick={change} data-part="short-list-switch" /></label>
  {#if list?.state.on && list.state.slug}
    <ShortUrl url={shortUrl(page.readerOrigin, list.state.slug, list.secrets.listKey)} label="Short link to the list" />
    {#if adding === 'waiting'}
      <p class="mp-hint" role="status" data-part="short-list-waiting">Studio got no answer. Try again in a few minutes.</p>
    {:else if adding}
      {#if adding.batch}
        <div class="mp-step-actions">
          <button type="button" class="mp-button mp-button-text" disabled={busy || nonce.refreshing} onclick={addAll} data-part="short-add-all">{addText(adding)}</button>
        </div>
      {:else if adding.left === 0}
        <p class="mp-hint" role="status" data-part="short-list-whole">Every issue is in the list.</p>
      {/if}
      {#if adding.left}<p class="mp-hint" data-part="short-list-left">{issues(adding.left)} cannot be added: expired, too long for a link, or on another device.</p>{/if}
    {:else if !problem}
      <p class="mp-hint" role="status">Checking…</p>
    {/if}
  {/if}
  {#if why}<p class="mp-hint">{why}</p>{:else if !list && !problem}<p class="mp-hint" role="status">Checking…</p>{/if}
  {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
</div>
