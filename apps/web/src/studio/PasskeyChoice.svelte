<script lang="ts">
  // Home's line when the passkey's copy is `ahead` (unread.ts): why, and the way out the person
  // chooses. "Replace" opens a confirm that says what is replaced, then value.overwrite makes the copy
  // stale, so home's ordinary "Save" writes. A diverged key history shows both lists. The account menu
  // opens the same confirm for a publication that cannot be related (`replace`).
  import type { Unread } from '@manifest/core';
  import { iconMarkup, openDialog } from '@manifest/brand';
  import { errorMessage, type Author } from './author';
  import type { Histories } from './gate';
  import { cannotReplace, capacityOf, noteReplaceChoice } from './capacity';
  import { RELOAD_TRIED } from './local-keys';
  import { UNREAD_TEXT, choicesOf, keyText, replacedText } from './unread';
  import { noteReplaced } from './verdicts';
  import { NOTHING_LOST } from './wrong-key';

  interface Props {
    author: Author;
    unread: Unread;
    /** Both key lists, when the read that found the history diverged was in this tab. */
    histories: Histories | null;
    /** The passkey this browser signs with: its capacity record decides whether Replace is offered, and forgets the unread bytes once it is chosen. */
    credentialId: string | undefined;
    /** Titles of the publications that cannot be related, for the confirm. */
    titles: readonly string[];
    /** The copy changed: home reads it again and prepares "Save". */
    onChanged: () => void;
    /** "Use the passkey's": remove Studio's data here (RemoveDialog, with Back up), then sign in again. */
    onUsePasskeys: (opener: HTMLElement) => void;
    /** Whether the last read's verdict offers "Replace" (wrong-key.ts `replaceOffered`, DESIGN 32.20): never under another key's check with no confirmed pin, never for a browser that holds nothing. */
    replaceOffered: boolean;
    /** This browser holds publications: a passkey's copy it cannot read loses none of them, and the line says so. */
    holds: boolean;
  }

  let { author, unread, histories, credentialId, titles, onChanged, onUsePasskeys, replaceOffered, holds }: Props = $props();
  /** The copies this browser cannot read, which leave what it holds untouched. */
  const UNREAD_COPY: ReadonlySet<Unread> = new Set(['newer-format', 'older-format', 'unvouched', 'unreadable', 'another-publisher']);
  const canWrite = $derived(credentialId === undefined || !cannotReplace(capacityOf(credentialId)));

  const session = (() => {
    try {
      return globalThis.sessionStorage ?? null;
    } catch {
      return null;
    }
  })();
  const reloaded = (() => {
    try {
      return session?.getItem(RELOAD_TRIED) === '1';
    } catch {
      return false;
    }
  })();

  const choices = $derived(choicesOf(unread, { canWrite, reloaded }).filter((choice) => choice !== 'replace' || replaceOffered));
  let dialog = $state<HTMLDialogElement>();
  let working = $state(false);
  let problem = $state('');
  /**
   * Replace over another publisher's value (DESIGN 33.9, R5): "Replace anyway" comes first, a step that
   * says the passkey holds another publisher, then the confirmation every Replace has.
   */
  let anyway = $state(false);

  /** Opens the Replace confirm, after its "Replace anyway" step over another publisher's value. */
  export function replace(opener: HTMLElement | null) {
    if (!dialog) return;
    problem = '';
    anyway = unread === 'another-publisher';
    void openDialog(dialog, { opener });
  }

  async function overwrite(): Promise<boolean> {
    working = true;
    problem = '';
    try {
      await author.call2('value.overwrite', { projectId: author.projectId });
      if (credentialId !== undefined) {
        noteReplaceChoice(credentialId);
        noteReplaced(credentialId);
      }
      return true;
    } catch (error) {
      problem = errorMessage(error);
      return false;
    } finally {
      working = false;
    }
  }

  async function confirmReplace() {
    if (!(await overwrite())) return;
    dialog?.close();
    onChanged();
  }

  async function keep() {
    if (await overwrite()) onChanged();
  }

  function reload() {
    try {
      session?.setItem(RELOAD_TRIED, '1');
    } catch {}
    location.reload();
  }
</script>

<!-- Each part is its own row of home's grid, so no wrapper here. -->
{#if unread !== 'unrelated'}
  <p class="mp-notice" data-tone="error" role="status" data-part="passkey-choice" data-unread={unread}>{@html iconMarkup('warning')}<span data-part="passkey-choice-line">{UNREAD_TEXT[unread]}</span></p>
  {#if holds && UNREAD_COPY.has(unread)}<p class="mp-notice" data-part="passkey-choice-safe">{NOTHING_LOST}</p>{/if}
  {#if unread === 'diverged' && histories}
    {#each [['In this browser', histories.here, 'here'], ['On the passkey', histories.passkey, 'passkey']] as const as [label, keys, part] (part)}
      <p class="mp-notice" data-part={`history-${part}`}><span>{label} {#each keys as key, index (index)}{' '}<span class="mp-chip" data-part="history-key">{keyText(key)}</span>{/each}</span></p>
    {/each}
  {/if}
  {#if choices.length > 0}
    <p class="mp-notice" data-part="passkey-choices">
        {#each choices as choice (choice)}
          {#if choice === 'reload'}<button type="button" class="mp-button" onclick={reload} data-part="reload">Reload</button>
          {:else if choice === 'replace'}<button type="button" class="mp-button" disabled={working} onclick={(event) => replace(event.currentTarget)} data-part="replace">{unread === 'another-publisher' ? 'Replace anyway' : 'Replace'}</button>
          {:else if choice === 'keep'}<button type="button" class="mp-button" disabled={working} onclick={keep} data-part="keep-history">{unread === 'retires-this-key' ? 'Keep this passkey' : 'Keep these'}</button>
          {:else}<button type="button" class="mp-button" disabled={working} onclick={(event) => onUsePasskeys(event.currentTarget)} data-part="use-passkey-history">Use the passkey’s</button>{/if}
      {/each}
    </p>
  {/if}
  {#if problem && !dialog?.open}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
{/if}

<dialog class="mp-dialog" aria-labelledby="mp-replace-title" bind:this={dialog}>
  {#if anyway}
    <h2 class="mp-dialog-title" id="mp-replace-title">Replace anyway?</h2>
    <div class="mp-dialog-body"><p data-part="replace-anyway-line">This passkey holds another publisher.</p></div>
    <div class="mp-dialog-actions">
      <!-- svelte-ignore a11y_autofocus -->
      <button type="button" class="mp-button" autofocus onclick={() => dialog?.close()} data-part="cancel-replace">Cancel</button>
      <button type="button" class="mp-button" onclick={() => (anyway = false)} data-part="replace-anyway">Continue</button>
    </div>
  {:else}
    <h2 class="mp-dialog-title" id="mp-replace-title">Replace what the passkey holds?</h2>
    <div class="mp-dialog-body">
      <p data-part="replace-line">{replacedText(unread, titles)}</p>
      {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
    </div>
    <div class="mp-dialog-actions">
      <!-- svelte-ignore a11y_autofocus -->
      <button type="button" class="mp-button" autofocus onclick={() => dialog?.close()} data-part="cancel-replace">Cancel</button>
      <button type="button" class="mp-button mp-button-danger" disabled={working} onclick={confirmReplace} data-part="replace-confirm">{@html iconMarkup('warning')}Replace</button>
    </div>
  {/if}
</dialog>
