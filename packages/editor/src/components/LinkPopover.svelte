<script lang="ts">
  import { iconMarkup, keepNear, type MenuPlacement, placeNear } from '@manifest/brand';
  import { normalizeAddress } from '../markdown/schema';

  interface Props {
    onApply: (href: string) => void;
    onRemove: () => void;
    /** The popover closed, by a choice, Escape or a click outside. */
    onClose: () => void;
  }

  let { onApply, onRemove, onClose }: Props = $props();

  let popover = $state<HTMLElement>();
  let input = $state<HTMLInputElement>();
  let address = $state('');
  let current = $state<string | null>(null);
  let problem = $state('');
  let near: HTMLElement | null = null;
  const PLACE: MenuPlacement = { side: 'above', align: 'center' };
  // Its field raises the keyboard, which moves the pill: the popover follows its button.
  $effect(() => (popover ? keepNear(popover, () => near, PLACE) : undefined));

  /**
   * Opens above `anchor` with the link at the selection, or empty. The field starts empty rather than
   * with "https://", so a pasted address is never doubled; a bare domain gets https:// on Add.
   */
  export function open(anchor: HTMLElement, existing: string | null): void {
    if (!popover) return;
    current = existing;
    address = existing ?? '';
    problem = '';
    popover.showPopover();
    near = anchor;
    placeNear(popover, anchor, PLACE);
    input?.focus();
    input?.select();
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    const href = normalizeAddress(address);
    if (!href) {
      problem = 'Enter a web address, such as example.com, or an email address.';
      input?.focus();
      return;
    }
    popover?.hidePopover();
    onApply(href);
  }
</script>

<div
  class="mp-popover"
  id="mp-link-popover"
  popover
  role="dialog"
  aria-label="Link"
  bind:this={popover}
  ontoggle={(event) => {
    if ((event as ToggleEvent).newState === 'closed') onClose();
  }}
>
  <form onsubmit={submit} novalidate class="mp-field">
    <label class="mp-visually-hidden" for="mp-link-input">Link</label>
    <div class="mp-inline-form">
      <input
        bind:this={input}
        bind:value={address}
        class="mp-input"
        id="mp-link-input"
        type="url"
        inputmode="url"
        autocomplete="off"
        autocapitalize="off"
        spellcheck="false"
        enterkeyhint="go"
        placeholder="example.com"
        aria-invalid={problem ? 'true' : undefined}
        aria-describedby={problem ? 'mp-link-error' : undefined}
      />
      <button type="submit" class="mp-button mp-button-primary">{current ? 'Update' : 'Add'}</button>
    </div>
    {#if problem}
      <p class="mp-field-error" id="mp-link-error" role="alert">{@html iconMarkup('warning')}<span>{problem}</span></p>
    {/if}
    {#if current}
      <p class="mp-hint">
        <button
          type="button"
          class="mp-button mp-button-text"
          onclick={() => {
            popover?.hidePopover();
            onRemove();
          }}>Remove link</button
        >
      </p>
    {/if}
  </form>
</div>
