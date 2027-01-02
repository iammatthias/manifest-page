<script lang="ts">
  // The passkey gate (flow.md, screen 0): the only thing Studio shows until a passkey succeeds. It names
  // no account (DESIGN 33.3, R2). "Sign in" is the one login: any passkey of the site, and the one that
  // answers decides which account opens or is added (R3). "Create a passkey" asks the publisher's name
  // first, then makes a new account with one prompt (33.5). With no account here, "Restore a backup";
  // with some, the quiet "Remove everything from this browser" (33.7). Every prompt is caused by the
  // tap on the button that names it.
  import type { LocalId, StudioStore } from '@manifest/adapters-browser';
  import { iconMarkup, SHELL } from '@manifest/brand';
  import type { AuthorService } from '@manifest/core';
  import { completeRecovery, type ChallengeInput, type VerifierProfile, type WebAuthnProof } from '@manifest/protocol';
  import { errorMessage } from './author';
  import { DEPARTURE_LINE, type Departure } from './delete-account';
  import type { GateState } from './gate';
  import { afterCreation } from './read';
  import { mayCarry, prfSupported } from './platform';
  import { NOTICE_TEXT } from './notices';
  import { NO_PRF_LINE } from './wrong-key';
  import { PASSKEY_CANCELLED, PasskeyError, armIdentity, armProof, armRead, ceremonyProblem, create, read, sign, type Assertion } from './passkey';
  import { freeName } from './passkey-note';
  import { NOT_RESTORED, WAIT_MS, addBackup, foundIdentity, foundStudio, noteForHome, settleWaiting, signIn, waitingOf, type Found, type FromBackup, type Recovery, type Waiting } from './signin';
  import { applyRestore, type RestorePreview } from './backup';
  import { onChangedElsewhere } from './held';
  import { accountsIn } from './publisher';
  import { keepWork } from './persistence';
  import RemoveDialog from './RemoveDialog.svelte';
  import RestoreDialog from './RestoreDialog.svelte';
  import StudioFooter from './StudioFooter.svelte';
  import StudioHeader from './StudioHeader.svelte';
  import { readerOrigin } from './shell';
  import { routeNotices } from '../sw/notice';
  import { tick, untrack } from 'svelte';

  interface Props {
    gate: GateState;
    store: StudioStore;
    service: AuthorService;
    profile: VerifierProfile;
    /** How Studio was just left, if it was: the gate says so. After a removal it offers "Sign in" first, after a deletion "Create a passkey". */
    left: Departure | null;
    /** "Switch account" (33.6): the read its tap started, which this gate takes as a "Sign in". */
    reading?: Promise<Assertion> | null;
    /** The gate passed. */
    onEnter: (projectId: LocalId) => void;
  }

  let { gate: initial, store, service, profile, left, reading = null, onEnter }: Props = $props();
  const context = untrack(() => ({ store, service, profile }));
  /** After a removal, the passkey the person already has comes first, for that page load. */
  const afterRemoval = untrack(() => left === 'removed');
  let leftLine = $state(untrack(() => (left ? DEPARTURE_LINE[left] : '')));
  /** Whether the browser holds an account, asked again when another tab may have added or removed one (`recount`). */
  let gate = $state.raw<GateState>(untrack(() => initial));

  let running = $state<'create' | 'sign-in' | 'saving' | null>(null);
  let problem = $state('');
  let remove = $state<RemoveDialog>();
  let restore = $state<RestoreDialog>();
  /** A publisher made or found whose save failed: the next tap saves it again with no prompt. */
  let unsaved: Found | null = null;
  /** Recovery's next prompt, waiting for its own tap. */
  let step = $state.raw<{ label: 'Confirm' | 'Confirm again'; fire: () => void; cancel: () => void } | null>(null);
  /** The passkey signing in holds bytes Studio cannot read: the confirm step does not say it holds nothing. */
  let holdsBytes = $state(false);
  /**
   * A backup chosen while the gate holds no account (33.4, H1): it waits in page memory for the next
   * "Sign in" here, which decides it, and for 30 minutes at most (N6). A refused login leaves it
   * waiting; "Create a passkey", "Cancel" and a reload drop it.
   */
  let waiting = $state.raw<Waiting | null>(null);
  let waitTimer: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(waitTimer));
  function wait(next: Waiting | null, line = '') {
    clearTimeout(waitTimer);
    waiting = next;
    waitLine = line;
    if (next) waitTimer = setTimeout(() => wait(null, NOT_RESTORED), WAIT_MS);
  }
  let waitLine = $state('');

  /**
   * Whether the browser holds an account, asked again when this page is focused, when another tab commits
   * (held.ts), and before a chosen backup waits: a gate that loaded before another tab added one offers no
   * Restore, and a backup waiting on it goes, with its line (33.4; build review 33b F2). True when it holds one.
   */
  async function recount(): Promise<boolean> {
    const listed = await accountsIn(store);
    if (listed.kind !== 'ok') return false;
    const holds = listed.accounts.length > 0;
    gate = { kind: holds ? 'locked' : 'new' };
    if (holds && waiting) wait(null, NOT_RESTORED);
    return holds;
  }
  $effect(() => {
    const again = () => void recount();
    const stop = onChangedElsewhere(again);
    window.addEventListener('focus', again);
    return () => (stop(), window.removeEventListener('focus', again));
  });

  async function chosen(checked: Extract<RestorePreview, { kind: 'ready' }>) {
    problem = '';
    leftLine = '';
    if (await recount()) return void (waitLine = NOT_RESTORED);
    // A file with drafts only names no publisher, so no login decides it: it is restored now, and the next account made or
    // added here takes its drafts, as before several accounts (DESIGN 33.16).
    if (checked.summary.publisherIds.length === 0) {
      const restored = await applyRestore(service, checked);
      return void (problem = restored.kind === 'failed' ? restored.message : 'This backup has only drafts. Create a passkey first.');
    }
    wait(await waitingOf(checked, profile));
  }

  /** "Create a passkey" asks the publisher's name first (33.5); a cancelled creation keeps what was typed. */
  let naming = $state(false);
  let name = $state('');
  let nameProblem = $state('');
  let nameField = $state<HTMLInputElement>();
  /**
   * Whether this browser says it evaluates the PRF (32.19 part 5), asked before "Create a passkey" is
   * enabled. False: the line that this browser cannot save to the passkey shows first; the passkey can
   * still be made, and it signs.
   */
  let prf = $state<'asking' | 'yes' | 'no'>('asking');
  $effect(() => {
    const ask = (globalThis.PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> } | undefined)?.getClientCapabilities;
    void (ask ? ask.call(globalThis.PublicKeyCredential).catch(() => undefined) : Promise.resolve(undefined)).then((capabilities) => (prf = prfSupported(capabilities) ? 'yes' : 'no'));
  });

  // The site's own news (offline ready, an update) waits for Studio; the gate stays quiet.
  $effect(() => {
    routeNotices(() => {});
    return () => routeNotices(null);
  });

  // "Switch account": the read started on the tap in the account menu goes on here, as a "Sign in".
  $effect(() => {
    const started = untrack(() => reading);
    if (started) untrack(() => signInWith(started));
  });

  const STATUS = { create: 'Waiting for your passkey.', 'sign-in': 'Waiting for your passkey.', saving: 'Saving.' } as const;
  const status = $derived(running ? STATUS[running] : step ? '' : waitLine || leftLine);

  /**
   * What a login does with a backup that waited: `Waiting`, the file as the login took it at its tap, so the 30 minutes
   * ending while it runs do not leave the gate stuck (build review 33b, Note 2); `dropped`, the login found an account
   * held, so the file went, and home says so; null, none waited.
   */
  type Taken = Waiting | 'dropped' | null;

  async function save(found: Found, file: Taken = waiting) {
    running = 'saving';
    unsaved = found;
    const saved = await foundStudio(context, found);
    running = null;
    if (saved.kind === 'failed') return void (problem = saved.message);
    unsaved = null;
    if (saved.kind === 'refused') return void (problem = saved.line);
    void keepWork({ kind: 'publisher-created' });
    await entered(saved.projectId, file);
  }

  /** An account opened: a waiting backup merges into it when it is its own, else it is dropped with a line home says (33.3). */
  async function entered(projectId: LocalId, file: Taken) {
    wait(null);
    if (file === 'dropped') noteForHome(NOT_RESTORED);
    else if (file) await settleWaiting(context, file, projectId).catch(() => {});
    onEnter(projectId);
  }

  /** Step 5: the waiting backup, as the login took it, is the account this passkey opens. */
  async function fromBackup(signed: FromBackup, file: Waiting) {
    running = 'saving';
    const added = await addBackup(context, file, signed);
    running = null;
    if (added.kind === 'failed') return void (problem = added.message);
    if (added.kind === 'refused') return void (problem = added.line);
    wait(null);
    onEnter(added.projectId);
  }

  function failed(error: unknown, signingIn: boolean) {
    running = null;
    step = null;
    // "Cancel" on the confirm step is the person's own choice: no error for it.
    if (error instanceof PasskeyError && error.reason === 'cancelled' && error.message === 'closed') return void (problem = '');
    problem = error instanceof PasskeyError ? ceremonyProblem(error, signingIn) : errorMessage(error);
  }

  /** "Create a passkey": the publisher's name, then the passkey (33.5). A save that failed goes again with no prompt. */
  async function startCreating() {
    if (unsaved) return void save(unsaved).catch((error) => failed(error, false));
    leftLine = '';
    problem = '';
    // The gate is about to hold an account: a waiting backup goes (N6).
    wait(null);
    naming = true;
    await tick();
    nameField?.focus();
  }

  /** "Continue": the passkey, named for its publisher, made with one prompt. */
  function createIdentity(event: SubmitEvent) {
    event.preventDefault();
    const typed = name.trim();
    if (!typed) {
      nameProblem = 'Enter a name.';
      nameField?.focus();
      return;
    }
    const made = create(armIdentity(profile, () => freeName(typed, null)), profile);
    problem = '';
    running = 'create';
    void made
      .then((created) => foundIdentity(created, (projectId, keyId) => afterCreation(projectId, created, keyId)))
      .then(save)
      .catch((error) => failed(error, false));
  }

  /** "Sign in": whichever passkey the person picks, reading its value. */
  function useExisting() {
    if (unsaved) return void save(unsaved).catch((error) => failed(error, true));
    signInWith(read(armRead(profile, [])));
  }

  function signInWith(answered: Promise<Assertion>) {
    leftLine = '';
    problem = '';
    running = 'sign-in';
    // The file waiting at the tap: a drop while the prompt is open is decided by the login, which says so on home.
    const took = waiting;
    let file: Taken = took;
    void answered
      .then((assertion) => signIn(context, assertion, took?.claim ?? null))
      .then(async ({ signed, holdsAccounts }) => {
        // The browser holds an account the gate did not know of: Restore goes, and so does a waiting backup (33.4).
        if (holdsAccounts) {
          gate = { kind: 'locked' };
          if (file) {
            file = 'dropped';
            wait(null, NOT_RESTORED);
          }
        }
        if (signed.kind === 'open') return entered(signed.projectId, file);
        if (signed.kind === 'save') return save(signed.found, file);
        if (signed.kind === 'backup') return fromBackup(signed, file as Waiting);
        running = null;
        if (signed.kind === 'refused') return void (problem = signed.line);
        await recover(signed, file);
      })
      .catch((error) => failed(error, true));
  }

  /**
   * An identity with no value of ours: two more prompts, "Confirm" then "Confirm again", each its own
   * tap. Bytes it held that Studio cannot read go to the merge once the publisher is saved (MP2-202).
   */
  async function recover({ start, userHandle, credentialId, held, merge }: Recovery, file: Taken) {
    let proofs = 0;
    holdsBytes = held;
    const recovered = await completeRecovery(start, profile, (input, credentialId) => tapFor(proofs++ === 0 ? 'Confirm' : 'Confirm again', input, credentialId));
    step = null;
    if (!recovered.ok) throw new PasskeyError('rejected', recovered.failure);
    await save({
      founded: { ...recovered.value, userHandle, displayLabel: '', credential: { label: '', transports: [] } },
      came: held ? { via: 'sign-in', kind: 'identity', changed: false } : { via: 'sign-in', kind: 'none' },
      merge,
      // The founding passkey's own handle, learned here: its signatures verified as the recovery's proofs.
      opensWith: { credentialId, handle: userHandle },
    }, file);
  }

  /** Arms one recovery proof and waits for its button. A cancel leaves the same button with one line. */
  async function tapFor(label: 'Confirm' | 'Confirm again', input: ChallengeInput, credentialId: string): Promise<WebAuthnProof> {
    const armed = await armProof(profile, input, credentialId);
    return new Promise((resolve, reject) => {
      step = {
        label,
        cancel: () => reject(new PasskeyError('cancelled', 'closed')),
        fire: () => {
          const signed = sign(armed);
          problem = '';
          running = 'sign-in';
          signed.then(
            ({ proof }) => {
              running = null;
              resolve(proof as WebAuthnProof);
            },
            (error: unknown) => {
              running = null;
              if (error instanceof PasskeyError && error.reason === 'cancelled') problem = PASSKEY_CANCELLED;
              else reject(error);
            },
          );
        },
      };
    });
  }

  const docsHref = () => `${readerOrigin()}/docs`;
</script>

{#snippet createButton(primary: boolean)}
  <button type="button" class="mp-button" class:mp-button-primary={primary} disabled={running !== null || prf === 'asking'} onclick={startCreating} data-part="create">Create a passkey</button>
{/snippet}
{#snippet signInButton(primary: boolean)}
  <button type="button" class="mp-button" class:mp-button-primary={primary} disabled={running !== null} onclick={useExisting} data-part="use-existing">Sign in</button>
{/snippet}

<StudioHeader>
  <nav class={SHELL.nav} aria-label="Primary"><a href={docsHref()} data-part="gate-docs">Docs</a></nav>
</StudioHeader>

<main class="mp-page mp-gate" data-part="gate" data-gate={gate.kind}>
  {#if !naming}<h1 class="mp-page-title">{step || gate.kind === 'locked' || afterRemoval || waiting ? 'Sign in' : 'Publish with a passkey'}</h1>{/if}
  {#if step}
    {@const current = step}
    <p class="mp-hint" data-part="confirm-line">{holdsBytes ? 'Studio cannot read what this passkey holds. Confirm to continue.' : 'This passkey has no publications stored. Confirm to continue.'}</p>
    <div class="mp-gate-actions">
      <button type="button" class="mp-button mp-button-primary" disabled={running !== null} onclick={() => current.fire()} data-part="confirm">{current.label}</button>
      <button type="button" class="mp-button" disabled={running !== null} onclick={() => current.cancel()} data-part="cancel-recovery">Cancel</button>
    </div>
  {:else if naming}
    <form class="mp-gate-name" onsubmit={createIdentity} novalidate data-part="publisher-naming">
      <h1 class="mp-step-title"><label for="mp-publisher-name">Publisher name</label></h1>
      <div class="mp-field">
        <div class="mp-inline-form">
          <input
            class="mp-input"
            id="mp-publisher-name"
            bind:this={nameField}
            bind:value={name}
            type="text"
            autocomplete="off"
            autocapitalize="words"
            spellcheck="false"
            enterkeyhint="done"
            maxlength="64"
            aria-describedby={nameProblem ? 'mp-publisher-name-error' : undefined}
            aria-invalid={nameProblem ? 'true' : undefined}
            oninput={() => (nameProblem = '')}
            data-part="publisher-name"
          />
          <button type="submit" class="mp-button mp-button-primary" disabled={running !== null} data-part="create-continue">Continue</button>
        </div>
        {#if nameProblem}<p class="mp-field-error" id="mp-publisher-name-error" role="alert">{@html iconMarkup('warning')}<span>{nameProblem}</span></p>{/if}
      </div>
    </form>
  {:else}
    <div class="mp-gate-actions">
      {#if gate.kind === 'locked' || afterRemoval}
        {@render signInButton(true)}
        {@render createButton(false)}
      {:else if waiting}
        {@render signInButton(true)}
        {@render createButton(false)}
      {:else}
        {@render createButton(true)}
        {@render signInButton(false)}
      {/if}
    </div>
  {/if}
  {#if !step && prf === 'no'}<p class="mp-hint" data-part="no-prf">{NO_PRF_LINE}</p>{/if}
  {#if naming && !step && !mayCarry(navigator.userAgent, navigator.userAgentData)}<p class="mp-hint" data-part="carry-line">{NOTICE_TEXT.publishes} {NOTICE_TEXT.unsupported}</p>{/if}
  {#if waiting && !step && !naming}
    <p class="mp-notice" role="status" data-part="backup-waiting"><span>Sign in to restore this backup.</span><button type="button" class="mp-button mp-button-text" disabled={running !== null} onclick={() => wait(null)} data-part="backup-cancel">Cancel</button></p>
  {/if}
  {#if problem}<p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
  <p class="mp-hint" role="status" aria-live="polite" data-part="gate-status">{status}</p>
  {#if naming && !step}
    <p class="mp-gate-other"><button type="button" class="mp-button mp-button-text" disabled={running !== null} onclick={() => ((naming = false), (nameProblem = ''), (problem = ''))} data-part="name-cancel">Cancel</button></p>
  {:else if gate.kind === 'new' && !step}
    <p class="mp-gate-other"><button type="button" class="mp-button mp-button-text" disabled={running !== null} onclick={(event) => restore?.choose(event.currentTarget)} data-part="gate-restore">Restore a backup</button></p>
  {:else if gate.kind === 'locked' && !step}
    <p class="mp-gate-other"><button type="button" class="mp-button mp-button-text" disabled={running !== null} onclick={(event) => remove?.open(event.currentTarget)} data-part="remove-from-gate">Remove everything from this browser</button></p>
  {/if}
</main>
<StudioFooter />

{#if gate.kind === 'locked'}<RemoveDialog bind:this={remove} {store} />{/if}
<RestoreDialog bind:this={restore} {service} {profile} publisherId={null} onChosen={(checked) => void chosen(checked)} onRefused={(message) => (problem = message)} />
