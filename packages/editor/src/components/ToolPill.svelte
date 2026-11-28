<script lang="ts">
  import { iconMarkup, menu, toolbar, type IconName } from '@manifest/brand';
  import type { BlockType } from '../markdown/schema';
  import type { MarkTool, ToolbarState, WrapTool } from '../rich/commands';
  import { IMAGE_WORDS } from '../rich/image-view';
  import { mod, type Shortcut } from './keys';

  interface Props {
    mode: 'write' | 'source';
    /** The selection's formatting in Writing mode; null in Markdown mode. */
    tools: ToolbarState | null;
    canUndo: boolean;
    canRedo: boolean;
    /** The host can add images. */
    images: boolean;
    /** A picture is being made smaller and Writing cannot show where (Markdown mode). */
    imageBusy: boolean;
    /** One short line above the pill, such as why a picture could not be added. */
    note: string;
    onBlock: (type: BlockType) => void;
    onWrap: (tool: WrapTool) => void;
    onMark: (tool: MarkTool) => void;
    onLink: (anchor: HTMLElement) => void;
    onRule: () => void;
    onImage: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onImport: () => void;
    onExport: () => void;
  }

  let { mode, tools, canUndo, canRedo, images, imageBusy, note, onBlock, onWrap, onMark, onLink, onRule, onImage, onUndo, onRedo, onImport, onExport }: Props = $props();

  type Style = { label: string; block?: BlockType; wrap?: WrapTool };
  const STYLES: Style[] = [
    { label: 'Paragraph', block: { kind: 'paragraph' } },
    { label: 'Heading 1', block: { kind: 'heading', level: 1 } },
    { label: 'Heading 2', block: { kind: 'heading', level: 2 } },
    { label: 'Heading 3', block: { kind: 'heading', level: 3 } },
    { label: 'Quote', wrap: 'quote' },
    { label: 'Code block', block: { kind: 'code_block' } },
  ];

  const same = (a: BlockType | null | undefined, b: BlockType | undefined) =>
    !!a && !!b && a.kind === b.kind && (a.kind !== 'heading' || (b.kind === 'heading' && a.level === b.level));
  const chosen = (style: Style) => (style.wrap ? !!tools?.[style.wrap].active : same(tools?.blockType, style.block) && !tools?.quote.active);
  const current = $derived(STYLES.find(chosen));

  const off = { active: false, enabled: false };
  const toolState = (tool: MarkTool | WrapTool) => (mode === 'write' ? (tools?.[tool] ?? off) : { active: false, enabled: true });
  const linkState = $derived(mode === 'write' ? (tools?.link ?? off) : { active: false, enabled: true });

  let pill = $state<HTMLElement>();
  let styleButton = $state<HTMLButtonElement>();
  let styleMenu = $state<HTMLElement>();
  let moreButton = $state<HTMLButtonElement>();
  let moreMenu = $state<HTMLElement>();
  let linkButton = $state<HTMLButtonElement>();

  $effect(() => (pill ? toolbar(pill) : undefined));
  $effect(() => (styleMenu && styleButton ? menu(styleMenu, styleButton, { side: 'above', align: 'start' }) : undefined));
  $effect(() => (moreMenu && moreButton ? menu(moreMenu, moreButton, { side: 'above', align: 'end' }) : undefined));

  const tip = (label: string, shortcut?: Shortcut) => (shortcut ? `${label}  ${shortcut.label}` : label);
  const icon = (name: IconName) => iconMarkup(name);
</script>

{#snippet tool(name: IconName, label: string, pressed: boolean | null, enabled: boolean, run: () => void, shortcut?: Shortcut)}
  <button
    type="button"
    class="mp-tool"
    aria-label={label}
    aria-pressed={pressed === null ? undefined : pressed}
    aria-disabled={enabled ? undefined : 'true'}
    aria-keyshortcuts={shortcut?.aria}
    data-tip={tip(label, shortcut)}
    onmousedown={(event) => event.preventDefault()}
    onclick={() => enabled && run()}>{@html icon(name)}</button
  >
{/snippet}

{#snippet item(name: IconName | null, label: string, enabled: boolean, run: () => void, shortcut?: Shortcut)}
  <button type="button" class="mp-menu-item" role="menuitem" aria-disabled={enabled ? undefined : 'true'} onclick={() => enabled && run()}
    >{#if name}{@html icon(name)}{/if}{label}{#if shortcut}<span class="mp-menu-hint">{shortcut.label}</span>{/if}</button
  >
{/snippet}

<div class="mp-pill-dock">
  {#if note}<p class="mp-notice mp-pill-note" data-tone="error" data-keep data-part="image-note">{@html icon('warning')}<span>{note}</span></p>
  {:else if imageBusy}<p class="mp-notice mp-pill-note" data-keep data-part="image-busy"><span>{IMAGE_WORDS.busy}</span></p>{/if}
  <div class="mp-pill" role="toolbar" aria-label={mode === 'write' ? 'Formatting' : 'Markdown tools'} bind:this={pill}>
    {#if mode === 'write'}
      <button
        type="button"
        class="mp-tool"
        bind:this={styleButton}
        aria-label={`Text style: ${current?.label ?? 'Mixed'}`}
        aria-disabled={tools ? undefined : 'true'}
        data-tip="Text style"
        onmousedown={(event) => event.preventDefault()}>{@html icon('text-style')}</button
      >
      <span class="mp-pill-divider" aria-hidden="true"></span>
    {/if}
    {@render tool('bold', 'Bold', mode === 'write' ? toolState('bold').active : null, toolState('bold').enabled, () => onMark('bold'), mod('B'))}
    {@render tool('italic', 'Italic', mode === 'write' ? toolState('italic').active : null, toolState('italic').enabled, () => onMark('italic'), mod('I'))}
    <button
      type="button"
      class="mp-tool"
      bind:this={linkButton}
      aria-label="Link"
      aria-pressed={mode === 'write' ? linkState.active : undefined}
      aria-disabled={linkState.enabled ? undefined : 'true'}
      aria-keyshortcuts={mod('K').aria}
      data-tip={tip('Link', mod('K'))}
      onmousedown={(event) => event.preventDefault()}
      onclick={() => linkState.enabled && linkButton && onLink(linkButton)}>{@html icon('link')}</button
    >
    {#if mode === 'write'}
      {@render tool('bullet-list', 'Bulleted list', toolState('bulletList').active, toolState('bulletList').enabled, () => onWrap('bulletList'))}
      {@render tool('numbered-list', 'Numbered list', toolState('orderedList').active, toolState('orderedList').enabled, () => onWrap('orderedList'))}
    {:else}
      {@render tool('code', 'Inline code', null, true, () => onMark('code'), mod('E'))}
    {/if}
    {#if images}
      <button
        type="button"
        class="mp-tool"
        aria-label={IMAGE_WORDS.tool}
        aria-busy={imageBusy ? 'true' : undefined}
        data-tip={IMAGE_WORDS.tool}
        data-part="image-tool"
        onmousedown={(event) => event.preventDefault()}
        onclick={() => onImage()}>{@html icon('image')}</button
      >
    {/if}
    <span class="mp-pill-divider" aria-hidden="true"></span>
    <button type="button" class="mp-tool" bind:this={moreButton} aria-label="More" data-tip="More" onmousedown={(event) => event.preventDefault()}
      >{@html icon('more')}</button
    >
  </div>
</div>

<div class="mp-menu" id="mp-style-menu" popover role="menu" aria-label="Text style" bind:this={styleMenu}>
  {#each STYLES as style (style.label)}
    <button
      type="button"
      class="mp-menu-item"
      role="menuitemradio"
      aria-checked={chosen(style)}
      onclick={() => (style.wrap ? onWrap(style.wrap) : style.block && onBlock(style.block))}>{@html icon('check')}{style.label}</button
    >
  {/each}
</div>

<div class="mp-menu" id="mp-more-menu" popover role="menu" aria-label="More" bind:this={moreMenu}>
  {#if mode === 'write'}
    {@render item('code', 'Inline code', toolState('code').enabled, () => onMark('code'), mod('E'))}
    {@render item('rule', 'Rule', !!tools && tools.blockType?.kind !== 'code_block', onRule)}
  {/if}
  {#if mode === 'write'}<hr class="mp-menu-separator" />{/if}
  {@render item('undo', 'Undo', canUndo, onUndo, mod('Z'))}
  {@render item('redo', 'Redo', canRedo, onRedo, mod('Z', true))}
  <hr class="mp-menu-separator" />
  {@render item(null, 'Import Markdown file', true, onImport)}
  {@render item(null, 'Export Markdown', true, onExport)}
</div>
