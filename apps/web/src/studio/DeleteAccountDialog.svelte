<script lang="ts">
  // Delete account (delete-account.ts). This dialog is the confirmation, and Cancel has focus. Its
  // button makes one passkey prompt, prepared when the dialog opens and the first thing the tap
  // does (owner, 2026-11-23: "Yes, it should require auth with a passkey"). The prompt signs the
  // passkey's own deletion, which goes to the usage counts (DESIGN 30.1) and nowhere else. Studio
  // then removes its own data from this browser as "Remove from this browser" does, then asks the
  // device to delete this publisher's passkeys, and the gate says what happened. Data first: a
  // removal that fails then leaves the passkey that can still sign for it, never a passkey gone with
  // the data still here. A prompt that does not sign deletes nothing and offers "Remove from this
  // browser", which needs no passkey.
  //
  // The same prompt reads the passkey's large blob, with no PRF (DESIGN 32.18 "The folds", 32.20 C4,
  // leaving.ts): a copy this browser has not checked stops it with a warning, "Check your passkey" (one
  // read) and "Delete anyway", which goes on with the signature already made. No second prompt is forced.
  import type { StudioStore } from '@manifest/adapters-browser';
  import { iconMarkup, openDialog } from '@manifest/brand';
  import { keyHistory } from '@manifest/core/custody';
  import { encodeBase64Url, type ChallengeInput, type VerifierProfile } from '@manifest/protocol';
  import { closeSigningRequest, type WebAuthnProof2 } from '@manifest/protocol/v2';
  import { accountUsage, flushUsage, reportOf, sendUsageOnce, waitingReports } from '../usage/report';
  import type { Author } from './author';
  import { askDeviceToDelete, credentialIdsOf, departureMark } from './delete-account';
  import { mayAsk } from './passkey-note';
  import { forgetAccount, othersHeld } from './remove-account';
  import { REMOVED } from './local-keys';
  import { browserTarget, forgetEverything, otherTabs } from './forget';
  import { identityKeys } from './gate';
  import { PasskeyError, armProof, armRead, read, sign, type ArmedRead, type ArmedSign } from './passkey';
  import { CHECK_PASSKEY, DELETE_ANYWAY, UNCHECKED_COPY, afterAccountClose } from './leaving';
  import { readOwn } from './read';
  import { sessions } from './session';
  import { openEntries } from './usage';

  interface Props {
    author: Author;
    store: StudioStore;
    /** The origin and relying party the passkeys belong to. */
    profile: VerifierProfile;
    /** Saves a backup file first; resolves with the line to show. */
    onBackUp: () => Promise<string>;
    /** Opens "Remove from this browser", which needs no passkey. */
    onRemove: (opener: HTMLElement | null) => void;
  }

  let { author, store, profile, onBackUp, onRemove }: Props = $props();

  /** What the screen says when the prompt did not sign: one line for a cancelled prompt and for a passkey this device no longer holds, which look the same here. */
  const NOT_SIGNED = 'Nothing was deleted. Try again, or remove Studio from this browser.';

  let dialog = $state<HTMLDialogElement>();
  let phase = $state<'asking' | 'deleting' | 'other-tabs' | { failed: string }>('asking');
  let backedUp = $state('');
  /** The prompt, prepared before the button is enabled. */
  let armed = $state.raw<ArmedSign | null>(null);
  /** The prompt did not sign, or could not be prepared. */
  let unsigned = $state('');
  /** A signature made while another tab was open, or before a warning: the next tap goes on without a second prompt. */
  let kept = $state.raw<WebAuthnProof2 | null>(null);
  /** The passkey's copy is not one this browser has checked (leaving.ts): the warning, with its two ways on. */
  let unchecked = $state(false);
  /** "Check your passkey": one read of the passkey the account close was signed with, armed with the prompt. */
  let checking = $state.raw<ArmedRead | null>(null);
  let checked = $state('');
  let from: HTMLElement | null = null;
  /** This tab's own connection is closed: the page is no use until it reloads. */
  let closed = false;
  /** Other accounts are held (DESIGN 33.7): only this one goes, so other tabs need not close first. */
  let one = false;

  export function open(opener: HTMLElement | null) {
    if (!dialog) return;
    phase = 'asking';
    backedUp = '';
    unsigned = '';
    armed = null;
    kept = null;
    unchecked = false;
    checking = null;
    checked = '';
    from = opener;
    closed = false;
    one = false;
    void openDialog(dialog, { opener });
    void othersHeld(store, author.projectId).then((others) => {
      one = others;
      if (others && phase === 'other-tabs') phase = 'asking';
    });
    void prepare();
  }

  /** The prompt signs a close of the signing key's own key id: it closes no publication, and nothing stores it. */
  async function prepare() {
    try {
      const [key] = await identityKeys(author);
      if (!key) throw new Error('no passkey');
      const { challenge: _, ...input } = await closeSigningRequest(key.keyId, key.keyId, encodeBase64Url(crypto.getRandomValues(new Uint8Array(32))));
      armed = await armProof(profile, input as unknown as ChallengeInput, key.credentialId, { readsValue: true });
      checking = armRead(profile, [key.credentialId]);
      await checkTabs();
    } catch {
      unsigned = NOT_SIGNED;
    }
  }

  /** Every passkey of this publisher this browser knows, active and removed. Read before the data goes; the device is asked only about those this browser made for this account (DESIGN 33.7, H1). */
  async function knownCredentialIds(): Promise<string[]> {
    try {
      const { publisher, selectedAuthorityChain } = await author.call('publisher.read', { projectId: author.projectId });
      return credentialIdsOf(keyHistory(publisher, selectedAuthorityChain));
    } catch {
      return [];
    }
  }

  /**
   * Said before the tap, with the button off, so the prompt is not spent while another tab holds the
   * data. Asked again when this tab is looked at again, which is when the other one was closed.
   */
  async function checkTabs() {
    if (!dialog?.open || kept || one || (phase !== 'asking' && phase !== 'other-tabs')) return;
    const others = await otherTabs();
    if (one) return;
    if (phase === 'asking' || phase === 'other-tabs') phase = others ? 'other-tabs' : 'asking';
  }

  /** "Delete account": the prompt, first, then what follows it. */
  function deleteAccount() {
    if (kept) return void deleteSigned(kept);
    if (!armed || working) return;
    const ready = armed;
    const signed = sign(ready);
    phase = 'deleting';
    unsigned = '';
    void signed.then(
      async ({ proof, value }) => {
        const signature = proof as unknown as WebAuthnProof2;
        if ((await afterAccountClose(author, ready.credentialId, value)) === 'warn') {
          kept = signature;
          unchecked = true;
          phase = 'asking';
          return;
        }
        await deleteSigned(signature);
      },
      (error: unknown) => {
        phase = 'asking';
        unsigned = error instanceof PasskeyError && error.reason === 'withdrawn' ? error.message : NOT_SIGNED;
      },
    );
  }

  /** The usage report of this deletion, made before the data it reads goes. Null when it cannot be made: the deletion goes on. */
  async function reportFor(proof: WebAuthnProof2) {
    try {
      const { selectedAuthorityChain: chain } = await author.call('publisher.read', { projectId: author.projectId });
      return await reportOf({ kind: 'account', proof, chain, gone: await openEntries(author, store) });
    } catch {
      return null;
    }
  }

  async function deleteSigned(proof: WebAuthnProof2) {
    phase = 'deleting';
    one = await othersHeld(store, author.projectId);
    if (!one && (await otherTabs())) {
      kept = proof;
      phase = 'other-tabs';
      return;
    }
    kept = null;
    const [credentialIds, report] = [await knownCredentialIds(), await reportFor(proof)];
    const { projectId } = author;
    // Read before the made-here records go with the account's keys.
    const askable = credentialIds.filter((credentialId) => mayAsk(credentialId, projectId));
    const ask = async () => {
      const asked = await askDeviceToDelete(profile.rpId, askable);
      return askable.length === credentialIds.length ? asked : 'deleted-manual';
    };
    closed = true;
    if (one) {
      // One account of several (33.7): its report alone, then its own queue from memory, never another account's.
      const queue = accountUsage(projectId);
      const waiting = waitingReports(queue);
      const removed = await forgetAccount(store, author.service, projectId, 'deleted-manual');
      if (removed.kind !== 'removed') return void (phase = { failed: removed.message });
      if (report) void sendUsageOnce(report);
      void flushUsage({ ...queue, storage: null }, waiting);
      const departure = await ask();
      try {
        sessionStorage.setItem(REMOVED, departureMark(departure));
      } catch {}
      return void location.replace('/');
    }
    // The session ends in every tab, and this tab's key with it; the pins go with Studio's other keys (forget.ts).
    await sessions().end(projectId).catch(() => {});
    const target = browserTarget(() => store.close());
    // Until the device was asked, the gate says to delete the passkey in the device's settings.
    const result = await forgetEverything(target, () => (phase = 'other-tabs'), 'deleted-manual', async () => {
      // Sent once the databases are gone, so a removal that fails reports nothing. Neither is awaited.
      // The account report goes alone and is stored nowhere. Reports still waiting are read here,
      // before their key is removed, and sent from memory.
      if (report) void sendUsageOnce(report);
      void flushUsage(accountUsage(projectId));
    });
    if (result.kind !== 'removed') return void (phase = { failed: result.message });
    const departure = await ask();
    try {
      target.session?.setItem(REMOVED, departureMark(departure));
    } catch {}
    // A fresh page: the gate, saying so.
    location.replace('/');
  }

  /** "Check your passkey": one read; when it leaves nothing here that the passkey lacks, the deletion goes on with the signature already made. */
  function checkPasskey() {
    if (!checking || working) return;
    const answered = read(checking);
    phase = 'deleting';
    checked = '';
    void answered
      .then((assertion) => readOwn(profile, author, store, assertion))
      .then(async () => {
        const copy = (await author.call2('identity.read', { projectId: author.projectId }).catch(() => null))?.passkey ?? null;
        if (copy === 'current' && kept) return deleteSigned(kept);
        phase = 'asking';
        checked = 'This browser holds what the passkey does not. Back up first.';
      })
      .catch(() => {
        phase = 'asking';
        checked = 'Cancelled. Nothing was deleted.';
      });
  }

  /** Without the passkey: this dialog closes and "Remove from this browser" asks its own question. */
  function removeInstead() {
    dialog?.close();
    onRemove(from);
  }

  function cancel() {
    if (closed) location.reload();
    else dialog?.close();
  }

  const working = $derived(phase === 'deleting');
</script>

<svelte:window onfocus={checkTabs} />
<svelte:document onvisibilitychange={checkTabs} />

<dialog class="mp-dialog" aria-labelledby="mp-delete-account-title" bind:this={dialog}>
  <h2 class="mp-dialog-title" id="mp-delete-account-title">Delete account?</h2>
  <div class="mp-dialog-body">
    <p data-part="delete-line">Studio deletes your drafts and publications in this browser and asks your device to delete your passkey. Without the passkey you cannot publish as this publisher again, and links you shared keep opening.</p>
    {#if backedUp}<p class="mp-hint" role="status">{backedUp}</p>{/if}
    {#if phase === 'other-tabs'}
      <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>Close Studio in other tabs to continue.</span></p>
    {:else if typeof phase === 'object'}
      <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{phase.failed}</span></p>
    {:else if unchecked}
      <p class="mp-notice" data-tone="error" role="alert" data-part="unchecked-copy">{@html iconMarkup('warning')}<span>{UNCHECKED_COPY}</span></p>
      {#if checked}<p class="mp-hint" role="status" data-part="checked">{checked}</p>{/if}
      <p>
        <button type="button" class="mp-button" disabled={working || !checking} onclick={checkPasskey} data-part="check-passkey">{CHECK_PASSKEY}</button>
      </p>
    {:else if unsigned}
      <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{unsigned}</span></p>
    {/if}
    <p>
      <button type="button" class="mp-button mp-button-text" disabled={working} onclick={async () => (backedUp = await onBackUp())} data-part="back-up-first">Back up</button>
      {#if unsigned && typeof phase !== 'object' && phase !== 'other-tabs' && !unchecked}<button type="button" class="mp-button mp-button-text" onclick={removeInstead} data-part="remove-instead">Remove from this browser</button>{/if}
    </p>
  </div>
  <div class="mp-dialog-actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="mp-button" autofocus disabled={working} onclick={cancel} data-part="cancel-delete-account">Cancel</button>
    <button type="button" class="mp-button mp-button-danger" disabled={working || !(kept || (armed && phase !== 'other-tabs'))} onclick={deleteAccount} data-part="delete-account-confirm">{#if !unchecked}{@html iconMarkup('passkey')}{/if}{working ? 'Deleting' : unchecked ? DELETE_ANYWAY : 'Delete account'}</button>
  </div>
</dialog>
