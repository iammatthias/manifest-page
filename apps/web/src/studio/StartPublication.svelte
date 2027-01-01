<script lang="ts">
  // Starting another publication (flow.md, screen 3), from "New publication" on home: a calm
  // full-screen step, one thing at a time: name, then look. The first publication is named at first
  // run (NamePublication.svelte); this also serves a draft with no publication left to publish to.
  // Cancelling at any step returns with nothing lost; the choices so far are kept for the next try,
  // even across a reload.
  import { iconMarkup, openDialog } from '@manifest/brand';
  import type { CurrentLocalPublication } from '@manifest/core';
  import type { InertNode, SavedDraft } from '@manifest/editor';
  import { tick, untrack } from 'svelte';
  import { UNEXPECTED, errorMessage, type Author } from './author';
  import LookChooser from './LookChooser.svelte';
  import { DEFAULT_LOOK, clearPending, isNamed, loadPending, makePublication, nameTaken, savePending, type LookChoice, type PendingStart } from './start';

  interface Props {
    author: Author;
    draft: SavedDraft;
    /** The first blocks of the draft, compiled, for the look samples. */
    nodes: readonly InertNode[] | null;
    /** A first-build publication to name instead of making a new one. */
    rename: CurrentLocalPublication | null;
    /** The publication exists; the caller assigns the draft and goes on to publish. */
    onDone: (publication: CurrentLocalPublication) => void;
    onCancel: () => void;
    /** Issues without a publication, which the name check leaves out. */
    standalone: ReadonlySet<string>;
    /** "No publication": publish this draft on its own instead (DESIGN 34.8). Absent when no draft is being published. */
    onAlone?: (() => void) | undefined;
  }

  let { author, draft, nodes, rename, onDone, onCancel, standalone, onAlone }: Props = $props();

  type Stage = { at: 'name'; problem: string | null } | { at: 'look' } | { at: 'making'; problem: string | null };

  // The component is made fresh for each start, so its first props are the ones that count.
  const first = untrack(() => ({ projectId: author.projectId, rename }));
  const saved = loadPending(first.projectId);
  let name = $state(saved?.name ?? (first.rename && isNamed(first.rename) ? first.rename.title : ''));
  let look = $state<LookChoice>(saved?.look ?? DEFAULT_LOOK);
  let made = saved?.made ?? null;
  // A reload resumes at the step the writer had reached.
  let stage = $state<Stage>(saved?.step === 'look' ? { at: 'look' } : { at: 'name', problem: null });

  let dialog = $state<HTMLDialogElement>();
  let nameField = $state<HTMLInputElement>();
  let heading = $state<HTMLElement>();

  const busy = $derived(stage.at === 'making' && stage.problem === null);

  function remember(step: PendingStart['step']) {
    savePending(author.projectId, { name: name.trim(), look, step, ...(made ? { made } : {}) });
  }

  $effect(() => {
    if (!dialog) return;
    const shown = dialog;
    void openDialog(shown, { dismiss: 'explicit' }).then((how) => how !== 'done' && onCancel());
    return () => shown.open && shown.close('done');
  });

  // Escape leaves, except while a save is in flight.
  function onkeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && !busy) {
      event.preventDefault();
      dialog?.close('cancel');
    }
  }

  async function go(next: Stage) {
    stage = next;
    await tick();
    if (next.at === 'name') nameField?.focus();
    else heading?.focus();
  }

  async function submitName(event: SubmitEvent) {
    event.preventDefault();
    const refuse = (problem: string) => {
      stage = { at: 'name', problem };
      nameField?.focus();
    };
    if (!name.trim()) return refuse('Enter a name.');
    if (await nameTaken(author, name, rename?.publicationId ?? null, standalone).catch(() => false)) return refuse('You already have a publication with this name.');
    remember('look');
    void go({ at: 'look' });
  }

  function submitLook(event: SubmitEvent) {
    event.preventDefault();
    void make();
  }

  async function make() {
    stage = { at: 'making', problem: null };
    try {
      const publication = await makePublication(author, name.trim(), look, rename, made);
      made = publication.publicationId;
      remember('look');
      clearPending(author.projectId);
      dialog?.close('done');
      onDone(publication);
    } catch (error) {
      const plain = errorMessage(error);
      stage = { at: 'making', problem: plain === UNEXPECTED ? 'Not saved. Try again.' : plain };
    }
  }

  const statusText = $derived(stage.at === 'making' && !stage.problem ? 'Saving' : '');
</script>

<dialog class="mp-dialog" data-size="full" aria-labelledby="mp-start-title" bind:this={dialog} {onkeydown}>
  <div class="mp-corner-end">
    <button type="button" class="mp-corner-control" disabled={busy} onclick={() => dialog?.close('cancel')}>Cancel</button>
  </div>

  <div class="mp-step">
    {#if stage.at === 'name'}
      <form onsubmit={submitName} novalidate>
        <h2 class="mp-step-title" id="mp-start-title"><label for="mp-publication-name">Name your publication</label></h2>
        <div class="mp-field">
          <div class="mp-inline-form">
            <input
              class="mp-input"
              id="mp-publication-name"
              bind:this={nameField}
              bind:value={name}
              type="text"
              autocapitalize="words"
              spellcheck="false"
              maxlength="160"
              autocomplete="off"
              enterkeyhint="next"
              aria-describedby={stage.problem ? 'mp-name-error' : undefined}
              aria-invalid={stage.problem ? 'true' : undefined}
              oninput={() => stage.at === 'name' && stage.problem && (stage = { at: 'name', problem: null })}
            />
            <button type="submit" class="mp-button mp-button-primary">Continue</button>
          </div>
          {#if stage.problem}<p class="mp-field-error" id="mp-name-error" role="alert">{@html iconMarkup('warning')}<span>{stage.problem}</span></p>{/if}
        </div>
        {#if onAlone}
          <div class="mp-step-actions">
            <button type="button" class="mp-button mp-button-text" onclick={() => (dialog?.close('done'), onAlone())} data-part="no-publication">No publication</button>
          </div>
        {/if}
      </form>
    {:else if stage.at === 'look'}
      <form onsubmit={submitLook} novalidate>
        <h2 class="mp-step-title" id="mp-start-title" tabindex="-1" bind:this={heading}>Choose a look</h2>
        <LookChooser {look} name={name.trim()} title={draft.title} {nodes} markSeed={null} onChange={(next) => (look = next)} />
        <div class="mp-step-actions">
          <button type="submit" class="mp-button mp-button-primary">Continue</button>
          <button type="button" class="mp-button mp-button-text" onclick={() => go({ at: 'name', problem: null })}>Back</button>
        </div>
      </form>
    {:else}
      <h2 class="mp-step-title" id="mp-start-title" tabindex="-1" bind:this={heading}>{name.trim()}</h2>
      {#if stage.problem}
        <p class="mp-notice" data-tone="error" role="alert">{@html iconMarkup('warning')}<span>{stage.problem}</span></p>
        <div class="mp-step-actions">
          <button type="button" class="mp-button mp-button-primary" onclick={make}>Try again</button>
        </div>
      {/if}
    {/if}
    <p class="mp-hint" role="status" aria-live="polite" data-part="start-status">{statusText}</p>
  </div>
</dialog>
