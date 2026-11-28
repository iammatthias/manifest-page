<script lang="ts" module>
  /** What the review names. `entry`: the title of the entry a publish adds or a delete removes. `close` deletes a publication. */
  export type Review = { kind: 'publish' | 'sign' | 'save' | 'delete' | 'close'; fingerprint: string; publication: string | null; entry: string | null };
</script>

<script lang="ts">
  // The review a script's signing request gets on Studio's page (HUMAN-AGENTS MP-ACT-004, release
  // review S2). It names the publisher by fingerprint, the operation, and the publication and entry
  // the passkey would sign, from what Studio holds, never from the request. What the signature
  // covers besides is drawn by Covers.svelte from the ceremony core holds, as on every other screen
  // (DESIGN 29.3 item 9). Its button makes the passkey prompt, the first thing its tap does; Cancel,
  // Escape or a tap outside decline before any prompt, so nothing is signed or written. A prepare
  // that needs the passkey read first (after a page load) gets the same review with "Check passkey"
  // (`check`): its tap reads the passkey, and the script's prepare then runs again (bridge.ts).
  import { iconMarkup, openDialog } from '@manifest/brand';
  import type { Performed } from '../bridge/bridge';
  import Covers from './Covers.svelte';
  import { PasskeyError, READ_FIRST, perform, type ArmedCeremony, type Outcome } from './passkey';
  import { CHECK_PASSKEY } from './publish';

  let dialog = $state<HTMLDialogElement>();
  let shown = $state.raw<Review | null>(null);
  let busy = $state(false);
  let armed = $state.raw<ArmedCeremony | null>(null);
  /** The read `check` makes on the tap; null while the review is of a ceremony. */
  let reading = $state.raw<(() => Promise<void>) | null>(null);
  /** The element that shows the publication's name: in the title for a sign, in the facts otherwise. */
  let nameElement = $state<HTMLElement>();
  /** Whether core still holds the ceremony (held.ts): checked at the tap, before the prompt. */
  let valid: () => boolean = () => false;
  let settle: ((done: Performed) => void) | null = null;
  /** What the last approved prompt did to the passkey, for the session once the script's commit answers (write.ts). Never handed to the script. */
  let outcome: Outcome | null = null;
  export const lastOutcome = (): Outcome | null => outcome;

  const TITLE = (r: Review) =>
    r.kind === 'publish' ? `Publish “${r.entry ?? ''}”?` : r.kind === 'delete' ? `Delete “${r.entry ?? 'Untitled'}”?` : r.kind === 'close' ? `Delete “${r.publication ?? ''}”?` : 'Save to your passkey?';
  const BUTTON: Record<Review['kind'], string> = { publish: 'Sign and publish', sign: 'Sign', save: 'Save', delete: 'Delete', close: 'Delete' };
  const removes = (r: Review) => r.kind === 'close' || r.kind === 'delete';

  /** Shows `review` until the person decides. One review at a time: a second request while one is open is refused. */
  export function ask(review: Review, ready: ArmedCeremony, stillHeld: () => boolean): Promise<Performed> {
    if (!dialog) return Promise.resolve({ kind: 'failed', code: 'INTERNAL_ERROR', message: 'The review could not open.' });
    if (settle) return Promise.resolve({ kind: 'failed', code: 'INTERACTION_REQUIRED', message: 'Another review is open on this page. Try again once it is answered.' });
    shown = review;
    armed = ready;
    reading = null;
    valid = stillHeld;
    return opened();
  }

  /**
   * Shows `review` with "Check passkey": `run` makes the read prompt first and resolves once the read
   * is taken. Resolves `performed` (no proof) after the read, `declined` before any prompt.
   */
  export function check(review: Review, run: () => Promise<void>): Promise<Performed> {
    if (!dialog) return Promise.resolve({ kind: 'failed', code: 'INTERNAL_ERROR', message: 'The review could not open.' });
    if (settle) return Promise.resolve({ kind: 'failed', code: 'INTERACTION_REQUIRED', message: 'Another review is open on this page. Try again once it is answered.' });
    shown = review;
    armed = null;
    reading = run;
    valid = () => true;
    return opened();
  }

  function opened(): Promise<Performed> {
    busy = false;
    const answered = new Promise<Performed>((resolve) => (settle = resolve));
    void openDialog(dialog!, { dismiss: 'explicit' }).then(() => finish({ kind: 'declined' }));
    return answered;
  }

  /** What a refused prompt tells the script. A tap whose session no longer allows its write made no prompt: the script prepares again, and that review reads the passkey. */
  const failedOf = (error: unknown): Performed =>
    error instanceof PasskeyError && error.reason !== 'cancelled'
      ? error.reason === 'withdrawn' && error.tap !== null
        ? { kind: 'failed', code: 'STALE_PREPARATION', message: 'Prepare it again. Studio reads your passkey first.', diagnosticCode: 'read-needed' }
        : { kind: 'failed', code: error.reason === 'withdrawn' ? 'INTERACTION_REQUIRED' : 'PASSKEY_UNAVAILABLE', message: error.reason === 'withdrawn' ? error.message : 'The passkey did not sign.' }
      : { kind: 'failed', code: 'PASSKEY_CANCELLED', message: 'The passkey prompt was cancelled. Nothing was signed.' };

  function finish(done: Performed) {
    const resolve = settle;
    settle = null;
    armed = null;
    reading = null;
    resolve?.(done);
  }

  /** Escape declines, except while the prompt is open: the answer then decides. */
  function onkeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return;
    event.preventDefault();
    if (!busy) dialog?.close();
  }

  /** The button's tap: the prompt first, then the dialog closes with what it gave. */
  function approve() {
    if (busy) return;
    if (reading) {
      const read = reading();
      busy = true;
      void read.then(() => finish({ kind: 'performed', proof: null, written: null }), (error: unknown) => finish(failedOf(error))).finally(() => dialog?.close('done'));
      return;
    }
    if (!armed) return;
    if (!valid()) {
      finish({ kind: 'failed', code: 'STALE_PREPARATION', message: 'This changed. Try again.' });
      return void dialog?.close('done');
    }
    const prompted = perform(armed);
    busy = true;
    outcome = null;
    void prompted.then(
      ({ proof, written, asked, wrote }) => ((outcome = { asked, written, wrote }), finish({ kind: 'performed', proof, written })),
      (error: unknown) => finish(failedOf(error)),
    ).finally(() => dialog?.close('done'));
  }
</script>

<dialog class="mp-dialog" aria-labelledby="mp-review-title" bind:this={dialog} {onkeydown} data-part="bridge-review">
  {#if shown}
    <h2 class="mp-dialog-title" id="mp-review-title">{#if shown.kind === 'sign'}Sign <span bind:this={nameElement}>“{shown.publication ?? ''}”</span>?{:else}{TITLE(shown)}{/if}</h2>
    <div class="mp-dialog-body">
      <p>A script on this page asks for this.</p>
      <dl class="mp-facts" data-part="review-facts">
        <dt>Fingerprint</dt>
        <dd class="mp-mono">{shown.fingerprint}</dd>
        <!-- The title names the entry, or the publication it signs or deletes: neither is repeated. -->
        {#if (shown.kind === 'publish' || shown.kind === 'delete') && shown.publication}<dt>Publication</dt><dd bind:this={nameElement}>{shown.publication}</dd>{/if}
      </dl>
      <Covers ceremony={armed?.ceremony} named={() => nameElement} block />
      {#if reading}<p class="mp-hint" data-part="review-read-first">{READ_FIRST}</p>{/if}
    </div>
    <div class="mp-dialog-actions">
      <button type="button" class="mp-button" disabled={busy} onclick={() => dialog?.close()} data-part="review-cancel">Cancel</button>
      <button type="button" class={removes(shown) ? 'mp-button mp-button-danger' : 'mp-button mp-button-primary'} disabled={busy} onclick={approve} data-part="review-sign">{@html iconMarkup('passkey')}{reading ? CHECK_PASSKEY : BUTTON[shown.kind]}</button>
    </div>
  {/if}
</dialog>
