<script lang="ts">
  // One draft on home: its title and excerpt open it; one "More" menu holds Delete, which asks once.
  import { tick } from 'svelte';
  import { iconMarkup, menu, openDialog } from '@manifest/brand';
  import type { DraftId } from '@manifest/editor';
  import { errorMessage, type Author } from './author';
  import { whenText, type ShelfDraft } from './shelf';

  interface Props {
    author: Author;
    draft: ShelfDraft;
    /** The draft's excerpt, once read. */
    excerpt: string | undefined;
    /** Reads the excerpt when the row is on screen. */
    onSeen: (row: HTMLElement) => void | (() => void);
    onOpen: (id: DraftId) => void;
    /** The draft is gone: home reads its shelf again. */
    onDeleted: () => void;
  }

  let { author, draft, excerpt, onSeen, onOpen, onDeleted }: Props = $props();

  const title = $derived(draft.title || 'Untitled');
  let button = $state<HTMLButtonElement>();
  let popover = $state<HTMLElement>();
  let dialog = $state<HTMLDialogElement>();
  let cancel = $state<HTMLButtonElement>();
  let phase = $state<'asking' | 'deleting' | { failed: string }>('asking');
  $effect(() => (popover && button ? menu(popover, button, { side: 'below', align: 'end' }) : undefined));

  function ask() {
    if (!dialog) return;
    phase = 'asking';
    void openDialog(dialog, { opener: button ?? null });
    // Cancel takes focus, so a stray Enter does not delete.
    void tick().then(() => cancel?.focus());
  }

  async function remove() {
    phase = 'deleting';
    try {
      // The revision as stored now, so a save from another tab does not turn this into a failure.
      const { draft: stored } = await author.call('draft.read', { projectId: author.projectId, draftId: draft.id });
      await author.call('draft.delete', { projectId: author.projectId, draftId: draft.id, expectedRevision: stored.revision });
      // The row goes away: focus moves to the next row, or the list's heading, not to the page.
      const row = button?.closest('li');
      const sibling = row?.nextElementSibling ?? row?.previousElementSibling;
      const heading = row?.closest('section')?.querySelector<HTMLElement>('h2');
      const target = sibling?.querySelector<HTMLElement>('a') ?? heading;
      if (target === heading) heading?.setAttribute('tabindex', '-1');
      dialog?.close();
      onDeleted();
      target?.focus();
    } catch (error) {
      phase = { failed: errorMessage(error) };
    }
  }
</script>

<li class="mp-list-item" data-part="draft">
  <a class="mp-list-row" href={`/write?draft=${encodeURIComponent(draft.id)}`} onclick={(event) => (event.preventDefault(), onOpen(draft.id))}>
    <span class="mp-list-title">{title}</span>
    <span class="mp-list-meta" {@attach onSeen}>{#if excerpt}<span class="mp-list-excerpt">{excerpt} ·</span> {/if}<time>{whenText(draft.updatedAt)}</time></span>
  </a>
  <button type="button" class="mp-icon-button" aria-label={`More for ${title}`} data-tip="More" data-part="draft-more" bind:this={button}>{@html iconMarkup('more')}</button>
  <div class="mp-menu" id={`mp-draft-${draft.id}`} popover role="menu" aria-label={title} bind:this={popover}>
    <button type="button" class="mp-menu-item" role="menuitem" data-tone="danger" data-part="draft-delete" onclick={ask}>{@html iconMarkup('trash')}Delete</button>
  </div>
  <dialog class="mp-dialog" aria-labelledby={`mp-draft-delete-${draft.id}`} bind:this={dialog}>
    <h2 class="mp-dialog-title" id={`mp-draft-delete-${draft.id}`}>Delete “{title}”?</h2>
    {#if typeof phase === 'object'}
      <div class="mp-dialog-body"><p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{phase.failed}</span></p></div>
    {/if}
    <div class="mp-dialog-actions">
      <button type="button" class="mp-button" bind:this={cancel} disabled={phase === 'deleting'} onclick={() => dialog?.close()}>Cancel</button>
      <button type="button" class="mp-button mp-button-danger" disabled={phase === 'deleting'} onclick={remove} data-part="draft-delete-confirm">Delete</button>
    </div>
  </dialog>
</li>
