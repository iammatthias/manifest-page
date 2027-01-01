<script lang="ts">
  // A short link and its Copy: one field's bar.
  let { url, label }: { url: string; label: string } = $props();
  let copied = $state<'' | 'Copied' | 'Select and copy'>('');
  let field = $state<HTMLInputElement>();

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      copied = 'Copied';
    } catch {
      field?.select();
      copied = 'Select and copy';
    }
  }
</script>

<div class="mp-inline-form">
  <input class="mp-input" readonly value={url} aria-label={label} bind:this={field} data-part="short-url" />
  <button type="button" class="mp-button" onclick={copy} data-part="short-copy">{copied || 'Copy'}</button>
</div>
