<script lang="ts">
  // Restore a backup file: choose it, see what it holds as counts, what it leaves out or changes, and where
  // it goes in one line, then Restore. A refused file never opens the dialog; the caller shows why in one line. Restoring never
  // mixes publishers: home refuses a backup of another publisher.
  import { clearFieldError, iconMarkup, openDialog, setFieldError } from '@manifest/brand';
  import type { AuthorService } from '@manifest/core';
  import type { VerifierProfile } from '@manifest/protocol';
  import { applyRestore, blockedMessage, contentsOf, previewRestore, type RestorePreview } from './backup';

  interface Props {
    service: AuthorService;
    profile: VerifierProfile;
    /** This browser's publisher, or null on the gate, where there is none. */
    publisherId: string | null;
    /** Home: the backup was restored. */
    onRestored?: (restored: { projectId: string; publisherId: string | null }) => void;
    /** The gate (DESIGN 33.4): the file is chosen, not restored here; the gate decides what becomes of it. */
    onChosen?: (checked: Extract<RestorePreview, { kind: 'ready' }>) => void;
    /** A file that cannot be restored: one line on why. Nothing was changed. */
    onRefused: (message: string) => void;
  }

  let { service, profile, publisherId, onRestored, onChosen, onRefused }: Props = $props();

  let dialog = $state<HTMLDialogElement>();
  let input = $state<HTMLInputElement>();
  let opener: HTMLElement | null = null;
  let checked = $state.raw<Extract<RestorePreview, { kind: 'ready' }> | null>(null);
  let phase = $state<'asking' | 'restoring' | { failed: string }>('asking');

  /** Opens the file chooser. */
  export function choose(from: HTMLElement | null) {
    opener = from;
    if (from) clearFieldError(from);
    if (input) input.value = '';
    input?.click();
  }

  /**
   * A refused file says why next to the button that chose it, tied to it, with focus back on it. The line sits
   * in the button's own container, so it goes when the container does. The caller shows the line (`onRefused`)
   * when there is no such place: a choice made from the menu (the opener is the menu's own), or a button in a row.
   */
  function refuse(message: string) {
    const stacked = opener?.isConnected && !opener.matches('[aria-haspopup]') && getComputedStyle(opener.parentElement ?? opener).display === 'block';
    if (!opener || !stacked) return onRefused(message);
    opener.id ||= 'mp-restore-chooser';
    const line = setFieldError(opener, message);
    opener.removeAttribute('aria-invalid');
    line.dataset.part = 'restore-problem';
  }

  async function chosen() {
    const file = input?.files?.[0];
    if (!file) return;
    const preview = await previewRestore(service, file, profile);
    if (preview.kind === 'refused') return refuse(preview.message);
    const other = publisherId !== null && !preview.summary.publisherIds.includes(publisherId);
    if (other) return refuse('This backup is for another publisher.');
    if (!preview.canRestore) return refuse(blockedMessage(preview.blocking[0]!));
    checked = preview;
    phase = 'asking';
    if (dialog) void openDialog(dialog, { opener });
  }

  async function restore() {
    if (!checked) return;
    if (onChosen) {
      dialog?.close('chosen');
      return onChosen(checked);
    }
    phase = 'restoring';
    const result = await applyRestore(service, checked);
    if (result.kind === 'failed') return void (phase = { failed: result.message });
    dialog?.close('restored');
    onRestored?.({ projectId: result.projectId, publisherId: result.publisherId });
  }
</script>

<!-- No accept filter: iOS greys out files with an extension it does not know. previewRestore refuses other files. -->
<input class="mp-file-input" type="file" tabindex="-1" aria-hidden="true" bind:this={input} onchange={chosen} data-part="restore-file" />

<dialog class="mp-dialog" aria-labelledby="mp-restore-title" bind:this={dialog}>
  <button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close" disabled={phase === 'restoring'} onclick={() => dialog?.close()}
    >{@html iconMarkup('close')}</button
  >
  <h2 class="mp-dialog-title" id="mp-restore-title">Restore this backup?</h2>
  <div class="mp-dialog-body">
    {#if checked}
      <ul data-part="restore-contents">
        {#each contentsOf(checked.summary) as line (line)}<li>{line}</li>{/each}
      </ul>
      {#if checked.notes.length > 0}
        <!-- What the restore leaves out or changes, shown before Restore: core writes each line for this screen. -->
        <ul data-part="restore-notes">
          {#each checked.notes as note, i (i)}<li>{note.message}</li>{/each}
        </ul>
      {/if}
      <p class="mp-hint">{checked.lines.at(-1)}</p>
    {/if}
    {#if typeof phase === 'object'}
      <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{phase.failed}</span></p>
    {/if}
  </div>
  <div class="mp-dialog-actions">
    <button type="button" class="mp-button" disabled={phase === 'restoring'} onclick={() => dialog?.close()}>Cancel</button>
    <button type="button" class="mp-button mp-button-primary" disabled={phase === 'restoring'} onclick={restore} data-part="restore">{phase === 'restoring' ? 'Restoring' : 'Restore'}</button>
  </div>
</dialog>
