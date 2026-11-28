<script lang="ts">
  // Home's line after a read whose verdict home names itself (wrong-key.ts, DESIGN 32.20): the line,
  // then its offers in order. "Back up" saves the file; "Add a new passkey" opens the Passkeys dialog;
  // "Replace anyway" (only under a confirmed pin over another key's check) first shows its own step,
  // and only then the Replace confirm, so nothing is erased in one tap.
  import { iconMarkup, openDialog } from '@manifest/brand';
  import { errorMessage, type Author } from './author';
  import { noteReplaceChoice } from './capacity';
  import { noteReplaced } from './verdicts';
  import { NOTHING_LOST, OFFER_TEXT, REPLACE_ANYWAY_STEP, type WrongKey } from './wrong-key';

  interface Props {
    shown: WrongKey;
    author: Author;
    /** The passkey the line is about. */
    credentialId: string | undefined;
    onBackUp: () => Promise<string>;
    onAddPasskey: () => void;
    /** The copy changed: home reads it again. */
    onChanged: () => void;
  }

  let { shown, author, credentialId, onBackUp, onAddPasskey, onChanged }: Props = $props();
  let step = $state<HTMLDialogElement>();
  let confirm = $state<HTMLDialogElement>();
  let working = $state(false);
  let problem = $state('');

  function replaceAnyway(opener: HTMLElement) {
    problem = '';
    if (step) void openDialog(step, { opener });
  }

  function toConfirm() {
    step?.close();
    if (confirm) void openDialog(confirm, { opener: null });
  }

  async function replace() {
    working = true;
    problem = '';
    try {
      await author.call2('value.overwrite', { projectId: author.projectId });
      if (credentialId !== undefined) {
        noteReplaceChoice(credentialId);
        noteReplaced(credentialId);
      }
      confirm?.close();
      onChanged();
    } catch (error) {
      problem = errorMessage(error);
    } finally {
      working = false;
    }
  }
</script>

<!-- A state home is in, not a failure of the last tap: a polite status, read once. The first offer is the backup. -->
<p class="mp-notice" data-tone="error" role="status" data-part="wrong-key">{@html iconMarkup('warning')}<span data-part="wrong-key-line">{shown.line}</span></p>
{#if shown.safe}<p class="mp-notice" data-part="wrong-key-safe">{NOTHING_LOST}</p>{/if}
{#if shown.offers.length > 0}
  <p class="mp-notice" data-part="wrong-key-offers">
    {#each shown.offers as offer, index (offer)}
      {#if offer === 'back-up'}<button type="button" class={index === 0 ? 'mp-button mp-button-primary' : 'mp-button'} onclick={() => void onBackUp()} data-part="wrong-key-back-up">{OFFER_TEXT[offer]}</button>
      {:else if offer === 'add-passkey'}<button type="button" class="mp-button" onclick={onAddPasskey} data-part="wrong-key-add-passkey">{OFFER_TEXT[offer]}</button>
      {:else}<button type="button" class="mp-button" disabled={working} onclick={(event) => replaceAnyway(event.currentTarget)} data-part="replace-anyway">{OFFER_TEXT[offer]}</button>{/if}
    {/each}
  </p>
{/if}

<dialog class="mp-dialog" aria-labelledby="mp-replace-anyway-title" bind:this={step}>
  <h2 class="mp-dialog-title" id="mp-replace-anyway-title">Replace anyway?</h2>
  <div class="mp-dialog-body"><p data-part="replace-anyway-step">{REPLACE_ANYWAY_STEP}</p></div>
  <div class="mp-dialog-actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="mp-button" autofocus onclick={() => step?.close()} data-part="cancel-replace-anyway">Cancel</button>
    <button type="button" class="mp-button" onclick={toConfirm} data-part="replace-anyway-next">Continue</button>
  </div>
</dialog>

<dialog class="mp-dialog" aria-labelledby="mp-replace-anyway-confirm" bind:this={confirm}>
  <h2 class="mp-dialog-title" id="mp-replace-anyway-confirm">Replace what the passkey holds?</h2>
  <div class="mp-dialog-body">
    <p>What it holds is replaced by the publications in this browser.</p>
    {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
  </div>
  <div class="mp-dialog-actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="mp-button" autofocus onclick={() => confirm?.close()} data-part="cancel-replace">Cancel</button>
    <button type="button" class="mp-button mp-button-danger" disabled={working} onclick={replace} data-part="replace-confirm">{@html iconMarkup('warning')}Replace</button>
  </div>
</dialog>
