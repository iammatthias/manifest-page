<script lang="ts">
  // First run (flow.md, screen 0a): after the gate, and before any writing, the first publication
  // gets its name. One field and "Continue"; the look is the default and changes in the publication's
  // settings. It makes no passkey prompt. A reload or a return before the name is given shows it again.
  import { iconMarkup } from '@manifest/brand';
  import type { CurrentLocalPublication } from '@manifest/core';
  import { untrack } from 'svelte';
  import { errorMessage, type Author } from './author';
  import { markedStandalone } from './standalone';
  import StudioFooter from './StudioFooter.svelte';
  import StudioHeader from './StudioHeader.svelte';
  import { DEFAULT_LOOK, makePublication, nameTaken } from './start';

  interface Props {
    author: Author;
    /** A first-build publication with a placeholder name, to name instead of making a new one. */
    rename: CurrentLocalPublication | null;
    onNamed: (publication: CurrentLocalPublication) => void;
  }

  let { author, rename, onNamed }: Props = $props();

  let name = $state('');
  let problem = $state('');
  let busy = $state(false);
  let field = $state<HTMLInputElement>();
  /** The publication once it exists, so a retry after a later failure reuses it. */
  let made: string | null = null;

  $effect(() => {
    field?.focus();
  });

  async function submit(event: SubmitEvent) {
    event.preventDefault();
    const title = name.trim();
    if (!title) {
      problem = 'Enter a name.';
      field?.focus();
      return;
    }
    busy = true;
    problem = '';
    try {
      if (!made && (await nameTaken(author, title, rename?.publicationId ?? null, markedStandalone(author.projectId)))) {
        problem = 'You already have a publication with this name.';
        field?.focus();
        return;
      }
      const publication = await makePublication(author, title, DEFAULT_LOOK, untrack(() => rename), made);
      made = publication.publicationId;
      onNamed(publication);
    } catch (error) {
      problem = errorMessage(error);
    } finally {
      busy = false;
    }
  }

</script>

<StudioHeader />

<main class="mp-page mp-gate" data-part="name-publication">
  <form class="mp-gate-name" onsubmit={submit} novalidate>
    <h1 class="mp-step-title"><label for="mp-publication-title">Name your publication</label></h1>
    <div class="mp-field">
      <div class="mp-inline-form">
        <input
          class="mp-input"
          id="mp-publication-title"
          bind:this={field}
          bind:value={name}
          type="text"
          autocapitalize="words"
          spellcheck="false"
          placeholder="Field Notes"
          maxlength="160"
          autocomplete="off"
          enterkeyhint="go"
          aria-describedby={problem ? 'mp-publication-title-error' : undefined}
          aria-invalid={problem ? 'true' : undefined}
          oninput={() => (problem = '')}
        />
        <button type="submit" class="mp-button mp-button-primary" disabled={busy}>Continue</button>
      </div>
      {#if problem}<p class="mp-field-error" id="mp-publication-title-error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>{/if}
    </div>
  </form>
</main>
<StudioFooter />
