<script lang="ts">
  // Choosing a publication's look: presets as small pages, the writer's own draft as a live page,
  // then layout, type, a free accent and the ground. The ground is worked out from the accent
  // (the Tint rule in @manifest/content) until the writer picks a named ground or a colour of their
  // own. Used when starting a publication and in settings.
  //
  // While a colour is dragged, only the preview's CSS colours follow, once a frame, and its pictures
  // wait; the choice is handed on (and pictures drawn again) when the drag rests.
  import { applyPublicationColours, iconMarkup } from '@manifest/brand';
  import { deriveGround, groundFromColour, isGroundName, PALETTE_ORDER, PRESETS, resolveLook, type Accent, type GroundName, type Scheme } from '@manifest/content/reader';
  import type { InertNode } from '@manifest/editor';
  import { holdTreated } from '@manifest/reader/treated';
  import EditionCard from './EditionCard.svelte';
  import { LAYOUT_NAMES, PALETTE_NAMES, SAMPLE_ENTRY, TYPEFACE_NAMES, lookOfChoice } from './look';
  import { sameLook, type LookChoice } from './start';

  interface Props {
    look: LookChoice;
    name: string;
    title: string;
    nodes: readonly InertNode[] | null;
    markSeed: number | null;
    /** The number the publication's next entry takes. The preview shows it: the number is where every layout puts the accent. */
    number?: number;
    onChange: (look: LookChoice) => void;
  }

  let { look, name, title, nodes, markSeed, number = 1, onChange }: Props = $props();
  const today = new Date().toISOString();
  // A writer with no text yet sees the sample entry, so a layout shows what it does to text. Null is a draft still compiling.
  const sampled = $derived(nodes !== null && nodes.length === 0);
  const shownNodes = $derived(sampled ? SAMPLE_ENTRY.nodes : nodes);
  const shownTitle = $derived(sampled && !title.trim() ? SAMPLE_ENTRY.title : title);
  const id = `look-${Math.random().toString(36).slice(2, 8)}`;
  const typefaces = Object.keys(TYPEFACE_NAMES) as LookChoice['typeface'][];
  const layouts = Object.keys(LAYOUT_NAMES) as LookChoice['layout'][];
  const grounds = PALETTE_ORDER.filter((ground) => ground in PALETTE_NAMES);

  /** Where the ground comes from: the accent (light or dark), a named ground, or the writer's own colour. */
  type GroundSource = Scheme | GroundName | 'own';
  /** The writer asked for a colour of their own, even while it still equals the one worked out from the accent. */
  let own = $state(false);
  const tinted = (accent: Accent, scheme: Scheme) => deriveGround(accent, scheme).background;
  function sourceOf(choice: LookChoice): GroundSource {
    if (isGroundName(choice.palette)) return choice.palette;
    if (own) return 'own';
    return choice.palette === tinted(choice.accent, 'light') ? 'light' : choice.palette === tinted(choice.accent, 'dark') ? 'dark' : 'own';
  }

  /** The choice as a colour being dragged shows it, before it is handed on. */
  let dragging = $state.raw<LookChoice | null>(null);
  const shown = $derived(dragging ?? look);
  const source = $derived(sourceOf(shown));
  const groundColour = $derived(resolveLook(shown).ground.background);
  const preset = $derived(PRESETS.find((candidate) => sameLook(candidate, look))?.palette ?? null);

  /** A new accent takes its ground with it while the ground comes from the accent. */
  function withAccent(choice: LookChoice, accent: Accent): LookChoice {
    const from = sourceOf(choice);
    return from === 'light' || from === 'dark' ? { ...choice, accent, palette: tinted(accent, from) } : { ...choice, accent };
  }
  /** A colour of the writer's own, moved in lightness if it must be for text to reach 7:1 on it. */
  const withOwnGround = (choice: LookChoice, colour: Accent): LookChoice => ({ ...choice, palette: groundFromColour(colour).background });

  let problem = $state<'accent' | 'ground' | null>(null);
  /** Every choice leaves here. A choice made after a refused hex clears its error line, and the fields show the look again. */
  function choose(next: LookChoice) {
    problem = null;
    onChange(next);
  }

  function chooseGround(value: string) {
    own = value === 'own';
    if (value === 'light' || value === 'dark') choose({ ...look, palette: tinted(look.accent, value) });
    else if (isGroundName(value)) choose({ ...look, palette: value });
    else choose({ ...look, palette: resolveLook(look).ground.background });
  }

  let preview = $state<HTMLElement>();
  let frame = 0;
  let rest: ReturnType<typeof setTimeout> | undefined;
  function drag(next: LookChoice) {
    dragging = next;
    holdTreated(true);
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      const sheet = preview?.querySelector<HTMLElement>('.mp-pub');
      if (sheet && dragging) applyPublicationColours(sheet, resolveLook(dragging));
    });
    clearTimeout(rest);
    rest = setTimeout(settle, 180);
  }
  function settle() {
    clearTimeout(rest);
    if (dragging) choose(dragging);
    dragging = null;
    holdTreated(false);
  }
  $effect(() => () => {
    clearTimeout(rest);
    if (frame) cancelAnimationFrame(frame);
    holdTreated(false);
  });

  /** `#RRGGBB` from what was typed: six hex digits, with or without the sign, in either case. */
  const typed = (text: string): Accent | null => {
    const value = text.trim().replace(/^#?/, '#').toUpperCase();
    return /^#[0-9A-F]{6}$/.test(value) ? (value as Accent) : null;
  };
  function typeColour(field: 'accent' | 'ground', text: string) {
    const colour = typed(text);
    if (!colour) {
      problem = field;
      return;
    }
    choose(field === 'accent' ? withAccent(look, colour) : withOwnGround(look, colour));
  }
  /**
   * Enter in a hex field takes the colour. It does not press the form's button: the writer has not seen the colour yet.
   * Leaving the field takes it too. That is the field's blur, not its change event: the browser raises change only
   * when the text differs from what the field held when it took focus, so after Enter had taken one colour, typing
   * the first colour back raised nothing and the field showed a colour the look did not have.
   */
  function enterColour(field: 'accent' | 'ground', event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    typeColour(field, (event.currentTarget as HTMLInputElement).value);
  }

  // A field keeps what was typed while it is refused, so it can be corrected. Otherwise it shows the look:
  // the framework writes a field only when its value changes, and a refused "zzz" over an unchanged accent would stay.
  let accentField = $state<HTMLInputElement>();
  let groundField = $state<HTMLInputElement>();
  $effect(() => {
    if (accentField && problem !== 'accent') accentField.value = shown.accent;
    if (groundField && problem !== 'ground') groundField.value = groundColour;
  });
  const picked = (event: Event) => (event.currentTarget as HTMLInputElement).value.toUpperCase() as Accent;
</script>

<div class="mp-stack mp-look">
  <fieldset class="mp-choices mp-look-presets">
    <legend>Preset</legend>
    {#each PRESETS as candidate (candidate.palette)}
      <label class="mp-choice">
        <input type="radio" name={`${id}-preset`} value={candidate.palette} checked={preset === candidate.palette} onchange={() => ((own = false), choose({ palette: candidate.palette, accent: candidate.accent, typeface: candidate.typeface, layout: candidate.layout }))} />
        <EditionCard size="mini" {name} look={lookOfChoice(candidate)} {markSeed} title={shownTitle} nodes={shownNodes} />
        <span class="mp-choice-label">{@html iconMarkup('check')}{candidate.name}</span>
      </label>
    {/each}
  </fieldset>

  <!-- The preview stands between the presets and the fields, so whichever the writer is using, it is on the same screen. -->
  <div class="mp-look-preview" bind:this={preview}>
    <EditionCard {name} look={lookOfChoice(look)} {markSeed} title={shownTitle} nodes={shownNodes} {number} date={today} />
  </div>

  <div class="mp-look-fields">
    <div class="mp-field">
      <label class="mp-label" for={`${id}-layout`}>Layout</label>
      <select class="mp-input" id={`${id}-layout`} data-part="layout" value={look.layout} onchange={(event) => choose({ ...look, layout: event.currentTarget.value as LookChoice['layout'] })}>
        {#each layouts as layout (layout)}<option value={layout}>{LAYOUT_NAMES[layout]}</option>{/each}
      </select>
    </div>

    <div class="mp-field">
      <label class="mp-label" for={`${id}-type`}>Type</label>
      <select class="mp-input" id={`${id}-type`} data-part="type" value={look.typeface} onchange={(event) => choose({ ...look, typeface: event.currentTarget.value as LookChoice['typeface'] })}>
        {#each typefaces as typeface (typeface)}<option value={typeface}>{TYPEFACE_NAMES[typeface]}</option>{/each}
      </select>
    </div>

    <div class="mp-field">
      <label class="mp-label" for={`${id}-accent`}>Accent</label>
      <div class="mp-inline-form mp-colour">
        <input type="color" aria-label="Accent color" data-part="accent-picker" value={shown.accent.toLowerCase()} oninput={(event) => drag(withAccent(look, picked(event)))} onchange={settle} />
        <input
          class="mp-input mp-mono"
          id={`${id}-accent`}
          data-part="accent"
          value={shown.accent}
          maxlength="7"
          autocomplete="off"
          autocapitalize="characters"
          spellcheck="false"
          aria-invalid={problem === 'accent' ? 'true' : undefined}
          aria-describedby={problem === 'accent' ? `${id}-accent-problem` : undefined}
          bind:this={accentField}
          onkeydown={(event) => enterColour('accent', event)}
          onblur={(event) => typeColour('accent', event.currentTarget.value)}
        />
      </div>
      {#if problem === 'accent'}<p class="mp-field-error" id={`${id}-accent-problem`} role="alert">{@html iconMarkup('warning')}<span>This is not a color code. Use 6 hex digits, such as #8C3B2E.</span></p>{/if}
    </div>

    <div class="mp-field">
      <label class="mp-label" for={`${id}-ground`}>Ground</label>
      <select class="mp-input" id={`${id}-ground`} data-part="ground" value={source} onchange={(event) => chooseGround(event.currentTarget.value)}>
        <optgroup label="From the accent">
          <option value="light">Light</option>
          <option value="dark">Dark</option>
        </optgroup>
        {#each grounds as ground (ground)}<option value={ground}>{PALETTE_NAMES[ground]}</option>{/each}
        <option value="own">Own color</option>
      </select>
      {#if source === 'own'}
        <div class="mp-inline-form mp-colour">
          <input type="color" aria-label="Ground color" data-part="ground-picker" value={groundColour.toLowerCase()} oninput={(event) => drag(withOwnGround(look, picked(event)))} onchange={settle} />
          <input
            class="mp-input mp-mono"
            aria-label="Ground hex"
            data-part="ground-colour"
            value={groundColour}
            maxlength="7"
            autocomplete="off"
            autocapitalize="characters"
            spellcheck="false"
            aria-invalid={problem === 'ground' ? 'true' : undefined}
            aria-describedby={problem === 'ground' ? `${id}-ground-problem` : undefined}
            bind:this={groundField}
            onkeydown={(event) => enterColour('ground', event)}
            onblur={(event) => typeColour('ground', event.currentTarget.value)}
          />
        </div>
        {#if problem === 'ground'}<p class="mp-field-error" id={`${id}-ground-problem`} role="alert">{@html iconMarkup('warning')}<span>This is not a color code. Use 6 hex digits, such as #8C3B2E.</span></p>{/if}
      {/if}
    </div>
  </div>
</div>
