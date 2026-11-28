<script lang="ts">
  import { openDialog } from '@manifest/brand';

  interface Props {
    onLoadStored: () => void;
    onKeepMine: () => void;
    onSaveAsNew: () => void;
  }

  let { onLoadStored, onKeepMine, onSaveAsNew }: Props = $props();

  let dialog = $state<HTMLDialogElement>();

  export async function open(opener: HTMLElement | null) {
    if (!dialog) return;
    const choice = await openDialog(dialog, { opener });
    if (choice === 'new') onSaveAsNew();
    else if (choice === 'other') onLoadStored();
    else if (choice === 'mine') onKeepMine();
  }
</script>

<dialog class="mp-dialog" aria-labelledby="mp-conflict-title" aria-describedby="mp-conflict-text" bind:this={dialog}>
  <h2 class="mp-dialog-title" id="mp-conflict-title">This draft changed in another tab</h2>
  <div class="mp-dialog-body">
    <p id="mp-conflict-text">Both versions are kept. Choose one.</p>
  </div>
  <form method="dialog" class="mp-dialog-actions">
    <button class="mp-button" value="other">Use the other version</button>
    <button class="mp-button" value="mine">Keep mine</button>
    <button class="mp-button mp-button-primary" value="new">Save mine as a new draft</button>
  </form>
</dialog>
