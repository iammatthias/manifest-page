<script lang="ts">
  // The publisher's passkeys, by name: "Add a passkey" (four prompts, each its own button as it
  // comes; the last writes the whole value to the new one) and "Remove" on each but the last, after
  // one confirmation. Explanations live in the docs. A passkey whose copy lacks this browser's state
  // (a save to a new one that did not finish, or the one that stays after a removal) shows "Save"
  // beside it: one tap, a read then a write where no session is for it (DESIGN 32.19 part 5). Removing
  // a passkey from a tab that holds no key for one that stays reads one first, on the same tap.
  import { tick } from 'svelte';
  import { iconMarkup, openDialog } from '@manifest/brand';
  import type { AuthorService } from '@manifest/core';
  import type { KeyEntry } from '@manifest/core/custody';
  import { Author } from './author';
  import { addPasskey, armStaleSave, listPasskeys, PASSKEY_COPY, promptMessage, retirePasskey, type PasskeyList, type Prompt, type Waiting, type WatchedCredentials } from './credentials';
  import { PASSKEY_CANCELLED, PasskeyError, TOO_LARGE, armRead, read, type ArmedRead } from './passkey';
  import { readOwn } from './read';
  import { sessions } from './session';
  import { onReplaced } from './held';
  import { accountName, nameAccount } from './accounts';
  import { studioStorage } from './local-keys';
  import { freeName, notePasskey, passkeyNote } from './passkey-note';
  import { canRenamePasskey } from './platform';
  import { carryOf } from './passkey-value';
  import { NOTICE_TEXT } from './notices';

  interface Props {
    service: AuthorService;
    projectId: string;
    credentials: WatchedCredentials;
    /**
     * A passkey was added or removed. A removed passkey's signatures no longer count (DESIGN 27.11),
     * so what home marks "Not signed here" has changed, and home lists again under this dialog.
     */
    onChanged: () => void;
    /** "Check passkey": home's read of the passkey, its prompt the first thing the tap does; null while home cannot read. */
    onCheck: (() => void) | null;
  }

  let { service, projectId, credentials, onChanged, onCheck }: Props = $props();

  let dialog = $state<HTMLDialogElement>();
  let list = $state.raw<PasskeyList | null>(null);
  let prompt = $state.raw<Prompt | null>(null);
  /** The prompt waiting for its button. */
  let waiting = $state.raw<Waiting | null>(null);
  let busy = $state(false);
  let problem = $state('');
  let done = $state('');
  /** After a cancel the engine kept the new passkey: the next press finishes with it. */
  let resume = $state(false);
  /** The passkey the writer asked to remove, awaiting the one confirmation. */
  let removing = $state.raw<KeyEntry | null>(null);
  /** The read "Remove" makes first when this tab holds no key for a passkey that stays, armed when the confirm opens. */
  let removeRead = $state.raw<ArmedRead | null>(null);
  /** "Save" beside a stale passkey, armed before it is shown; `again` once its second prompt did not start. */
  let staleSave = $state.raw<{ credentialId: string; ceremonyId: () => string | null; run: () => Promise<'written' | 'unwritten' | 'needs-tap' | 'stopped'>; again?: boolean } | null>(null);
  // Home prepares its own "Save" for the passkey this browser signs with, in the same place in core: when that replaces this one, it is prepared again before its button is used.
  $effect(() => onReplaced((id) => {
    if (!busy && dialog?.open && staleSave?.ceremonyId() === id) void armSave();
  }));
  /** After a removal: the line that the old passkey is to be deleted from the password manager too. */
  let retiredLine = $state('');
  /**
   * The publisher's name typed in this browser (DESIGN 33.5): a passkey added here takes it. Where this
   * browser knows none, "Add a passkey" asks for it first. Rename is offered where the browser can tell
   * the passkey's provider (`signalCurrentUserDetails`), for every passkey whose user handle this browser knows.
   */
  let publisherName = $state('');
  let askName = $state(false);
  let nameProblem = $state('');
  let nameField = $state<HTMLInputElement>();
  const canRename = canRenamePasskey();

  const active = $derived(list?.keys.filter((key) => key.active) ?? []);
  const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  const LABEL = (step: Prompt['step']) => promptMessage({ step } as Prompt);
  /** Two passkeys never read alike: this browser's, and the others by the order they were added. */
  const place = (key: KeyEntry) => [...active].sort((a, b) => a.addedAt.localeCompare(b.addedAt)).indexOf(key) + 1;
  const nameOf = (key: KeyEntry) => (key.usedLast ? 'This browser' : `Passkey ${place(key)}`);
  const removeName = (key: KeyEntry) => (key.usedLast ? 'this browser’s passkey' : `passkey ${place(key)}`);
  let cancelButton = $state<HTMLButtonElement>();
  let title = $state<HTMLElement>();

  // A confirm takes focus on Cancel; when it closes, focus goes to the dialog's title, never to body.
  $effect(() => {
    const confirming = removing !== null;
    void tick().then(() => (confirming ? cancelButton : title)?.focus());
  });

  async function load() {
    const read = await listPasskeys(service, projectId);
    if ('kind' in read) return void (problem = read.message);
    list = read;
  }

  /** Opens the list, with "Save" beside a passkey whose copy lacks this browser's state; `name` focuses the publisher's name (the menu's Rename). */
  export async function open(opener: HTMLElement | null, focus: 'list' | 'name' = 'list') {
    if (!dialog) return;
    problem = '';
    done = '';
    retiredLine = '';
    removing = null;
    prompt = null;
    waiting = null;
    askName = false;
    nameProblem = '';
    publisherName = accountName(studioStorage(), projectId) ?? '';
    void openDialog(dialog, { opener, dismiss: 'explicit' });
    await load();
    if (focus === 'name') {
      await tick();
      nameField?.select();
    }
    await armSave();
  }

  /** "Check passkey": the dialog closes and home reads, so what the read finds shows on home. */
  function check() {
    const run = onCheck;
    if (!run || busy) return;
    dialog?.close();
    run();
  }

  /** Closed with "Save" armed: it is dropped, and home prepares its own "Save" again, which this one may have replaced in core. */
  function dropSave() {
    if (!staleSave) return;
    staleSave = null;
    onChanged();
  }

  async function armSave() {
    staleSave = await armStaleSave(service, projectId, credentials).catch(() => null);
  }

  /** The confirm for removing `key`: its read is armed first, for when this tab holds no key for a passkey that stays. */
  function askRemove(key: KeyEntry) {
    removing = key;
    done = '';
    problem = '';
    retiredLine = '';
    const staying = active.filter((k) => k.keyId !== key.keyId).map((k) => k.credentialId);
    removeRead = credentials.profile && staying.length > 0 ? armRead({ ...credentials.profile }, staying) : null;
  }

  /** Whether this tab holds the key of a session that still counts, for a passkey other than `key` (session.ts). */
  const holdsKeyBesides = (key: KeyEntry) => sessions().holdsKey(projectId) && (sessions().snapshot(projectId)?.credentialId ?? key.credentialId) !== key.credentialId;

  /** Each prompt core asks for shows as its own button while this change runs. */
  async function withTaps<T>(run: () => Promise<T>): Promise<T> {
    if (credentials.taps) credentials.taps.listener = (next) => (waiting = next);
    try {
      return await run();
    } finally {
      if (credentials.taps) credentials.taps.listener = null;
      waiting = null;
    }
  }

  /** Close: a prompt still waiting for its button is given up first, so nothing is left half done. */
  function close() {
    waiting?.cancel();
    dialog?.close();
  }

  /** "Add a passkey": named for its publisher; with no name known here, the name is asked first. */
  async function addOne() {
    const known = accountName(studioStorage(), projectId);
    if (!known && !resume) {
      askName = true;
      await tick();
      nameField?.focus();
      return;
    }
    await addNamed(known ?? '');
  }

  /** The name asked before an add: it becomes the publisher's name here, then the add goes on. */
  async function submitName(event: SubmitEvent) {
    event.preventDefault();
    const typed = publisherName.trim();
    if (!typed) {
      nameProblem = 'Enter a name.';
      nameField?.focus();
      return;
    }
    if (askName) {
      nameAccount(studioStorage(), projectId, typed);
      askName = false;
      return addNamed(typed);
    }
    rename(typed);
    onChanged();
  }

  /**
   * Rename (33.5): the publisher's name here, and every passkey of it whose user handle this browser
   * knows, told to the provider at once, from the tap. A resolved call proves only that the device was
   * asked, so the dialog shows the name and claims nothing about the sheet.
   */
  /** The credential ids this publisher's history names, every epoch: their names are its own, made here or not. */
  const ownIds = () => new Set((list?.keys ?? []).map((key) => key.credentialId));

  function rename(typed: string) {
    const name = freeName(typed, projectId, ownIds());
    const signal = (globalThis.PublicKeyCredential as unknown as { signalCurrentUserDetails?: (o: { rpId: string; userId: string; name: string; displayName: string }) => Promise<void> }).signalCurrentUserDetails;
    for (const key of list?.keys ?? []) {
      const { handle } = passkeyNote(key.credentialId);
      if (!handle) continue;
      notePasskey(key.credentialId, { name });
      void signal?.call(globalThis.PublicKeyCredential, { rpId: credentials.rpId, userId: handle, name, displayName: name }).catch(() => {});
    }
    nameAccount(studioStorage(), projectId, name);
    publisherName = name;
    problem = '';
    done = 'Saved.';
  }

  async function addNamed(name: string) {
    busy = true;
    problem = '';
    done = '';
    const result = await withTaps(() => addPasskey(service, projectId, credentials, { label: freeName(name, projectId, ownIds()), onPrompt: (next) => (prompt = next) }));
    busy = false;
    prompt = null;
    if (result.kind === 'failed') {
      problem = result.message;
      resume = result.retry === 'same-passkey';
      return;
    }
    resume = false;
    done = result.message;
    list = result.list;
    onChanged();
  }

  /** "Save" beside a stale passkey: its prompt is the first thing the tap does. */
  function saveStale() {
    const armed = staleSave;
    if (!armed || busy) return;
    const ran = armed.run();
    busy = true;
    problem = '';
    done = '';
    void ran
      .then(async (result) => {
        if (result === 'needs-tap') return void (staleSave = { ...armed, again: true });
        if (result === 'unwritten') problem = PASSKEY_COPY.notSaved;
        else if (result === 'written') done = PASSKEY_COPY.saved;
        // Written, or stopped by its read: home shows what the read found.
        if (result !== 'unwritten') onChanged();
        await load();
        await armSave();
        if (result === 'stopped') problem = staleSave ? PASSKEY_COPY.notSaved : PASSKEY_COPY.notSavedHeld;
      })
      .catch(async (error: unknown) => {
        problem = error instanceof PasskeyError && error.reason === 'too-large' ? TOO_LARGE : error instanceof PasskeyError && error.reason === 'cancelled' ? PASSKEY_CANCELLED : PASSKEY_COPY.notSaved;
        await armSave();
      })
      .finally(() => (busy = false));
  }

  /** "Remove": the read of a passkey that stays first, when this tab holds no key for one, then the approval behind its own button. */
  async function removeOne(key: KeyEntry) {
    const answered = !holdsKeyBesides(key) && removeRead ? read(removeRead) : null;
    busy = true;
    problem = '';
    done = '';
    if (answered && credentials.profile) {
      const readFailed = await answered.then((assertion) => readOwn({ ...credentials.profile! }, new Author(service, projectId), null, assertion)).then(() => false, (error: unknown) => (problem = error instanceof PasskeyError && error.reason === 'cancelled' ? 'Cancelled. Nothing was removed.' : 'The passkey could not be verified. Try again.', true));
      if (readFailed) {
        busy = false;
        removeRead = credentials.profile ? armRead({ ...credentials.profile }, active.filter((k) => k.keyId !== key.keyId).map((k) => k.credentialId)) : null;
        return;
      }
    }
    const result = await withTaps(() => retirePasskey(service, projectId, credentials, key.keyId, { onPrompt: (next) => (prompt = next) }));
    busy = false;
    prompt = null;
    removing = null;
    if (result.kind === 'failed') return void (problem = result.message);
    done = result.message;
    retiredLine = PASSKEY_COPY.deleteRetired;
    list = result.list;
    onChanged();
    await armSave();
  }
</script>

<dialog class="mp-dialog" aria-labelledby="mp-passkeys-title" bind:this={dialog} data-part="passkeys" onclose={dropSave}>
  {#if !removing}<button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close" disabled={busy && !waiting} onclick={close}>{@html iconMarkup('close')}</button>{/if}
  {#if removing}
    {@const key = removing}
    <h2 class="mp-dialog-title" id="mp-passkeys-title" tabindex="-1" bind:this={title}>Remove {removeName(key)}?</h2>
    <div class="mp-dialog-body">
      <p class="mp-hint">{PASSKEY_COPY.explainRetire}</p>
      {#if prompt && !waiting}<p class="mp-hint" role="status" data-part="passkey-step">{PASSKEY_COPY.waiting}</p>{/if}
      {#if waiting?.problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{waiting.problem}</span></p>{/if}
    </div>
    <div class="mp-dialog-actions">
      <button type="button" class="mp-button" bind:this={cancelButton} disabled={busy && !waiting} onclick={() => (waiting ? waiting.cancel() : (removing = null))}>Cancel</button>
      {#if waiting}
        {@const current = waiting}
        <button type="button" class="mp-button mp-button-primary" onclick={() => current.fire()} data-part="passkey-prompt">{LABEL(current.prompt.step)}</button>
      {:else}
        <button type="button" class="mp-button mp-button-danger" disabled={busy} onclick={() => removeOne(key)} data-part="confirm-remove">{@html iconMarkup('warning')}Remove</button>
      {/if}
    </div>
  {:else}
    <h2 class="mp-dialog-title" id="mp-passkeys-title" tabindex="-1" bind:this={title}>Passkeys</h2>
    <div class="mp-dialog-body">
      {#if list}
        <ul class="mp-list" data-part="passkey-list">
          {#each active as key (key.keyId)}
            <li class="mp-list-item" data-part="passkey" data-key-id={key.keyId}>
              <span class="mp-list-row" role="presentation">
                <span class="mp-list-title mp-list-title-whole" data-part="passkey-name">{nameOf(key)}</span>
                <span class="mp-list-meta">{PASSKEY_COPY.addedOn(day(key.addedAt))}</span>
              </span>
              {#if staleSave?.credentialId === key.credentialId}
                <button type="button" class="mp-button" disabled={busy && !staleSave.again} aria-label={`${staleSave.again ? 'Continue' : 'Save'} to ${removeName(key)}`} onclick={saveStale} data-part="passkey-save">{staleSave.again ? 'Continue' : 'Save'}</button>
              {/if}
              {#if active.length > 1}
                <button type="button" class="mp-button mp-button-text" disabled={busy} aria-label={`Remove ${removeName(key)}`} onclick={() => askRemove(key)}>Remove</button>
              {/if}
            </li>
          {/each}
        </ul>
        {#if list.suggestion}<p class="mp-hint" data-part="passkey-suggestion">{list.suggestion}</p>{/if}
        {#if active.some((key) => key.usedLast && carryOf(key.credentialId) === 'cannot')}<p class="mp-hint" data-part="carry-line">{NOTICE_TEXT.publishes} {NOTICE_TEXT.unsupported}</p>{/if}
      {/if}
      {#if list && (askName || canRename) && !prompt}
        <form class="mp-field" onsubmit={submitName} novalidate data-part={askName ? 'publisher-naming' : 'publisher-rename'}>
          <label class="mp-label" for="mp-passkeys-publisher">Publisher name</label>
          <div class="mp-inline-form">
            <input
              class="mp-input"
              id="mp-passkeys-publisher"
              bind:this={nameField}
              bind:value={publisherName}
              type="text"
              autocomplete="off"
              autocapitalize="words"
              spellcheck="false"
              enterkeyhint="done"
              maxlength="64"
              aria-describedby={nameProblem ? 'mp-passkeys-publisher-error' : undefined}
              aria-invalid={nameProblem ? 'true' : undefined}
              oninput={() => (nameProblem = '')}
              data-part="publisher-name"
            />
            <button type="submit" class="mp-button" class:mp-button-primary={askName} disabled={busy} data-part={askName ? 'publisher-continue' : 'publisher-rename-save'}>{askName ? 'Continue' : 'Rename'}</button>
          </div>
          {#if nameProblem}<p class="mp-field-error" id="mp-passkeys-publisher-error" role="alert">{@html iconMarkup('warning')}<span>{nameProblem}</span></p>{/if}
        </form>
      {/if}
      {#if prompt}
        {#if !waiting}<p class="mp-hint" role="status" data-part="passkey-step">{PASSKEY_COPY.waiting}</p>{/if}
      {:else if done}
        <p class="mp-notice" data-tone="success" role="status">{@html iconMarkup('check')}<span>{done}</span></p>
        {#if retiredLine}<p class="mp-notice" role="status" data-part="delete-retired">{retiredLine}</p>{/if}
      {/if}
      {#if waiting?.problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{waiting.problem}</span></p>{/if}
      {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
    </div>
    <div class="mp-dialog-actions">
      {#if waiting}
        {@const current = waiting}
        <button type="button" class="mp-button mp-button-primary" onclick={() => current.fire()} data-part="passkey-prompt">{LABEL(current.prompt.step)}</button>
      {:else if !askName}
        <button type="button" class="mp-button" disabled={busy || !onCheck} onclick={check} data-part="refresh">Check passkey</button>
        {#if list?.canAdd !== false}<button type="button" class="mp-button mp-button-primary" disabled={busy || !list} onclick={addOne} data-part="add-passkey">{resume ? 'Try again' : 'Add a passkey'}</button>{/if}
      {/if}
    </div>
  {/if}
</dialog>
