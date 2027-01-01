<script lang="ts">
  // One edition on home: its number, title and date, which open it as a draft's row opens the draft,
  // Copy link as its one visible action, and one "More" menu holding Open, Download file, "Write a new issue from this" while a draft still says
  // exactly what this edition says, and Delete, which asks once: for an entry a signature here covers
  // its "Delete" is one passkey prompt, prepared while the confirm is open (DESIGN 29.6, MP2-216), and
  // an entry no signature covers is dropped with no prompt. Open is a link to exactly the address
  // Copy link copies, so the browser navigates within the tap, with no script between the tap and the new tab.
  // While its publication's head lacks its proof (27.4), Copy link, Open and Download file sign it:
  // the first tap is that one prompt, prepared before the buttons are enabled, and the next tap shares.
  import { iconMarkup, menu, openDialog, showId } from '@manifest/brand';
  import { untilText, whenText } from './shelf';
  import type { Ceremony } from '@manifest/core';
  import Covers from './Covers.svelte';
  import { NOT_SIGNED_HERE } from './unsigned';

  interface Props {
    /** `whole`: this browser holds what a link of it needs; otherwise it is known by title and date only. */
    edition: { editionId: string; number: number; title: string; createdAt: string; whole: boolean; expiresAt?: string };
    justPublished: boolean;
    /** The link, null when the edition is too long for one, undefined until it is made. */
    link: string | null | undefined;
    /** True while a draft still says exactly what this edition says. */
    canWriteFrom: boolean;
    /**
     * The publication's head lacks its proof, so there is no link or file to give yet: each share
     * button signs it instead, enabled once its prompt is `ready`.
     */
    signing: { ready: boolean; run: () => void } | null;
    /** No signature here covers this entry (DESIGN 29.11): its row carries the mark. */
    notSigned: boolean;
    /** An issue without a publication has no number to go by: its title names it. */
    alone?: boolean;
    /** The settings of the publication an issue without one is in, which has no heading of its own to hold them. */
    onSettings?: ((opener: HTMLElement) => void) | undefined;
    /** What deleting it drops with it, said in the confirm: the entries after it no signature here covers (DESIGN 29.3 item 6). */
    alsoDeletes: string | null;
    onCopy: () => void;
    onDownload: () => void;
    onWriteFrom: () => void;
    /** "Short link", for an account that may make one (short-gate.ts). */
    onShortLink: ((opener: HTMLElement) => void) | null;
    /**
     * The delete this row's confirm offers. `signs`: a signature here covers the entry, so "Delete"
     * is one passkey prompt that signs its deletion and writes the passkey, enabled once `ready`.
     * `ceremony`: that prompt's ceremony, from which the confirm draws the publication and what else it signs.
     */
    deletion: { signs: boolean; ready: boolean; ceremony: Ceremony | null };
    /** The confirm opened: prepare its delete. */
    onAsk: () => void;
    /** The confirm closed. */
    onDismiss: () => void;
    /** The tap on "Delete": its prompt is the first thing it does. Resolves to what went wrong, or null once the entry is deleted. */
    onDelete: () => Promise<string | null>;
    /** The link is about to be needed: make it ahead of the click. */
    onWarm: () => void;
  }

  let { edition, justPublished, link, canWriteFrom, signing, notSigned, alone = false, onSettings, alsoDeletes, deletion, onCopy, onDownload, onWriteFrom, onShortLink, onAsk, onDismiss, onDelete, onWarm }: Props = $props();

  let dialog = $state<HTMLDialogElement>();
  let phase = $state<'asking' | 'deleting' | { failed: string }>('asking');
  const title = $derived(edition.title || 'Untitled');

  function ask() {
    if (!dialog) return;
    phase = 'asking';
    onAsk();
    void openDialog(dialog, { opener: button ?? null });
  }

  async function remove() {
    // The prompt starts inside onDelete, before anything is awaited.
    const done = onDelete();
    phase = 'deleting';
    const failed = await done;
    if (failed === null) dialog?.close();
    else phase = { failed };
  }

  const shareable = $derived(signing === null && edition.whole);
  /** Signs the head first: the share buttons stand in for that one prompt. */
  const toSign = $derived(signing !== null && edition.whole ? signing : null);

  let button = $state<HTMLButtonElement>();
  let popover = $state<HTMLElement>();
  $effect(() => (popover && button ? menu(popover, button, { side: 'below', align: 'end' }) : undefined));
  const warm = () => shareable && onWarm();
  // A row on screen has its link made, so Open has its address before the menu opens; again after
  // home forgets its links (a signature, Refresh, a link opened).
  let seen = $state(false);
  const warmWhenSeen = (row: HTMLElement) => {
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      observer.disconnect();
      seen = true;
    });
    observer.observe(row);
    return () => observer.disconnect();
  };
  $effect(() => {
    if (seen && shareable && link === undefined) onWarm();
  });

  const label = $derived(alone ? title : `No. ${edition.number}`);
</script>

{#snippet words()}
  <span class="mp-list-title">{alone ? title : `No. ${edition.number} · ${title}`}</span>
  <span class="mp-list-meta"
    >{#if justPublished}<span class="mp-chip" data-part="just-published">Just published</span> {/if}{whenText(edition.createdAt)}</span
  >
  {#if notSigned}<span class="mp-list-meta"><span class="mp-chip" data-part="not-signed">{NOT_SIGNED_HERE}</span></span>{/if}
  {#if edition.expiresAt}<span class="mp-list-meta" data-part="until">Expires {untilText(edition.expiresAt)}</span>{/if}
{/snippet}

<li class="mp-list-item" data-part="edition" data-just-published={justPublished ? '' : undefined} data-link={link ?? undefined} {@attach warmWhenSeen}>
  {#if toSign}
    <button type="button" class="mp-list-row" data-sign="" disabled={!toSign.ready} onclick={toSign.run} data-part="edition-open">{@render words()}</button>
  {:else if shareable && link !== null}
    <a class="mp-list-row" href={link} target="_blank" rel="noopener" aria-disabled={link === undefined ? 'true' : undefined} onpointerenter={warm} onfocus={warm} data-part="edition-open">{@render words()}</a>
  {:else}
    <span class="mp-list-row">{@render words()}</span>
  {/if}
  {#if toSign}
    <button type="button" class="mp-icon-button" aria-label={`Copy link to ${label}`} data-tip="Copy link" data-part="copy-link" data-sign="" disabled={!toSign.ready} onclick={toSign.run}>{@html iconMarkup('copy')}</button>
  {:else if shareable && link !== null}
    <button type="button" class="mp-icon-button" aria-label={`Copy link to ${label}`} data-tip="Copy link" data-part="copy-link" onpointerenter={warm} onfocus={warm} onclick={onCopy}>{@html iconMarkup('copy')}</button>
  {/if}
  <button type="button" class="mp-icon-button" aria-label={`More for ${label}`} data-tip="More" data-part="edition-more" bind:this={button} onpointerenter={warm} onfocus={warm}
      >{@html iconMarkup('more')}</button
    >
    <div class="mp-menu" id={`mp-edition-${edition.editionId}`} popover role="menu" aria-label={label} bind:this={popover}>
      {#if toSign}
        <button type="button" class="mp-menu-item" role="menuitem" data-sign="" disabled={!toSign.ready} onclick={toSign.run} data-part="open">{@html iconMarkup('open')}Open</button>
        <button type="button" class="mp-menu-item" role="menuitem" data-sign="" disabled={!toSign.ready} onclick={toSign.run} data-part="download">{@html iconMarkup('download')}Download file</button>
      {:else if shareable && link !== null}
        <a class="mp-menu-item" role="menuitem" href={link} target="_blank" rel="noopener" aria-disabled={link === undefined ? 'true' : undefined} data-part="open">{@html iconMarkup('open')}Open</a>
      {/if}
      {#if shareable}
        <button type="button" class="mp-menu-item" role="menuitem" onclick={onDownload} data-part="download">{@html iconMarkup('download')}Download file</button>
        {#if onShortLink}<button type="button" class="mp-menu-item" role="menuitem" data-part="short-link-open" onclick={() => onShortLink(button!)}>{@html iconMarkup('link')}Short link</button>{/if}
      {/if}
      {#if canWriteFrom}
        {#if shareable || toSign}<hr class="mp-menu-separator" />{/if}
        <button type="button" class="mp-menu-item" role="menuitem" data-part="write-from" onclick={onWriteFrom}>{@html iconMarkup('write')}Write a new issue from this</button>
      {/if}
      {#if onSettings}
        {#if shareable || toSign || canWriteFrom}<hr class="mp-menu-separator" />{/if}
        <button type="button" class="mp-menu-item" role="menuitem" data-part="settings" onclick={() => button && onSettings(button)}>{@html iconMarkup('settings')}Settings</button>
      {/if}
      {#if shareable || toSign || canWriteFrom || onSettings}<hr class="mp-menu-separator" />{/if}
      <button type="button" class="mp-menu-item" role="menuitem" data-part="issue-id" aria-label="Copy Issue ID" {@attach (element) => showId(element, { label: 'Issue ID', value: edition.editionId })}></button>
      <button type="button" class="mp-menu-item" role="menuitem" data-tone="danger" data-part="edition-delete" onclick={ask}>{@html iconMarkup('trash')}Delete</button>
    </div>
  <dialog class="mp-dialog" aria-labelledby={`mp-edition-delete-${edition.editionId}`} bind:this={dialog} onclose={onDismiss}>
    <h2 class="mp-dialog-title" id={`mp-edition-delete-${edition.editionId}`}>Delete “{title}”?</h2>
    {#if alsoDeletes || deletion.ceremony || typeof phase === 'object'}
      <div class="mp-dialog-body">
        {#if alsoDeletes}<p data-part="also-deletes">{alsoDeletes}</p>{/if}
        <Covers ceremony={deletion.ceremony} block />
        {#if typeof phase === 'object'}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{phase.failed}</span></p>{/if}
      </div>
    {/if}
    <div class="mp-dialog-actions">
      <button type="button" class="mp-button" disabled={phase === 'deleting'} onclick={() => dialog?.close()}>Cancel</button>
      <button type="button" class="mp-button mp-button-danger" disabled={phase === 'deleting' || !deletion.ready} onclick={remove} data-part="edition-delete-confirm">{#if deletion.signs}{@html iconMarkup('passkey')}{/if}Delete</button>
    </div>
  </dialog>
</li>
