<script lang="ts">
  // Remove Studio from this browser. One line says what is deleted here, then Studio's data is
  // removed (forget.ts) and the gate says so. Cancel always works: while another Studio tab is open
  // nothing is issued, so there is nothing to take back. No read is forced (DESIGN 32.18 "The folds"):
  // what this browser knows decides (leaving.ts `beforeRemoving`): a warning when it holds what the
  // passkey lacks, a note when it wrote since its last read, and "Check your passkey" (one read) when
  // that read no longer counts. The session ends and the pins go with the rest (32.20).
  import type { StudioStore } from '@manifest/adapters-browser';
  import { iconMarkup, openDialog } from '@manifest/brand';
  import type { VerifierProfile } from '@manifest/protocol';
  import type { Author } from './author';
  import { browserTarget, forgetEverything, otherTabs } from './forget';
  import { forgetAccount, othersHeld } from './remove-account';
  import { identityKeys } from './gate';
  import { CHECK_PASSKEY, beforeRemoving } from './leaving';
  import { armRead, read, type ArmedRead } from './passkey';
  import { readOwn } from './read';
  import { sessions } from './session';

  interface Props {
    store: StudioStore;
    /** Saves a backup file first; resolves with the line to show. Absent on the locked gate. */
    onBackUp?: () => Promise<string>;
    /** Studio open (home): what this browser knows of the passkey's copy decides the dialog's first line. Absent on the locked gate. */
    author?: Author;
    profile?: VerifierProfile;
  }

  let { store, onBackUp, author, profile }: Props = $props();
  /** What this browser knows before it is removed. */
  let known = $state<'offer-read' | 'warn' | 'note' | 'go' | null>(null);
  let reading = $state.raw<ArmedRead | null>(null);
  let readLine = $state('');
  const LINES = {
    warn: 'This browser holds issues your passkey does not.',
    note: 'A change made here may not have reached your other devices.',
  } as const;

  let dialog = $state<HTMLDialogElement>();
  /** From the account menu while other accounts are held: only the open account goes (DESIGN 33.7, M3). */
  let one = $state(false);
  let phase = $state<'asking' | 'removing' | 'other-tabs' | { failed: string }>('asking');
  let backedUp = $state('');
  /** This tab's own connection is closed: the page is no use until it reloads. */
  let closed = false;

  export function open(opener: HTMLElement | null) {
    if (!dialog) return;
    phase = 'asking';
    backedUp = '';
    closed = false;
    known = null;
    readLine = '';
    reading = null;
    one = false;
    void openDialog(dialog, { opener });
    if (author) void othersHeld(store, author.projectId).then((others) => (one = others));
    void know();
  }

  async function know() {
    if (!author) return;
    const said = await beforeRemoving(author).catch(() => 'go' as const);
    if (said === 'offer-read' && profile) {
      const [key] = await identityKeys(author).catch(() => []);
      reading = key ? armRead(profile, [key.credentialId]) : null;
    }
    // Set last, so the dialog's line and its buttons change together.
    known = said;
  }

  /** "Check your passkey": one read, the person's own choice; the act stays offered whatever it finds. */
  function checkPasskey() {
    if (!reading || !author || !profile) return;
    const answered = read(reading);
    const by = author;
    const at = profile;
    readLine = '';
    void answered
      .then((assertion) => readOwn(at, by, store, assertion))
      .then(() => know())
      .catch(() => (readLine = 'Studio could not read your passkey. Anything only this browser holds will be gone.'));
  }

  async function removeAll() {
    phase = 'removing';
    if (author && (await othersHeld(store, author.projectId))) {
      // One account of several: its project and keys go, and other tabs showing it find it gone at their next check.
      closed = true;
      const result = await forgetAccount(store, author.service, author.projectId);
      if (result.kind === 'removed') return void location.replace('/');
      phase = { failed: result.message };
      return;
    }
    if (await otherTabs()) {
      phase = 'other-tabs';
      return;
    }
    closed = true;
    // The session ends in every tab, and this tab's key with it; the pins go with Studio's other keys (forget.ts).
    // From the gate no account is open, and every record goes.
    await sessions().end(author?.projectId).catch(() => {});
    const result = await forgetEverything(browserTarget(() => store.close()), () => (phase = 'other-tabs'));
    if (result.kind === 'removed') {
      // A fresh page: the gate, saying so.
      location.replace('/');
      return;
    }
    phase = { failed: result.message };
  }

  function cancel() {
    if (closed) location.reload();
    else dialog?.close();
  }

  const working = $derived(phase === 'removing');
</script>

<dialog class="mp-dialog" aria-labelledby="mp-remove-title" bind:this={dialog}>
  <h2 class="mp-dialog-title" id="mp-remove-title">{one ? 'Remove this publisher?' : 'Remove Studio from this browser?'}</h2>
  <div class="mp-dialog-body">
    <p data-part="remove-line" data-known={known ?? (author ? 'unknown' : 'none')} data-one={one ? '' : undefined}>{one ? 'Its drafts and publications in this browser are deleted.' : 'Drafts and publications in this browser are deleted.'}</p>
    {#if known === 'warn' || known === 'note'}<p class="mp-notice" data-tone={known === 'warn' ? 'error' : undefined} data-part="leaving-line">{LINES[known]}</p>{/if}
    {#if readLine}<p class="mp-notice" data-tone="error" role="alert">{readLine}</p>{/if}
    {#if backedUp}<p class="mp-hint" role="status">{backedUp}</p>{/if}
    {#if phase === 'other-tabs'}
      <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>Close Studio in other tabs to continue.</span></p>
    {:else if typeof phase === 'object'}
      <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{phase.failed}</span></p>
    {/if}
    {#if onBackUp || (known === 'offer-read' && reading)}
      <p>
        {#if onBackUp}{@const backUp = onBackUp}<button type="button" class="mp-button mp-button-text" disabled={working} onclick={async () => (backedUp = await backUp())} data-part="back-up-first">Back up</button>{/if}
        {#if known === 'offer-read' && reading}<button type="button" class="mp-button mp-button-text" disabled={working} onclick={checkPasskey} data-part="check-passkey">{CHECK_PASSKEY}</button>{/if}
      </p>
    {/if}
  </div>
  <div class="mp-dialog-actions">
    <button type="button" class="mp-button" onclick={cancel} data-part="cancel-remove">Cancel</button>
    <button type="button" class="mp-button mp-button-danger" disabled={working} onclick={removeAll} data-part="remove">{@html iconMarkup('warning')}{working ? 'Removing' : 'Remove'}</button>
  </div>
</dialog>
