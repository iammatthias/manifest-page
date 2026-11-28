<script lang="ts">
  // What the prompt of a prepared ceremony signs, drawn from the ceremony's own data (DESIGN 29.3
  // item 9): the publication by name, unless `named` already shows that name, and one "Also signs"
  // line for what no signature here covers and for settings changed here that the prompt signs
  // besides. Every surface with a button that signs a head mounts this for the ceremony the button
  // holds; passkey.ts makes no prompt for a head this component has not drawn (shown.ts).
  import { tick } from 'svelte';
  import { coverLines, type Ceremony, type CoverLines, type CoverSurface, type HeadCeremony } from '@manifest/core';
  import { EXPIRY_OPTIONS, expiryValue } from './expiry';
  import { noteDrawn } from './shown';

  interface Props {
    /** The ceremony the button beside this holds. A save or a close signs no head and draws nothing. */
    ceremony: Ceremony | null | undefined;
    /** The element on this surface that shows the publication's name, read when the lines are made and again at the tap. */
    named?: () => Element | null | undefined;
    /** The numbers of the entries this surface lists, each with its own mark when unsigned (a share tap, 29.3 item 5). */
    marked?: ReadonlySet<number> | null;
    /** In a dialog's body each line is a notice of its own; in a row they sit in the row's line. */
    block?: boolean;
  }

  let { ceremony, named, marked = null, block = false }: Props = $props();

  const head = $derived(ceremony && ceremony.kind !== 'save' && ceremony.kind !== 'close' ? (ceremony as HeadCeremony) : null);
  const expiryLabel: CoverSurface['expiryLabel'] = (expiry) => EXPIRY_OPTIONS.find((option) => option.value === expiryValue(expiry))?.label;
  const surface = (): CoverSurface => ({ named: named?.()?.textContent ?? null, marked, expiryLabel });

  let lines = $state.raw<CoverLines | null>(null);
  let nameLine = $state<HTMLElement>();
  let alsoLine = $state<HTMLElement>();

  // The lines are made once the surface's own elements are in the page, so `named` reads what the person sees.
  $effect(() => {
    const signing = head;
    void marked;
    if (!signing) return void (lines = null);
    let forget: (() => void) | null = null;
    let live = true;
    void tick().then(async () => {
      if (!live) return;
      lines = coverLines(signing, surface());
      await tick();
      if (live) forget = noteDrawn({ ceremony: signing, surface, name: nameLine ? { element: nameLine } : null, also: alsoLine ? { element: alsoLine } : null });
    });
    return () => {
      live = false;
      forget?.();
    };
  });
</script>

{#if head && lines}
  {#if block}
    {#if lines.name}<p class="mp-notice" data-part="signs" bind:this={nameLine}>{lines.name}</p>{/if}
    {#if lines.also}<p class="mp-notice" data-part="unsigned" bind:this={alsoLine}>{lines.also}</p>{/if}
  {:else}
    {#if lines.name}<span data-part="signs" bind:this={nameLine}>{lines.name}</span>{/if}
    {#if lines.also}<span data-part="unsigned" bind:this={alsoLine}>{lines.also}</span>{/if}
  {/if}
{/if}
