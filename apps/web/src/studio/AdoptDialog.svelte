<script lang="ts">
  // Open one of your links (version 2): paste the link, or choose its file, and this browser takes
  // up that publication from it (publication.adopt). Used for a publication that needs its newest
  // link, and by a browser that signed in with nothing on the passkey.
  import { applyFieldKind, clearFieldError, iconMarkup, openDialog, setFieldError } from '@manifest/brand';
  import type { DataOf2 } from '@manifest/core';
  import { encodeBase64Url } from '@manifest/protocol';
  import { NEEDS_NEWEST_LINK, adoptRefusal, type Author } from './author';

  type Adoption = DataOf2['publication.adopt'];

  interface Props {
    author: Author;
    /** The publication was taken up (adopted, extended or the same): `adoption` says what came with it. */
    onAdopted: (adoption: Adoption) => void;
  }

  let { author, onAdopted }: Props = $props();

  let dialog = $state<HTMLDialogElement>();
  let file = $state<HTMLInputElement>();
  let link = $state('');
  let phase = $state<'asking' | 'opening'>('asking');
  let field = $state<HTMLInputElement>();
  const fieldId = $props.id();

  export function open(opener: HTMLElement | null) {
    link = '';
    phase = 'asking';
    if (field) clearFieldError(field);
    if (dialog) void openDialog(dialog, { opener });
  }

  /** Every refusal sits under the Link field, tied to it, with focus back on it. Nothing was changed. */
  function refuse(message: string) {
    phase = 'asking';
    if (field) setFieldError(field, message).dataset.part = 'adopt-problem';
  }

  async function adopt(input: { kind: 'url'; url: string } | { kind: 'file'; bytes: string }) {
    phase = 'opening';
    try {
      const adoption = await author.call2('publication.adopt', { projectId: author.projectId, input });
      const outcome = adoption.publications[0]?.outcome;
      if (outcome === 'older') return refuse('This link is older than the publication in this browser.');
      if (outcome === 'unverified') return refuse(NEEDS_NEWEST_LINK);
      dialog?.close('adopted');
      onAdopted(adoption);
    } catch (error) {
      refuse(adoptRefusal(error));
    }
  }

  /** A manifest.page link is an address on the reader's /read page with the entry after the #. */
  function isManifestLink(text: string): boolean {
    try {
      const url = new URL(text);
      return (url.protocol === 'https:' || url.protocol === 'http:') && url.pathname === '/read' && url.hash.length > 1;
    } catch {
      return false;
    }
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const url = link.trim();
    if (!url) return;
    if (!isManifestLink(url)) {
      refuse('This is not a manifest.page link.');
      return;
    }
    void adopt({ kind: 'url', url });
  }

  async function chosen() {
    const picked = file?.files?.[0];
    if (!picked) return;
    // Cleared, so choosing the same file again after a refusal still opens it.
    const bytes = new Uint8Array(await picked.arrayBuffer());
    if (file) file.value = '';
    void adopt({ kind: 'file', bytes: encodeBase64Url(bytes) });
  }
</script>

<input class="mp-file-input" type="file" tabindex="-1" aria-hidden="true" bind:this={file} onchange={chosen} data-part="adopt-file" />

<dialog class="mp-dialog" aria-labelledby="mp-adopt-title" bind:this={dialog}>
  <button type="button" class="mp-icon-button mp-dialog-close" aria-label="Close" data-tip="Close" disabled={phase === 'opening'} onclick={() => dialog?.close()}
    >{@html iconMarkup('close')}</button
  >
  <form onsubmit={submit} novalidate>
    <h2 class="mp-dialog-title" id="mp-adopt-title">Open a link</h2>
    <div class="mp-dialog-body">
      <div class="mp-field">
        <label class="mp-label" for="{fieldId}-link">Link</label>
        <input class="mp-input mp-mono" id="{fieldId}-link" bind:this={field} bind:value={link} oninput={(event) => clearFieldError(event.currentTarget)} {@attach (element) => applyFieldKind(element, 'address')} data-part="adopt-link" />
      </div>
      <p><button type="button" class="mp-button mp-button-text" disabled={phase === 'opening'} onclick={() => file?.click()}>Choose a file</button></p>
    </div>
    <div class="mp-dialog-actions">
      <button type="button" class="mp-button" disabled={phase === 'opening'} onclick={() => dialog?.close()}>Cancel</button>
      <button type="submit" class="mp-button mp-button-primary" disabled={phase === 'opening' || !link.trim()} data-part="adopt">{phase === 'opening' ? 'Opening' : 'Open'}</button>
    </div>
  </form>
</dialog>
