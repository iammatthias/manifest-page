<script lang="ts">
  // A publication's settings (flow.md, screen 6), a page of their own: name, description, look and
  // short link. Changing the look affects new editions only; published editions keep the look they were
  // signed with. Opened from the writing page it shows the look alone, with the same Save and Sign. The
  // title is always the publication's name, so no path signs a publication this page does not name (fix
  // review 3, R3-1). From the writing page a publication with no signature here is not changed at all:
  // the page says so, and home marks it.
  //
  // A published publication's settings are signed (DESIGN 27.16). "Save" first reads the passkey (one
  // prompt), so a change another browser signed is merged before this one is made; then "Sign" signs
  // the new settings (one prompt). Each prompt is prepared before its button is enabled. Leaving the
  // page between the two leaves the change on home's "Sign".
  //
  // Settings that arrived with no signature here are named above the fields ("Not signed here"); a
  // field changed back is signed as this browser's own. What "Sign" also signs that no signature here
  // covers is drawn by Covers.svelte from the ceremony itself, and passkey.ts makes no prompt until
  // it is (DESIGN 29.3 items 4, 7 and 9).
  //
  // "Delete publication" asks once, naming it and its entry count. For a published one the confirm's
  // button makes one prompt that signs its closing and writes the passkey (publication.prepareClose);
  // one never published is deleted with no prompt.
  import { onDestroy, onMount, untrack } from 'svelte';
  import type { StudioStore } from '@manifest/adapters-browser';
  import { applyFieldKind, clearFieldError, iconMarkup, openDialog, setFieldError, showId } from '@manifest/brand';
  import type { CurrentLocalPublication } from '@manifest/core';
  import type { InertNode } from '@manifest/editor';
  import type { VerifierProfile } from '@manifest/protocol';
  import { AuthorCallError, errorMessage, type Author } from './author';
  import { identityKeys } from './gate';
  import { readOwn, type Read } from './read';
  import type { Act } from './act';
  import { armSlot, commitTap, slotAct, slotCeremony, type Slot } from './slot';
  import { publicationSeed } from './look';
  import StudioHeader from './StudioHeader.svelte';
  import StudioFooter from './StudioFooter.svelte';
  import type { Expiry } from './expiry';
  import ExpiryField from './ExpiryField.svelte';
  import LookChooser from './LookChooser.svelte';
  import { LAST_PUBLICATION_PREFIX, accountKey, readKey, removeKey } from './local-keys';
  import { NOTICE_TEXT } from './notices';
  import { CHANGED, NOT_DELETED, NOT_SIGNED, PASSKEY_CANCELLED, PasskeyError, REPLACED, TOO_LARGE, armRead, read, refusedAfterPrompt, type ArmedCeremony, type ArmedRead, type Performed } from './passkey';
  import { claim, onBridgeSettled, onChangedElsewhere, onReplaced } from './held';
  import Covers from './Covers.svelte';
  import { NOT_SIGNED_HERE, prepareSigning } from './unsigned';
  import { counted } from './usage';
  import { listPublications, type SettingsContext as Context } from './shelf';
  import { updatePublication } from './assign';
  import { markedStandalone, standaloneIds } from './standalone';
  import { brandingOf, lookChoiceOf, nameTaken, sameLook, type LookChoice } from './start';
  import { WITHDRAWN_TEXT, onWithdraw, withdrawn } from './withdraw';

  interface Props {
    target: CurrentLocalPublication;
    context: Context;
    /** What the look is shown on: a draft's title and first blocks. */
    sample: { title: string; nodes: readonly InertNode[] | null };
    /** Every setting, or the look alone. */
    showing: 'all' | 'look';
    author: Author;
    store: StudioStore;
    /** For the passkey prompts a published publication's settings make. */
    profile: VerifierProfile;
    /** Resolves once home has listed the change (and prepared its own prompts), so the prompt prepared here afterwards is the one that stands. */
    onSaved: (publication: CurrentLocalPublication) => Promise<void> | void;
    /** The publication is gone from this browser. */
    onDeleted: (publicationId: string) => void;
    /** What the read before a signed change brought, for home's notes. */
    onRead: (read: Read) => void;
    /** Back to the page this one was opened from. */
    onLeave: () => void;
  }

  let { target, context, sample, showing, author, store, profile, onSaved, onDeleted, onRead, onLeave }: Props = $props();

  const opening = untrack(() => target);
  let publication = $state.raw<CurrentLocalPublication>(opening);
  /** The page's title: the publication's name, which is what names the publication "Sign" signs. */
  let titleElement = $state<HTMLElement>();
  let confirm = $state<HTMLDialogElement>();
  let name = $state(opening.title);
  let description = $state(opening.description);
  let expiry = $state<Expiry>(opening.expiry ?? null);
  /** The look the page opened with: a look left alone is not a change. */
  const openedLook: LookChoice = lookChoiceOf(opening.branding);
  let look = $state<LookChoice>(openedLook);
  /** Whether this account may list the publication under a short link; its section has a heading then. */
  let listed = $state(false);
  let saving = $state(false);
  let problem = $state('');
  /** The read "Save" makes for a published publication, prepared when the page opens. */
  let reading = $state.raw<ArmedRead | null>(null);
  /** The signature over the saved settings, prepared after the read: the form's button is then "Sign". */
  let signing = $state.raw<Slot | null>(null);
  /** The read "Sign" or the delete's "Delete" makes first when the session no longer allows its write (act.ts). */
  let actRead = $state.raw<ArmedRead | null>(null);
  /** One line of status while a tap's read and act run, or "Continue" when the second prompt did not start. */
  let acting = $state('');
  let continuing = $state.raw<(() => void) | null>(null);
  /** Deleting: the confirm, then the delete itself. */
  let deleting = $state(false);
  let closing = $state(false);
  let deleteTrigger = $state<HTMLButtonElement>();
  let nameField = $state<HTMLInputElement>();
  const fieldId = $props.id();
  /** The prompt that deletes a published publication, prepared when the confirm opens. */
  let closeReady = $state.raw<Slot | null>(null);
  /** A published publication that no signature here covers is deleted with no prompt (DESIGN 29.3 item 6): prepareClose answers no ceremony. */
  let closeFree = $state(untrack(() => context.unproven));
  /**
   * True while "Sign" or the delete's prompt is withdrawn: another tab committed a change, or a
   * script's prepare replaced the ceremony (release review S3). They are prepared again first.
   */
  let disarmed = $state(false);

  /** Prepares "Sign" and the delete's prompt again, whichever is showing, on the ground as it is now. */
  async function rearm() {
    if (withdrawn()) return;
    const { publicationId } = publication;
    disarmed = true;
    if (signing) {
      const again = await prepareSign(publicationId);
      if (withdrawn()) return;
      if (!again) return onLeave();
      signing = again;
    }
    if (deleting && context.published) await prepareClose(publicationId);
    disarmed = false;
    if (problem === REPLACED) problem = '';
  }
  $effect(() => {
    const stops = [
      onChangedElsewhere(() => {
        if (!saving && !closing && !continuing && (signing || closeReady)) void rearm();
      }),
      onReplaced((id) => {
        if (slotCeremony(signing)?.ceremonyId !== id && slotCeremony(closeReady)?.ceremonyId !== id) return;
        disarmed = true;
        problem = REPLACED;
      }),
      onBridgeSettled(() => {
        if (disarmed && !saving && !closing && !continuing) void rearm();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  });

  /** Set once this tab's prompts are withdrawn (withdraw.ts): every prepared prompt is dropped and none is prepared again. */
  let withdrawnLine = $state('');
  $effect(() =>
    onWithdraw((why) => {
      withdrawnLine = WITHDRAWN_TEXT[why];
      reading = null;
      signing = null;
      closeReady = null;
    }),
  );

  /** Ends this page's hold on the publication's "Sign" (held.ts `claim`), taken once "Save" has read and saved. */
  let release = () => {};

  /** "List of issues" (DESIGN 34.6), for an account that may make short links: its code loads then. An issue
   * without a publication has no list (DESIGN 34.8): what home lists apart gets none. */
  const shortList = (element: HTMLElement) => {
    const publicationId = publication.publicationId;
    let stop: (() => void) | undefined;
    let gone = false;
    void import('./short-gate')
      .then((gate) => gate.shortLinks(store, author.projectId))
      .then(async (ui) => {
        if (!ui || (await standaloneIds(author, store)).apart.has(publicationId) || gone) return;
        stop = ui.mountList(element, author, publicationId);
        listed = true;
      });
    return () => {
      gone = true;
      listed = false;
      stop?.();
    };
  };

  onMount(() => {
    titleElement?.focus();
    if (context.published) void armReading();
  });

  async function armReading() {
    const keys = await identityKeys(author).catch(() => []);
    reading = keys.length > 0 && !withdrawn() ? armRead(profile, keys.map((key) => key.credentialId)) : null;
    // An act's read is of the one passkey this browser signs with, which its write is for.
    actRead = keys[0] && !withdrawn() ? armRead(profile, [keys[0].credentialId]) : null;
  }

  const prompted = (error: unknown, cancelled: string) =>
    error instanceof PasskeyError ? (error.reason === 'cancelled' ? cancelled : error.reason === 'too-large' ? TOO_LARGE : error.reason === 'withdrawn' ? error.message : 'The passkey could not be verified. Try again.') : errorMessage(error);
  const stale = (error: unknown) => error instanceof AuthorCallError && error.error.code === 'STALE_PREPARATION';

  const prepareSign = (publicationId: string) => armSlot(profile, () => prepareSigning(author, 'publication.prepareSign', { projectId: author.projectId, publicationId }));

  const acts = $derived({ profile, author, store });
  const commitCounted = (ready: ArmedCeremony, performed: Performed) => commitTap(acts, ready, performed);
  /** One of the page's acts (slot.ts): the tap is its one prompt, or the read and then the prompt. */
  function runAct(slot: Slot, again: () => Promise<Slot | null>, finish: Act<void>['finish'], actLine: string) {
    acting = '';
    continuing = null;
    return slotAct(acts, slot, actRead, again, finish, (line) => (acting = line), actLine);
  }

  /**
   * Opened for the look alone on a publication no signature here covers: nothing is offered. A value
   * can bring such a publication, the person has not acted on it in this browser, and its "Sign"
   * would sign all of it (fix review 3, R3-1). Home marks it and names it; its settings open there.
   */
  const unsignedLook = $derived(showing === 'look' && context.unproven);
  const editing = $derived(!signing && !unsignedLook);
  /** The fields the person changed, laid over `current`: a field left alone keeps what `current` holds. */
  function changesOver(current: CurrentLocalPublication, opened: CurrentLocalPublication) {
    const title = name.trim();
    const kept = sameLook(look, openedLook);
    const branding = kept ? current.branding : { ...brandingOf(look), publisherMark: current.branding.publisherMark };
    return {
      changed: title !== opened.title || description.trim() !== opened.description || expiry !== (opened.expiry ?? null) || !kept,
      fields: {
        title: title !== opened.title ? title : current.title,
        description: description.trim() !== opened.description ? description.trim() : current.description,
        branding,
        expiry: expiry !== (opened.expiry ?? null) ? expiry : (current.expiry ?? null),
      },
    };
  }

  /** A refusal under its field, tied to it, with focus back on the field. */
  function fieldProblem(field: HTMLInputElement, message: string) {
    problem = '';
    setFieldError(field, message).dataset.part = 'name-problem';
  }

  /** "Save": for a published publication the read comes first, as the first thing the tap does. */
  async function save(event: SubmitEvent) {
    event.preventDefault();
    const opened = publication;
    if (saving) return;
    if (signing) return void sign(signing);
    if (!name.trim()) {
      if (nameField) fieldProblem(nameField, 'Enter a name.');
      return;
    }
    if (!changesOver(opened, opened).changed) return onLeave();
    if (name.trim() !== opened.title && (await nameTaken(author, name, opened.publicationId, await standaloneIds(author, store).then((found) => found.apart, () => markedStandalone(author.projectId))).catch(() => false))) {
      if (nameField) fieldProblem(nameField, 'You already have a publication with this name.');
      return;
    }
    const answered = context.published && reading ? read(reading) : null;
    saving = true;
    problem = '';
    try {
      let current = opened;
      if (answered) {
        onRead(await readOwn(profile, author, store, await answered));
        const found = (await listPublications(author)).find((item) => item.publicationId === opened.publicationId);
        // Another browser deleted it, and the read brought that.
        if (!found) return gone(opened.publicationId);
        current = found;
      }
      // Opened from home, the writer picked this publication by its name; a look opened from the writing page is Studio's pick.
      const saved = await updatePublication(author, current, changesOver(current, opened).fields, showing === 'all' ? 'writer' : 'studio');
      publication = saved;
      await onSaved(saved);
      if (!context.published) return onLeave();
      // From here the page holds the publication's "Sign": home prepares nothing in its slot until it closes.
      release = claim(saved.publicationId);
      const slot = await prepareSign(saved.publicationId);
      if (!slot) return onLeave();
      if (!withdrawn()) signing = slot;
    } catch (error) {
      problem = prompted(error, PASSKEY_CANCELLED);
      if (context.published) void armReading();
    } finally {
      saving = false;
    }
  }

  /** "Sign": one prompt that signs the saved settings and writes the passkey, or the read and then that prompt (act.ts). */
  function sign(slot: Slot) {
    if (disarmed) return;
    const { publicationId } = publication;
    let wrote: boolean | null = false;
    const tapped = runAct(
      slot,
      async () => (signing = await prepareSign(publicationId)),
      async (ready, performed) => {
        wrote = ready.armed.write ? performed.written : false;
        await commitCounted(ready, performed);
      },
      SIGNING_LINE,
    );
    saving = true;
    problem = '';
    const settled = () => {
      saving = false;
      acting = '';
    };
    // While "Continue" waits nothing prepares "Sign" again under it (`rearm` waits on `continuing`).
    void tapped
      .then((result) => {
        if (result.kind === 'continue') {
          settled();
          continuing = () => ((continuing = null), (saving = true), void result.run().then(signed, failed).finally(settled));
          return;
        }
        if (result.kind === 'stopped') onRead(result.read);
        else signed();
        settled();
      })
      .catch(async (error: unknown) => {
        await failed(error);
        settled();
      });
    function signed() {
      release();
      signing = null;
      void onSaved(publication);
      onLeave();
    }
    async function failed(error: unknown) {
      problem = refusedAfterPrompt(wrote, 'Not signed', stale(error) ? CHANGED : prompted(error, NOT_SIGNED));
      // Prepared again, so the next tap is one prompt.
      const again = await prepareSign(publicationId);
      if (withdrawn()) return;
      signing = again;
      if (!signing) onLeave();
    }
  }

  const SIGNING_LINE = 'Signing…';
  const DELETING_LINE = 'Deleting…';

  /** Left with the signature still waiting, however it was left: home prepares its own "Sign" for it (the one prepared here took its place in core). */
  onDestroy(() => {
    release();
    if (signing) void onSaved(publication);
  });

  async function prepareClose(publicationId: string): Promise<Slot | null> {
    closeReady = null;
    let free = false;
    const slot = await armSlot(profile, async () => {
      const answer = await author.call2('publication.prepareClose', { projectId: author.projectId, publicationId });
      free = answer.ceremony === null;
      return answer;
    });
    closeFree = free;
    closeReady = !withdrawn() ? slot : null;
    return closeReady;
  }

  /** "Delete publication": the confirm. A published one's prompt is prepared before its button is enabled. */
  function askDelete() {
    deleting = true;
    problem = '';
    void openDialog(confirm!, { opener: deleteTrigger ?? null });
    if (context.published) void prepareClose(publication.publicationId);
  }

  /** The confirm closed with nothing deleted. */
  function cancelDeleting() {
    deleting = false;
    continuing = null;
    problem = '';
  }

  function gone(publicationId: string) {
    onDeleted(publicationId);
    onLeave();
  }

  function deleted(publicationId: string) {
    const last = accountKey(LAST_PUBLICATION_PREFIX, author.projectId);
    if (readKey(last) === publicationId) removeKey(last);
    gone(publicationId);
  }

  /** "Delete": a published publication's closing is signed with one prompt, the first thing the tap does; one never published is deleted here. */
  function deleteNow() {
    if (closing) return;
    const { publicationId } = publication;
    const ready = closeReady;
    if (context.published && !closeFree && (!ready || disarmed)) return;
    let wrote: boolean | null = false;
    const done = ready
      ? runAct(
          ready,
          () => prepareClose(publicationId),
          async (armed, performed) => {
            wrote = armed.armed.write ? performed.written : false;
            await commitCounted(armed, performed);
          },
          DELETING_LINE,
        )
      : author.call2('publication.delete', { projectId: author.projectId, publicationId }).then(() => ({ kind: 'done' as const, value: undefined }));
    closing = true;
    problem = '';
    const failed = (error: unknown) => {
      problem = refusedAfterPrompt(wrote, 'Not deleted', stale(error) ? CHANGED : prompted(error, NOT_DELETED));
      if (context.published) void prepareClose(publicationId);
    };
    const settled = () => {
      closing = false;
      acting = '';
    };
    // While "Continue" waits nothing prepares the delete again under it (`rearm` waits on `continuing`), and Cancel still works.
    void done
      .then((result) => {
        if (result.kind === 'continue') {
          settled();
          continuing = () => ((continuing = null), (closing = true), void result.run().then(() => deleted(publicationId), failed).finally(settled));
          return;
        }
        if (result.kind === 'done') deleted(publicationId);
        if (result.kind === 'stopped') {
          onRead(result.read);
          void prepareClose(publicationId);
        }
        settled();
      })
      .catch((error: unknown) => {
        failed(error);
        settled();
      });
  }

  const EXPIRES = 'New issues expire';
  const entries = (count: number) => (count === 1 ? '1 issue' : `${count} issues`);
  const FIELD = { title: 'Name', description: 'Description', branding: 'Look', expiry: EXPIRES } as const;
</script>

<StudioHeader onBack={onLeave} />

<main class="mp-page mp-settings" data-part="settings-page" data-show={showing}>
  <h1 class="mp-page-title" id="mp-settings-title" tabindex="-1" bind:this={titleElement}>{publication.title}</h1>
  <form onsubmit={save} novalidate>
    {#if unsignedLook}<p class="mp-notice" data-part="look-not-signed">{NOT_SIGNED_HERE}. Change the look from home.</p>{/if}
    {#if editing}
      {#if context.notSigned.length > 0}<p class="mp-notice" data-part="not-signed-settings">{NOT_SIGNED_HERE}: {context.notSigned.map((member) => FIELD[member]).join(', ')}</p>{/if}
      {#if showing === 'all'}
        <section class="mp-settings-group" aria-label="Details">
          <div class="mp-field">
            <label class="mp-label" for="{fieldId}-name">Name</label>
            <input class="mp-input" id="{fieldId}-name" bind:this={nameField} bind:value={name} maxlength="160" oninput={(event) => clearFieldError(event.currentTarget)} {@attach (element) => applyFieldKind(element, 'name')} data-part="name" />
          </div>
          <div class="mp-field">
            <label class="mp-label" for="{fieldId}-description">Description</label>
            <textarea class="mp-input" id="{fieldId}-description" rows="2" maxlength="1024" bind:value={description} {@attach (element) => { applyFieldKind(element, 'sentence'); element.setAttribute('enterkeyhint', 'enter'); }} data-part="description"></textarea>
          </div>
          <ExpiryField label={EXPIRES} value={expiry} onChange={(next) => (expiry = next)} />
        </section>
      {/if}
      <section class="mp-settings-look" aria-labelledby="{fieldId}-look">
        <h2 class="mp-section-label" id="{fieldId}-look">Look</h2>
        <LookChooser {look} name={name.trim() || publication.title} title={sample.title} nodes={sample.nodes} markSeed={publication.branding.publisherMark ? publicationSeed(publication.publicationId) : null} number={context.size + 1} onChange={(next) => (look = next)} />
        {#if context.published}<p class="mp-hint">Applies to new issues.</p>{/if}
      </section>
      {#if showing === 'all'}
        {#if context.published}
          <section class="mp-settings-group" aria-label="Short link" hidden={!listed} data-part="short-list" {@attach shortList}></section>
        {/if}
        <section class="mp-settings-group" aria-label="Publication">
          <div data-part="publication-id" {@attach (element) => showId(element, { label: 'Publication ID', value: publication.publicationId })}></div>
          <p><button type="button" class="mp-button mp-button-text mp-button-danger" bind:this={deleteTrigger} onclick={askDelete} data-part="delete-publication">Delete publication</button></p>
        </section>
      {/if}
    {/if}
    <Covers ceremony={slotCeremony(signing)} named={() => titleElement} block />
    <div class="mp-page-actions">
      {#if acting && !deleting}<p class="mp-hint" role="status" data-part="act-status">{acting}</p>{/if}
      {#if !deleting}{#if withdrawnLine || problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{withdrawnLine || problem}</span></p>{/if}{/if}
      <button type="button" class="mp-button" onclick={onLeave} data-part="settings-cancel">{unsignedLook ? 'Back' : 'Cancel'}</button>
      {#if unsignedLook}
        <!-- Nothing to save or sign here. -->
      {:else if signing}
        {#if continuing}{@const go = continuing}<button type="button" class="mp-button mp-button-primary" onclick={go} data-part="continue">Continue</button>
        {:else}<button type="submit" class="mp-button mp-button-primary" disabled={saving || disarmed || (signing.kind === 'read-first' && !actRead)} data-part="settings-sign">{@html iconMarkup('check')}{NOTICE_TEXT.sign}</button>{/if}
      {:else}
        <button type="submit" class="mp-button mp-button-primary" disabled={saving || (context.published && !reading)} data-part="settings-save">{#if context.published}{@html iconMarkup('passkey')}{/if}Save</button>
      {/if}
    </div>
  </form>
</main>
<StudioFooter />

<dialog class="mp-dialog" aria-labelledby="mp-delete-publication-title" bind:this={confirm} onclose={cancelDeleting}>
  <h2 class="mp-dialog-title" id="mp-delete-publication-title">Delete “{publication.title}”?</h2>
  <div class="mp-dialog-body" data-part="delete-publication-dialog">
    <p data-part="entry-count">{entries(context.entries)}</p>
    {#if deleting}{#if withdrawnLine || problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{withdrawnLine || problem}</span></p>{/if}{/if}
  </div>
  <div class="mp-dialog-actions">
    <!-- svelte-ignore a11y_autofocus -->
    <button type="button" class="mp-button" autofocus disabled={closing} onclick={() => confirm?.close()}>Cancel</button>
    {#if acting && deleting}<p class="mp-hint" role="status" data-part="act-status">{acting}</p>{/if}
    {#if continuing && deleting}{@const go = continuing}<button type="button" class="mp-button mp-button-danger" onclick={go} data-part="continue">Continue</button>{/if}
    <button type="button" class="mp-button mp-button-danger" disabled={closing || (context.published && !closeFree && (!closeReady || disarmed || (closeReady.kind === 'read-first' && !actRead)))} onclick={deleteNow} data-part="delete-publication-confirm">{#if context.published && !closeFree}{@html iconMarkup('passkey')}{/if}Delete</button>
  </div>
</dialog>
