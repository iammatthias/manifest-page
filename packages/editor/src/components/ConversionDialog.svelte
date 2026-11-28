<script lang="ts">
  import { openDialog } from '@manifest/brand';
  import type { UnsupportedSyntax } from '../markdown/unsupported';
  import type { SourceRange } from '../services';

  interface Props {
    findings: readonly UnsupportedSyntax[];
    onConvert: () => void;
    onStay: () => void;
    onShowRange: (range: SourceRange) => void;
    /** Escapes a finding's syntax so it stays as text; absent when the host has no rewrite. */
    onKeepAsLiteral?: ((range: SourceRange) => void) | undefined;
  }

  let { findings, onConvert, onStay, onShowRange, onKeepAsLiteral }: Props = $props();

  let dialog = $state<HTMLDialogElement>();

  // Shown while the question is open; closing it any other way means staying in Markdown.
  $effect(() => {
    if (!dialog) return;
    const shown = dialog;
    // What follows runs once the dialog has closed and handed focus back.
    void openDialog(shown).then((choice: string) => {
      if (choice === 'convert') onConvert();
      else if (choice === 'show' && showing) onShowRange(showing);
      else if (choice !== 'show' && choice !== 'unmounted') onStay();
    });
    return () => shown.open && shown.close('unmounted');
  });

  // The engine's three lines for a draft Writing cannot read at all (too complex, too slow, or the
  // reader failed) end in the same advice; one short line says it here (rule 9).
  const lineOf = (finding: UnsupportedSyntax) => (finding.kind === 'too-complex' || finding.diagnostic.action === 'edit-source' ? 'Too complex for Writing. Use Markdown.' : finding.message);

  let showing: SourceRange | null = null;
  function show(range: SourceRange) {
    showing = range;
    dialog?.close('show');
  }
</script>

<dialog class="mp-dialog" aria-labelledby="mp-conversion-title" bind:this={dialog}>
  <h2 class="mp-dialog-title" id="mp-conversion-title">Some Markdown shows as text</h2>
  <div class="mp-dialog-body">
    <p>Writing shows these as plain text.</p>
    <ul class="mp-list">
      {#each findings as finding, index (index)}
        <li class="mp-notice">
          <span>Line {finding.range.start.line}: {lineOf(finding)}</span>
          <button type="button" class="mp-button mp-button-text" onclick={() => show(finding.range)}>Show</button>
          {#if onKeepAsLiteral && finding.diagnostic.action === 'keep-as-literal'}
            <button type="button" class="mp-button mp-button-text" onclick={() => onKeepAsLiteral(finding.range)}>Keep as text</button>
          {/if}
        </li>
      {/each}
    </ul>
  </div>
  <form method="dialog" class="mp-dialog-actions">
    <button class="mp-button" value="convert">Use Writing anyway</button>
    <button class="mp-button mp-button-primary" value="stay">Stay in Markdown</button>
  </form>
</dialog>
