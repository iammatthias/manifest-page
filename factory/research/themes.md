# Theme variation

The owner, reviewing the site on 2026-11-23, said "we also need more theme variation" and "accent color seems to have disapeared?". This note records what a publication can vary today, proposes more variation as axes, and estimates the build. Nothing in the product changed.

The prototype is `factory/experiments/themes/page.html`: one self-contained page, no outside request. It shows the same sample entry in ten presets and has a mixer for the axes. `bun factory/experiments/themes/build.ts` rebuilds it from `catalog.json`. `bun factory/experiments/themes/contrast.ts` prints the contrast tables below with the product's own `contrastRatio` and fails on any pairing under its minimum. `shots.ts` takes the screenshots and checks overflow, console errors, requests, the font and the canvases.

Second round, the same day. The owner tried the page and said "i like all of them, but think we need more layouts", then "the accent should just be a color picker, let users define their own" and "we can use some maths to set a complimentary color contrast safe background (that they can overrdie)". The page now has ten layouts, a sample-length control and a free accent picker with a ground worked out from it. Two sections below record that work: [Accent picker and derived ground](#accent-picker-and-derived-ground) and [Layouts](#layouts). They replace proposal 2 (the six named accents) and proposal 4 (one extra layout). `colour.ts` holds the colour rules, `sample.ts` the sample entry and `bytes.ts` the link-cost measurements.

Third round, the same day. The owner said "some of these layouts are just sloppy. please go over all of them with a fine tooth comb". Every layout now sits on a declared grid and one spacing scale, slim is cut, and margin is redesigned. [Layout quality](#layout-quality) has the rubric, the grids, the measurements and the current recommended set; the tables under [Layouts](#layouts) are the second round's and are kept as the record of what was tried.

## Recommendation

1. Add seven grounds to the three of today: four light (wheat, sage, mist, clay) and three dark (dusk, deep, ember). Each names a counterpart in the other scheme.
2. Make the accent a free colour picker, with the six swatches of the first round kept as shortcuts. Work a ground out from the accent by the Tint rule, and let the person replace it with a named ground or their own colour. Where the picked colour is too faint on the ground in front of it, the reader shows the same hue at 4.5:1. Sign the accent and the ground colour. This replaces the paired shades of the first round, answers "the accent disappeared", and fixes the night accent printing black.
3. Add three type pairings from fonts the site already serves: Fraunces over system sans (the brand guide's own pairing), Fraunces over Georgia, and sans headings over Georgia.
4. Add six layouts to column and folio: broadsheet, margin, cover, chapbook, card and letter. Hold plate. Slim is cut. In every layout the entry's number takes the accent, so a text-only entry shows it. Column and folio themselves need their measure fixed (30 and 32 em in place of 68ch and 76ch).
5. Offer ten presets in Studio. A preset writes the axes and costs nothing in the link.
6. Leave title size out of the first build. It is the only axis that needs a new signed member.

The whole of 1 to 5 adds no new member to the signed record. The costliest look (a signed ground colour, the broadsheet layout and the display type) measured 16 bytes more than a look of today, which is 22 link characters on a fixture link of 604.

## What exists today

### The axes

A publication's look is `branding` version 1 (CONTENT.md MP-CNT-006, `packages/content/src/branding.ts`). It has six members.

| member | values | what it sets |
| --- | --- | --- |
| `palette` | paper, night, newsprint | background, text, small text and border colours |
| `typeface` | serif (Georgia), sans (system), mono (system) | one family for title and body, and the title weight (400, 600, 500) |
| `layout` | column (68ch, left, leading 1.65), folio (76ch, centred masthead with a rule, leading 1.6) | measure, alignment, leading |
| `accent` | any `#RRGGBB` | links, the quote bar, the divider, the sun in the mark, highlight, treated images |
| `publisherMark` | true, false | whether the masthead shows the mark |
| `version` | 1 | |

That is 3 × 3 × 2 = 18 looks, times a free accent. Studio does not offer the accent. It writes one fixed accent per palette (`ACCENTS` in `apps/web/src/studio/start.ts`): paper `#8C3B2E`, night `#E0A458`, newsprint `#1F5FA8`. A publication made without Studio's chooser (the CLI, `branding: null`) gets a palette, typeface, layout and accent picked from a hash of its id (`defaultBranding`), so its accent can be any colour, weak ones included.

There is no heading scale, no separate heading face and no measure choice apart from the two layouts. The reader's own preferences (text size 80 to 200 percent, light or dark, more contrast) are local and unsigned.

### Where it is signed and what it costs

`branding` is a member of the PublicationRecord, which the head signs. A link carries the record in its pack frame as shape 9, `[accent, layout, palette, publisherMark, typeface, version]`, then DEFLATE with the frozen dictionary, which contains `paper night newsprint serif sans mono column folio` (`packages/protocol/src/v2/frame.ts`, `dictionary.ts`).

Measured by packing one PublicationRecord alone with `packJson` and comparing sizes. Differences of up to 3 bytes are noise from where DEFLATE's bit boundaries fall (an accent of `#000000` moved the total by 3).

| what | bytes in the frame | bytes packed | link characters |
| --- | --- | --- | --- |
| the whole `branding` of today | 31 | about 22 | about 29 |
| any of today's palette, typeface or layout values | | 0 difference | 0 |
| any `#RRGGBB` accent | 8 | 0 difference between colours | 0 |

For scale, the fixture link of one short edition is 604 characters. The same record also sits in the identity passkey's value (limit 524,288 bytes), so a byte added here is added there too.

An edition names the PublicationRecord it was published under (`publicationHash`). The reader shows an edition in that record's look when the record arrived with the link, and in the publication's current look otherwise (`editionView` in `packages/reader/src/state.ts`). Changing the theme does not re-theme an older edition whose own record travels with it.

### Who consumes it

| surface | reads | code |
| --- | --- | --- |
| Reader page | all of it. The reader's light or dark choice replaces the palette: dark always shows night, light shows paper in place of night | `packages/reader/src/preferences.ts`, `packages/brand/src/publication.ts`, `publication.css` |
| Studio Preview, published card, home strips, look chooser | all of it | `apps/web/src/studio/look.ts`, `LookChooser.svelte`, `SettingsDialog.svelte`, `Home.svelte`, `PublishDialog.svelte` |
| Studio writing page | nothing. It is unthemed by the owner's rule | `apps/web/src/studio/images.ts` |
| Image treatments on screen | ground, text colour and accent, read from the canvas's computed style. The accent is used at 3:1 or more against the ground, else the text colour | `packages/reader/src/treated.ts`, `packages/content/src/treatments.ts` |
| Print page | the accent only, for treated images, at 3:1 or more against white, else black. Paper is white, text is black, body is Noto Serif and headings are Noto Sans for every publication | `apps/web/src/print/treated.ts`, `packages/print/src/styles.ts` |
| Plotter | nothing. Pens are chosen on the print page | `apps/web/src/print/options.ts` |

### The accent: what the code shows

Another worker is tracing "accent color seems to have disapeared". This is what I read in the code. I did not load the live site and I fixed nothing.

- The accent rules in `publication.css` are all still there. `git log -G"pub-accent|pub-mark"` shows two changes since the kit was built. One moved the divider from a background to a border in the same colour. One added the treated image's colour.
- The accent only appears on a link, a quote bar, a divider, highlighted text, the sun in the mark and a treated image. The masthead name, the date line, the title and the signature line never take it. An entry with none of those six things shows the accent only as the sun in a 24 px mark, about 5 px across.
- When the reader chooses dark, the page moves to night but keeps the signed accent. Paper's `#8C3B2E` is 2.4:1 on night and newsprint's `#1F5FA8` is 2.8:1. Both are under 4.5:1, so links take the text colour, and under 3:1, so treated images are drawn in the text colour. The same happens the other way: night's `#E0A458` is 1.9:1 on paper. In that view the accent is gone from everything but the quote bar, the divider and the sun.
- On paper, night's `#E0A458` is 2.2:1 against white, so its images print black. This is the earlier print finding.
- The print page uses the accent for images only. Links, quote bars and the mark print black.
- Studio's writing page is unthemed, so a treated image there is drawn in the brand's ink.
- A changed palette in Studio's settings replaces the accent with that palette's fixed one. A publication never has an accent its writer chose.
- A hash-derived accent (no chooser) is a random colour. Many of those are under 3:1 on their ground (a guess from the arithmetic, not counted), and then it behaves as in the dark case above.

## Proposal

Five axes. The first four reuse members the record already has, so they add catalog values and no member.

### 1. Ground

A ground is a background, a text colour, a small-text colour and a border, with a scheme and a counterpart in the other scheme. The counterpart is what the reader shows when a person asks for light or dark. Today that mapping is fixed in code as night and paper.

| ground | scheme | background | text | small text | border | counterpart | bytes |
| --- | --- | --- | --- | --- | --- | --- | --- |
| paper | light | `#F4F0E6` | `#1C1B18` | `#56534C` | `#9D9789` | night | 0 (today) |
| newsprint | light | `#FCFCF7` | `#202020` | `#585858` | `#999990` | night | 0 (today) |
| wheat | light | `#EFE3C8` | `#2A2212` | `#5A4E36` | `#9C8E6C` | dusk | +3 |
| sage | light | `#E4EADF` | `#1B241D` | `#4B564C` | `#869385` | night | +1 |
| mist | light | `#E4EBF2` | `#18212B` | `#495665` | `#8493A3` | deep | +2 |
| clay | light | `#F2E2D8` | `#2B1C16` | `#604D46` | `#A38D84` | ember | +2 |
| night | dark | `#121615` | `#ECEFE9` | `#B4BDB6` | `#647268` | paper | 0 (today) |
| dusk | dark | `#1A1815` | `#F5F3F0` | `#B8B1A7` | `#7A7266` | wheat | +2 |
| deep | dark | `#121926` | `#E8EDF5` | `#ADB8C9` | `#62708A` | mist | +2 |
| ember | dark | `#221512` | `#F4EAE3` | `#C6B3A9` | `#806A60` | clay | +1 |

The new grounds come from the brand guide's colours: wheat from its gold, sage from pastoral, mist from sky, clay from the warm ink, and dusk is the guide's own Dark Base with its Ground Base as text. The bytes are measured. They are not zero because the new names are not in the frozen dictionary.

Contrast against each ground (WCAG 2 ratio, AA needs 4.5 for text):

| ground | text | small text | border |
| --- | --- | --- | --- |
| paper | 15.1 | 6.7 | 2.6 |
| newsprint | 15.8 | 6.9 | 2.8 |
| wheat | 12.3 | 6.4 | 2.5 |
| sage | 13.0 | 6.3 | 2.6 |
| mist | 13.5 | 6.2 | 2.6 |
| clay | 13.0 | 6.3 | 2.5 |
| night | 15.7 | 9.5 | 3.6 |
| dusk | 16.0 | 8.3 | 3.7 |
| deep | 15.0 | 8.8 | 3.5 |
| ember | 15.0 | 8.8 | 3.5 |

All text passes AAA (7:1) and all small text passes AA. The border of today's paper and newsprint is under 3:1, and the new light borders match them. That is acceptable only while the border stays decorative (rules and code edges). It would not do as the only edge of a control.

### 2. Accent

Superseded by [Accent picker and derived ground](#accent-picker-and-derived-ground). The six accents below stay as suggested swatches, and the measured table stays as the reason a signed shade vanishes in the other scheme.

Six accents. Each is a pair: a shade for light grounds, which is also the shade for white paper, and a shade for dark grounds.

| accent | light shade | dark shade | from |
| --- | --- | --- | --- |
| rust | `#8C3B2E` | `#EDA089` | today's paper accent |
| gold | `#75560A` | `#D4A012` | the brand gold, and a text-safe dark gold. Today's night accent `#E0A458` is listed as an alias of the dark shade |
| green | `#2F5D3F` | `#8CC29D` | the brand's pastoral |
| blue | `#1F5FA8` | `#8FBAEA` | today's newsprint accent, which is the brand's sky darkened |
| plum | `#753A66` | `#DCA6CF` | new |
| ink | the text colour | the text colour | no accent |

The brand's Sky `#4A7EB8` and Gold `#D4A012` cannot be link colours on a light ground (about 4:1 and 2:1), so the light shades are darker than the guide's swatches.

Contrast of each shade on each ground. A parenthesised number is the wrong shade for that ground, which is what a reader gets today when the scheme is switched.

| accent | shade | paper | newsprint | wheat | sage | mist | clay | night | dusk | deep | ember | white paper |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| rust | light `#8C3B2E` | 6.6 | 7.3 | 5.9 | 6.2 | 6.3 | 6.0 | (2.4) | (2.3) | (2.3) | (2.3) | 7.6 |
| rust | dark `#EDA089` | (1.8) | (2.0) | (1.7) | (1.7) | (1.7) | (1.7) | 8.7 | 8.4 | 8.4 | 8.4 | (2.1) |
| gold | light `#75560A` | 6.0 | 6.6 | 5.3 | 5.5 | 5.6 | 5.4 | (2.7) | (2.6) | (2.6) | (2.6) | 6.8 |
| gold | dark `#D4A012` | (2.1) | (2.3) | (1.9) | (1.9) | (2.0) | (1.9) | 7.7 | 7.5 | 7.4 | 7.5 | (2.4) |
| gold (alias) | dark `#E0A458` | (1.9) | (2.1) | (1.7) | (1.8) | (1.8) | (1.7) | 8.4 | 8.1 | 8.1 | 8.1 | (2.2) |
| green | light `#2F5D3F` | 6.7 | 7.4 | 6.0 | 6.2 | 6.3 | 6.0 | (2.4) | (2.3) | (2.3) | (2.3) | 7.6 |
| green | dark `#8CC29D` | (1.8) | (2.0) | (1.6) | (1.7) | (1.7) | (1.6) | 9.0 | 8.7 | 8.7 | 8.7 | (2.0) |
| blue | light `#1F5FA8` | 5.7 | 6.3 | 5.1 | 5.3 | 5.4 | 5.1 | (2.8) | (2.8) | (2.7) | (2.8) | 6.4 |
| blue | dark `#8FBAEA` | (1.8) | (2.0) | (1.6) | (1.7) | (1.7) | (1.6) | 9.0 | 8.8 | 8.7 | 8.8 | (2.0) |
| plum | light `#753A66` | 7.2 | 8.0 | 6.5 | 6.7 | 6.8 | 6.5 | (2.2) | (2.2) | (2.1) | (2.2) | 8.2 |
| plum | dark `#DCA6CF` | (1.8) | (2.0) | (1.6) | (1.6) | (1.7) | (1.6) | 9.0 | 8.8 | 8.7 | 8.8 | (2.0) |

Every right shade is at least 5.1:1, so it can colour links (4.5) and images (3) on every ground of its scheme and on white paper. Every wrong shade is under 3:1 everywhere. That is the measured reason an accent vanishes when the scheme changes.

**How it is signed.** The record keeps `accent` as `#RRGGBB`: Studio writes the shade for the publication's own ground. Cost: 0 bytes more than today. When the reader shows the counterpart ground, or print draws on white, it looks the signed colour up in the pair table and uses the other shade. The three colours Studio signs today are in the table: `#8C3B2E` and `#1F5FA8` are the rust and blue light shades, and night's `#E0A458` is an alias of gold's dark shade, so a night publication that exists now prints in gold's light shade. A colour that is not in the table (the CLI's hash-derived accent) keeps today's rule.

**Owner decision.** With pairing, the colour shown in the other scheme and on paper is not the signed hex. It is the same named accent at another lightness. The reader already replaces the whole palette in that case, so this follows what exists, but it is a product choice. The alternative is to sign the accent's name (`"rust"`), which makes the pairing explicit and costs a change to the member's type. It measured 3 bytes smaller, which is inside the noise.

### 3. Type

A pairing is a heading face and a body face. No font is fetched from another host. The site already serves Fraunces from its own origin under `font-src 'self'`, and the reader page already declares it.

| type | headings and title | body | title weight | bytes | status |
| --- | --- | --- | --- | --- | --- |
| serif | Georgia | Georgia | 400 | 0 | today |
| sans | system sans | system sans | 600 | 0 | today |
| mono | system mono | system mono | 500 | 0 | today |
| display | Fraunces | system sans | 400 | +4 | new. The brand guide's pairing |
| book | Fraunces | Georgia | 400 | +2 | new |
| gazette | system sans | Georgia | 700 | +5 | new |

The cost of type is download and print, not link bytes. The Fraunces file the site serves is 67 KB for Latin, 59 KB for Latin Extended and 20 KB for Vietnamese, and a browser fetches one only when a page uses the face. Text outside those ranges falls back to Georgia in a heading. Print ignores `typeface` today and sets every publication in Noto Serif with Noto Sans headings (431 to 513 KB per file). Printing a Fraunces title would need a Fraunces file that fontkit can measure and a branch in `packages/print/src/styles.ts`. That is not in this proposal.

### 4. Layout

Superseded by [Layouts](#layouts), which proposes seven more and measures all ten.

| layout | measure | masthead | leading | bytes | status |
| --- | --- | --- | --- | --- | --- |
| column | 68ch | left | 1.65 | 0 | today |
| folio | 76ch | centred, rule under it | 1.6 | 0 | today |
| slim | 54ch | left | 1.7 | +2 | new |

Measure only shows on a wide screen. On a phone the three differ by the masthead and the leading.

### 5. Title size (shown in the prototype, not recommended for the first build)

| title | size | status |
| --- | --- | --- |
| small | 1.4 to 1.7 em | new |
| standard | 1.75 to 2.4 em | today |
| large | 2.1 to 3.4 em | new |

The title is the entry's content, not chrome, so a large Fraunces title agrees with the owner's north-star screenshot (a large display-serif title over a plain page). But this is the one axis with no existing member. Estimate, not measured: a new member registered in the frame's `MEMBERS` with a new shape costs about 3 to 7 bytes packed. Sent without registering it, the record falls back to a plain map and costs 20 bytes (measured), and today's schema rejects it. It also needs a new `branding` shape in the schema, the frame, the store and the backup parser. A cheaper path, if the owner wants the large title: tie it to the type pairing, so display and book get the larger clamp and no member is added.

### Presets

A preset is a name in Studio for one set of axis values. It is not signed; the axes are. Ten, one per ground. The layout column is the first round's; [Presets and layouts](#presets-and-layouts) gives the layouts the page pairs now, and the accent names stand for the hex Studio would sign.

| preset | ground | accent | type | layout | title | bytes over today |
| --- | --- | --- | --- | --- | --- | --- |
| Paper | paper | rust | serif | column | standard | 0 (today's default) |
| Newsprint | newsprint | blue | gazette | column | standard | 5. Today's ground and accent with a new type pairing |
| Almanac | wheat | gold | book | folio | large | 5, or 10 with the title member |
| Field notes | sage | green | mono | slim | small | 3, or 8 |
| Bulletin | mist | blue | sans | column | standard | 2 |
| Letter | clay | plum | display | slim | standard | 8 |
| Night | night | gold | serif | column | standard | 0. Today's ground; the accent moves from `#E0A458` to the brand gold `#D4A012` |
| Dusk | dusk | gold | display | folio | large | 6, or 11 |
| Deep | deep | blue | mono | column | small | 2, or 7 |
| Ember | ember | rust | book | column | standard | 3 |

The sums add each axis's measured difference. Packed together they come out a byte or so lower: the worst combination of ground, type and layout measured 7 bytes where its parts sum to 8.

### Image treatments in each theme

The prototype draws the image with the product's `paint` and `markColor`, bundled from `packages/content/src/treatments.ts`, from one public-domain photo (Monument Valley, Carol M. Highsmith). Dots and duotone use a 128 px tone map; dither is Atkinson, two tones, 256 px wide.

What I looked at in screenshots: dots in all ten presets; dither and duotone in Paper, Newsprint, Almanac, Night, Dusk, Deep and Ember. Field notes, Bulletin and Letter were seen in dots only, so their dither and duotone are inferred from the others.

- With a catalog accent the image is always drawn in the accent, because every right shade is over 3:1.
- Light grounds: dots and dither are crisp in rust, blue and gold. Blue and gold on wheat are the lowest in contrast (5.1 and 5.3:1); gold on wheat was seen and still reads. Duotone is soft on every ground, because a 128 px tone map is enlarged; on wheat in gold it is the flattest of the set.
- Dark grounds: the product inverts the tone map so the picture stays a positive, with the accent standing for light. Dots and dither read well on all four. Duotone on a dark ground is soft and glows in one colour. It reads as a picture, with less detail than dots.
- Ink accent: the image is drawn in the text colour (inferred; no preset uses ink).
- Other scheme under today's rule: seen for Paper, Newsprint and Almanac shown on their dark counterparts. Each image fell back to the text colour and each link lost its colour, while the quote bar kept the signed shade. With paired shades the same view keeps the accent (seen for Night, Dusk, Deep and Ember shown on their light counterparts).

### Print on white A4

- Print sets black text in Noto faces on white for every publication. Ground, type and layout do not reach paper. This proposal does not change that.
- Only the treated image carries the theme. Today the rule is the signed accent at 3:1 against white, else black. The light shades and today's paper and newsprint accents print in colour (6.4 to 8.2:1). Every dark ground's accent prints black: night's `#E0A458` is 2.2:1 and the proposed dark shades are 2.0 to 2.4:1. Seen in the prototype for Night, Dusk and Deep: black dots.
- With paired shades, a dark publication prints in its accent's light shade, 6.4 to 7.6:1 on white. Seen for Night and Dusk (gold `#75560A`), Deep (blue `#1F5FA8`) and Ember (rust `#8C3B2E`). In the prototype, switch to A4 print and turn Paired accent shades off and on to compare.
- These are computed ratios and a screen simulation. No sheet was printed for this study.

## Accent picker and derived ground

The accent is any `#RRGGBB`. That is what the record signs today, so the picker itself costs 0 bytes (measured: six different colours moved the packed record by 0 to minus 2 bytes, inside the noise).

### The ground from the accent

All of it is in OKLCH (Ottosson's OKLab in polar form: lightness L from 0 to 1, chroma C, hue h in degrees), in `factory/experiments/themes/colour.ts`. It is deterministic: the same hex in gives the same hex out.

1. Convert the accent to OKLCH.
2. The ground takes the accent's hue, turned by the rule's angle. Its chroma is a share of the accent's chroma, up to a cap. Its lightness is fixed per scheme.
3. A colour outside sRGB keeps its lightness and hue and loses chroma until it fits.
4. Ink is the ground's hue at L 0.22 (light) or 0.945 (dark) with a little chroma, moved further if needed until it reaches 7:1. Small text starts at L 0.47 or 0.78 and is held to 6:1 on light and 8:1 on dark. The border is L 0.66 or 0.54 and is decorative.

Because chroma is a share of the accent's, a grey, near-black or near-white accent gives a grey ground. No hue is invented for a colour that has none.

Three candidate rules are in the page side by side, as six tiles above the sheet (three light, three dark) that redraw for whatever accent is picked.

| rule | hue | light ground | dark ground |
| --- | --- | --- | --- |
| Tint | the accent's | L 0.955, chroma 10% of the accent's, at most 0.013 | L 0.20, 10%, at most 0.012 |
| Complement | the accent's plus 180° | as Tint | as Tint |
| Wash | the accent's | L 0.93, 25%, at most 0.03 | L 0.215, 22%, at most 0.028 |

What each gives for the five suggested accents:

| accent | Tint light | Tint dark | Complement light | Complement dark | Wash light | Wash dark |
| --- | --- | --- | --- | --- | --- | --- |
| rust `#8C3B2E` | `#F8EEEB` | `#1B1413` | `#E8F2F4` | `#101719` | `#FAE1DC` | `#241512` |
| brand gold `#D4A012` | `#F4F0E7` | `#191610` | `#ECF0F9` | `#13161C` | `#F1E7D2` | `#1F180A` |
| blue `#1F5FA8` | `#EAF1F9` | `#12161B` | `#F5EFE7` | `#191510` | `#DBE9FC` | `#101A26` |
| green `#2F5D3F` | `#EDF2EE` | `#141715` | `#F3EEF2` | `#181517` | `#DFECE2` | `#141C16` |
| plum `#753A66` | `#F5EEF2` | `#191418` | `#EBF2ED` | `#121714` | `#F4E2EE` | `#20151D` |

**Recommended: Tint.** Its chroma cap is the chroma of today's paper (0.014), so every derived ground is as quiet as paper. The brand gold gives `#F4F0E7`, one step in one channel from paper's `#F4F0E6`. Complement puts a cool page under a warm accent, which looks designed for rust and gold and is a surprise for most other picks: a person who picks red gets a blue-green page. Wash reads as a coloured page; with a red accent it is pink, which is what I first built as Tint and pulled back from after seeing it. Wash is the same idea as the named grounds wheat and clay, which stay available.

### Overriding the ground

The Ground control has three groups: from the accent (light or dark), the ten named grounds, and Own colour. An own colour goes through the same ink rule. A mid-tone cannot carry 7:1 text in any ink (black on pure red is 5.3:1), so an own colour keeps its hue and chroma and moves in lightness until ink reaches 7:1. The page says so when it happens ("own colour #FF0000, moved to #FF6352"). 37% of a grid of 4,096 colours had to move. A ground's counterpart for the other scheme is the same hue at the other scheme's lightness, with chroma held to the Tint cap.

### Safety: how the accent is shown when it is too faint

There is one adjusted shade: the picked hue, moved in lightness (towards black on a light ground, towards white on a dark one) by the least amount that reaches 4.5:1, keeping chroma where sRGB has it.

| use | shows the picked colour when it is at least | else |
| --- | --- | --- |
| links, the entry's number, small accent text | 4.5:1 | the adjusted shade |
| rules, the quote bar, the drop cap, the sun in the mark, treated images | 3:1 | the adjusted shade |
| a filled block (the cover) | far enough from the ground to be seen: an OKLab distance of 0.1 | the adjusted shade |
| text on a filled block | n/a | the ground or the ink, whichever is stronger on the fill; black or white if neither reaches 4.5:1 |

The same rule runs against whatever ground is in front of the reader: the publication's own, its counterpart when the reader asks for the other scheme, and white for A4. That replaces the pair table of the first round. A fill is the one place the picked colour is used as is when it is under 3:1, because a block of pure yellow on cream is plainly visible and is what the person chose. A near-white pick on a light ground would vanish, which is the owner's complaint again, so the distance test sends it to the adjusted shade.

`contrast.ts` sweeps 4,096 accents (every channel in steps of 17) over all three rules in both schemes, the ten named grounds, white paper, and 4,096 own grounds with their counterparts. Lowest ratios found: ink 7.0 (own grounds; 12.3 or more on derived and named grounds), small text 6.0, accent in text 4.5, accent in marks 3.0, text on a fill 4.5. Nothing failed. On that grid 65 to 74% of accents are adjusted for text on a light ground and 41 to 43% on a dark one. The grid is uniform over RGB, so it overstates what people pick.

The five awkward picks, on the Tint grounds and white paper. `shots.ts picks` asserts the ratios and screenshots each one.

| pick | on its light ground | link there | on its dark ground | link there | on white A4 | link or mark there |
| --- | --- | --- | --- | --- | --- | --- |
| pure yellow `#FFFF00` | `#F0F1E7`, 1.1 | `#727100` 4.5 | `#161710`, 16.8 | as picked | 1.1 | `#7B7A00` 4.5 |
| pale grey `#C8C8C8` | `#F0F0F0`, 1.5 | `#6D6D6D` 4.5 | `#161616`, 10.8 | as picked | 1.7 | `#767676` 4.5 |
| near black `#0A0A0A` | `#F0F0F0`, 17.4 | as picked | `#161616`, 1.1 | `#7F7F7F` 4.5 | 19.8 | as picked |
| near white `#FAFAFA` | `#F0F0F0`, 1.1 | `#6D6D6D` 4.5 | `#161616`, 17.3 | as picked | 1.0 | `#767676` 4.5 |
| saturated blue `#0038FF` | `#ECF0F9`, 6.1 | as picked | `#13161C`, 2.6 | `#3C76FF` 4.5 | 7.0 | as picked |

What I saw, having looked at all five: pure yellow on its light ground becomes an olive (`#727100`) for links, the drop cap, the ornaments and the image, and stays pure yellow as the cover block on the dark ground with dark text on it at 16.8:1. Near white on a light ground becomes a mid grey everywhere, cover included. Both read as a deliberate colour. Saturated blue stays itself on light and on paper and lightens a little on dark. Near black on its dark ground is the weakest case: the cover is a mid grey with dark text at exactly 4.5:1 and the image is grey on near black. It is readable and flat. A picked colour that is only a little too faint barely changes.

One cost against the first round: the adjusted shade sits at exactly 4.5:1. The hand-picked dark shade of rust was `#EDA089` at 8.7:1 on night; the adjusted rust there is `#BD6657` at 4.5:1, which is readable and duller. If that matters, the dark-ground target can be raised (7:1 would be close to the old pairs). I did not try it.

With "Adjust the accent to the ground" off, the page shows today's rule for comparison. Under the sheet the page lists the picked colour and each colour shown in its place, with ratios, for this ground, the other scheme and white A4.

### What it signs

Measured with `bytes.ts`: one PublicationRecord packed alone with `packJson`, compared with today's default look. Up to 3 bytes is noise.

| option | what the record holds | bytes over today | link characters |
| --- | --- | --- | --- |
| A. accent only | `accent`, and `palette: "light"` or `"dark"` to say which derived ground | +1 or +2 | +2 or +3 |
| B. accent and ground | `accent`, and the ground colour as `#RRGGBB` in the existing `palette` member | +5 | +7 |
| C. accent and a new `ground` member | a seventh member, not registered in the frame | +24 | +32 |
| a named ground | as proposed in the first round | 0 to +3 | 0 to +4 |

Option A is not free of cost beyond bytes. The reader must turn an accent into a ground, so the rule is part of the format: every reader (the web reader, the print page, a future iOS app) must produce the same hex from the same accent, which needs conformance fixtures for floating-point OKLCH code on each platform. The rule can change for new publications by raising `branding.version` (measured: 0 bytes), but every reader must then carry every old rule for as long as old links exist. An own ground colour needs option B anyway, so A means two code paths.

Option B keeps the accent-to-ground rule in Studio, where it is a suggestion that can be retuned at any time without touching a link that exists. It is one path: `palette` is a name or a colour. It does not remove every rule from the reader. The reader still works out ink, small text and border from the ground, the counterpart ground for the other scheme, and the adjusted accent. Those are contrast arithmetic with a pass or fail answer, and the reader already holds rules of that kind (links fall back to the text colour under 4.5:1 today). They still need fixtures.

Option C buys nothing over B. Registering a new shape would bring it down, by an estimate of 5 to 8 bytes, at the cost of a frame change.

**Recommended: B.** The page's "Signed in the link" box shows option B and counts its 5 bytes. It costs 3 to 4 bytes more than A, under 1% of the 604-character fixture link, and it keeps the one rule that is a matter of taste out of the signed format. It widens the `palette` member to accept `#RRGGBB`, which is a schema change and needs the protocol review.

## Layouts

A layout is a page design for one entry. It uses only what an edition has: the publication's name and mark, the entry's number, date and title, and the body's paragraphs, headings, lists, quotes, links and images. The content dialect has no captions or notes, so no layout depends on them.

Sources I worked from: newspaper front pages (nameplate, dateline strip, columns), small-press chapbooks and pamphlets (title page, drop cap, indents in place of paragraph gaps, centred section marks), zine covers (a block of one colour with a large issue number), index cards and typed sheets, business letters, the margin headings of technical books and of Tufte's page design, and photo essays with full-bleed plates. This is from memory of those forms; I fetched nothing for this round.

### The ten

| layout | one line | best for | status | bytes |
| --- | --- | --- | --- | --- |
| column | Name and mark top left, then number, date, title and one column | anything | today | 0 |
| folio | Centred masthead with a rule, centred title, wide column | essays, announcements | today | 0 |
| slim | The column, narrower | short notes, poems | first round | +2 |
| broadsheet | A wide nameplate, a ruled strip with number and date, a big headline, two columns on a wide screen | news, round-ups, anything with sections | new | +7 |
| margin | A margin column holds the number, the date and the section headings; the text runs beside it | long pieces with sections | new | +3 |
| cover | A poster block in the accent with a very large number and the title, then the text | issues that want a front page; short, loud entries | new | +3 |
| letter | The date top right, a small subject line, the text, the name signed at the end | personal notes, updates | new | +5 |
| card | A bordered card with a hard accent shadow, the number in its corner, a ruled title | very short entries, recipes, lists | new | +2 |
| chapbook | A centred title page, then book text: drop cap, indented paragraphs, centred section marks | stories, essays, anything read start to finish | new | +6 |
| plate | Pictures edge to edge, the first one above the title; text in a narrow column | photo entries | new | +2 |

The bytes are the layout's name: a name outside the frozen dictionary costs roughly its length less a few bytes. `column` and `folio` are in the dictionary. A shorter name is a cheaper layout, so the names are worth choosing with that in mind.

### Phone, print and accent

| layout | on a phone | on A4 | where the accent shows with no link, quote or image |
| --- | --- | --- | --- |
| column, folio, slim | the same page; slim looks like column | yes, this is what print sets | the number (new in this study) and the sun |
| broadsheet | one column under the nameplate and strip | yes, and it suits paper best. Print needs column balancing | the thick rule of the strip, the number |
| margin | the margin folds away: an accent bar beside the head, headings in the accent | yes, A4 has room. Print needs side headings | the large number, the hairline between margin and text, the headings |
| cover | the cover fills about the first screen | yes, as a band or outlined block; a full fill uses a lot of ink | the whole cover block |
| letter | the same letter | yes, it is a sheet of paper already | the number, a short rule under the title, the signed name |
| card | the card fills the width | yes for short entries; a long one breaks the border across pages | the shadow, the title rule, the number |
| chapbook | a shorter title page, the same text | yes, and it is the closest to a pamphlet. Print needs a drop cap and indents | the ornament, the drop cap, the section marks, the number |
| plate | pictures touch both edges | partly: pictures run to the printable edge | a thick bar over the title, the number |

Print typesets its own page today and ignores `layout`. The A4 view in the page is a sketch of each layout on white, not the print engine. It keeps print's black links, quote bar and sun, and draws the layout's own marks in the adjusted accent.

### Measure

`shots.ts measure` counts the characters on each full line of the longest paragraph, from where each character is drawn. The sheet is exactly 1280 or 320 px wide, with 18 px text at 1280 and 17 px at 320.

| layout | 1280: Georgia | system sans | mono | 320: Georgia | system sans | mono |
| --- | --- | --- | --- | --- | --- | --- |
| column | 97 | 93 | 66 | 37 | 36 | 27 |
| folio | 103 | 105 | 77 | 37 | 36 | 27 |
| slim | 72 | 72 | 52 | 37 | 36 | 27 |
| broadsheet (each column) | 61 | 62 | 46 | 37 | 36 | 27 |
| margin | 71 | 70 | 50 | 37 | 36 | 27 |
| cover | 71 | 70 | 50 | 37 | 36 | 27 |
| letter | 71 | 70 | 50 | 37 | 36 | 27 |
| card | 65 | 65 | 47 | 33 | 33 | 24 |
| chapbook | 66 | 66 | 47 | 37 | 36 | 27 |
| plate | 71 | 70 | 50 | 37 | 36 | 27 |

Two findings.

- **Today's column and folio are too wide.** `ch` is the width of the digit 0, which in Georgia is far wider than an average letter, so 68ch holds 97 characters and 76ch holds 103. Both are past the 75 that long-form reading wants. The new layouts set their measure in em (30 to 33em) and hold 45 to 75 in all three faces; the script fails if one does not. Fixing column and folio is a change to `publication.css` that stands apart from this proposal.
- **A 320 px phone gives 33 to 37 characters, 24 to 27 in mono, in every layout.** That is the screen, not the layout: 45 characters at 320 px would need 13 px text. Card loses four characters to its border.

### Short and long entries, images

(Second round.) Each layout was drawn with a 31-word entry and no image, a 210-word entry with one image, and a 1,953-word entry with three, at 320 and 1280 px, each on a different look. I looked at every sheet of the seven new layouts, and at column, folio and slim on the phone and with the short entry at 1280.

- Two columns need a bound. A 31-word entry split into two columns is two stubs, so broadsheet stays in one column under about 120 words. A long run of text in two columns makes the reader scroll down and back up, so the columns restart at every heading and at an opening picture. The longest run in the sample is 297 words, about 20 lines a column. The build needs one more rule that the page does not have: a run over about 350 words falls back to one column.
- An opening picture runs across both columns in broadsheet and takes most of the first screen at 1280. Later pictures sit inside a column.
- Plate lifts a picture above the title only when the entry opens with it. Any other picture stays where the writer put it. With no image, plate is column with a bar over the title, which is its weakness.
- Margin with no headings shows only the number and date in its margin.
- Card with 1,953 words is a very tall box. It works and is not what a card is for.

### Accessibility

- Source order is reading order in every layout. No layout uses CSS `order` or a reversed direction. Eight layouts use one source order and differ only in CSS. Letter and plate need their own order (the name moves to the end; an opening picture moves above the title), so the reader must render those two differently. Letter then has no publication name before the title, so the page's `<title>` and a landmark label must carry it.
- The title is the page's one top heading and body headings are one level under it in every layout. Margin puts a heading beside its first paragraph; it still comes first in the source.
- The ornaments in chapbook are drawn backgrounds, so no screen reader announces them. The drop cap is the paragraph's real first letter, styled. The cover's number is the entry's number, set large. No layout puts text in an image.
- Broadsheet's columns read in source order. The scroll-back within a section is the cost, bounded as above.
- The two-column and margin forms switch on the sheet's width in px in the page. In the product the switch must be in em, so that a reader who sets text to 200% gets the one-column form. Not built or tested here.
- Accent text follows the 4.5:1 rule above in every layout. The drop cap and the large numbers count as large text.

### Recommended set

Seven layouts: **column, folio, broadsheet, cover, chapbook, card, letter.**

- Each of the five new ones is recognisable at 320 px, where most reading happens, and each puts the accent somewhere large.
- Four of the five are CSS only. Letter needs its own source order, and earns it: it is the only layout that reads as written to someone.
- **Hold margin.** It is the best of the set at 1280 and nearly column on a phone.
- **Hold plate.** Without pictures it is column, and edge-to-edge pictures may be better as a choice per image than per publication.
- **Drop slim.** On a phone it is column, and at 1280 letter covers the narrow page.

All ten stay in the page so the owner can overrule this.

### Presets and layouts

| preset | layout in the page | with the recommended set |
| --- | --- | --- |
| Paper | column | column |
| Newsprint | broadsheet | broadsheet |
| Almanac | chapbook | chapbook |
| Field notes | card | card |
| Bulletin | margin | column |
| Letter | letter | letter |
| Night | column | column |
| Dusk | cover | cover |
| Deep | slim | column |
| Ember | plate | folio |

### What building the layouts and the picker would touch

| area | change | files |
| --- | --- | --- |
| Decision record | an amendment row for the wider layout catalog and for `palette` as a colour | `factory/amendments.md`, `factory/protocol-v2/DESIGN.md` |
| Schema | add five names to the layout union; let `palette` be a name or `#RRGGBB`. Old values stay valid | `packages/protocol/src/records.ts`, `schema.ts`, the v2 schema test, `packages/adapters-browser/src/storage/local-data.ts`, `packages/editor/src/services.ts` |
| Catalog and colour | layout tokens with an em measure; the colour module (OKLCH, derive, adjust, tones, counterpart) moved out of the experiment with tests and frozen fixtures. `defaultBranding` must keep reading the original arrays | `packages/content/src/branding.ts`, a new `packages/content/src/colour.ts`, tests |
| Reader CSS in `@manifest/brand` | one block per layout keyed on `data-layout` with container queries in em; the accent tiers as custom properties; the number in the accent. About 60 lines of CSS for the five | `packages/brand/src/publication.css`, `publication.ts`, `test/publication.test.ts`, `test/contrast.test.ts` |
| Reader | a head wrapper around masthead, dateline and title; letter's source order; the word-count rule for broadsheet; ink and the adjusted accent computed for the ground shown | `packages/reader/src/` (the page renderer, `preferences.ts`), tests |
| Studio chooser | a layout row of seven small live pages that works at 320 px; a colour input with the swatches; the derived ground with the override | `apps/web/src/studio/LookChooser.svelte`, `look.ts`, `start.ts`, `SettingsDialog.svelte` |
| Preview and cards on home | they render through the same kit, so they follow. The home strips are small: cover and card need a look at that size | `apps/web/src/studio/Home.svelte`, `PublishDialog.svelte` |
| Print | the adjusted accent on white. Carrying a layout to paper is separate work per layout (columns, side headings, drop cap) | `apps/web/src/print/treated.ts`, later `packages/print/src/styles.ts` |
| Brand page and docs | show the layouts; list the catalog | `apps/web/src/brand-page/KitView.astro`, `apps/web/src/docs/format.md` |

Estimate, as parts of the one total given under phase 1 above. The five layouts are about 12 files and one working session: the CSS exists in the prototype and moves over nearly as is, and the reader change is small. The picker and derived ground are about 10 files and one to two sessions: the colour module needs fixtures that pin its output, the reader's ground logic changes, and Studio gets a new control. Both change accepted values of a signed record, so both need the independent Codex review, and the layouts need the four-width check in two engines plus WebKit for the multi-column and container-query rules. Built together with the rest of phase 1, that is the three sessions and one review round of the total. Print in each layout is not in that figure.

## Layout quality

Third round, the same day. The owner opened the page and said "some of these layouts are just sloppy. please go over all of them with a fine tooth comb". Their screenshot was Margin at about 1600 px in Fit: the name on one left edge, the number and date flush right into a margin column, the title on a third edge, and the image starting on the masthead's edge and running far wider and taller than the text. Nothing shared a grid. This section is the rubric the layouts are now held to, the grid each one declares, and what `shots.ts grid` measures. The earlier sections describe the first two rounds; where they disagree with this one, this one is current.

### Rubric

1. **One grid.** Each layout states its columns, gutters and margins, and the left and right edge of every element is on a stated line. A centred element is centred on the column's axis.
2. **One spacing scale.** Every space is 0.25, 0.5, 0.75, 1, 1.5, 2, 3 or 4 times the body size. Space sits only above a block, so nothing doubles in flow, in a grid or in columns: one line between blocks, one and a half beside a picture, two above a heading and half below it. The body's first and last blocks carry no space of their own. A rule always belongs to the thing it is next to.
3. **Hierarchy.** Name, number and date, title, in that order of weight, with the number and date next to the title they belong to.
4. **Pictures sized on purpose.** A picture is as wide as its text column, or breaks it by a stated amount on both sides. It is never taller than 70% of the window; a picture that would be keeps its shape and is narrower. Plate is the exception: its pictures keep their stated width and are cropped top and bottom, because a plate a few pixels short of the edge reads as a mistake. The dot screen is 120 rows across (the product's rule), so at the widest a picture is drawn, a dot is about 5 px.
5. **Measure.** 45 to 75 characters a line wherever the sheet has room for the whole column, in serif, sans and mono.
6. **Edges.** No text closer than 16 px to the sheet's edge. Only a stated bleed (the cover's block, the plate's pictures) touches it.
7. **Titles.** A wrapped title is balanced. A title over 60 characters is set at three quarters of the size. A one-word title sits on the same line as a long one.
8. **The end.** The closing line is on the column, three lines under the last block, under a rule the width of the column.
9. **The same at every size.** Zero, one or three pictures, and a short, medium or long entry, change nothing about where things sit. One stated exception: a short entry in broadsheet stays in one column, because two columns of three lines are two stubs.
10. **Accent with intent.** The number in every layout, plus the one mark that names the layout (the strip, the block, the shadow, the ornaments). Not the title, not the body.

### The grid of each layout

F is the body size (18 px in the mixer, 17 px on a phone). The sheet's side margin g is 16 px up to a 400 px sheet and grows to 48 px at 800 px (`clamp(16px, 8cqw - 16px, 48px)`). A column of M em is centred, so its left edge is `max(g, (W - M·F) / 2)`. Switches are in em of the sheet's own width, so a reader with larger text gets the narrow form sooner.

| layout | grid | on the left line | elsewhere | pictures |
| --- | --- | --- | --- | --- |
| column | one column, 30 em | mark, number, title, text, closing | | column width |
| folio | one column, 32 em | text, headings | mark, name, number, title and closing centred on the axis; a rule the width of the column under the name | column width, centred |
| broadsheet | under 64 em: one column, 31 em. From 64 em, and not for a short entry: a 60 em page of two columns with a 2 em gap | number, headline, headings, closing; text on either column's left edge | nameplate centred; date flush right on the page | one column wide |
| margin | under 48 em: one column, 31 em. From 48 em: a 9 em margin column, a 2 em gap, a 31 em text column, centred together | mark, title, text, closing on the text column | number, date and headings flush right on the margin column's right edge; a heading shares a baseline with its first paragraph | text column width |
| cover | one column, 31 em; the block runs from edge to edge with its contents on the column | mark, number, date, title, text, closing | | column width |
| letter | one column, 31 em | title, text, signed name, closing | number and date flush right | column width |
| card | a box of 30 em plus its padding (1 em, or 2 em from 36 em) and a 2 px border, centred; the column is its inside | mark, title, text, closing; under 26 em the number and date too, under the name | from 26 em the number and date flush right in the corner | inside width |
| chapbook | one column, 30 em | text | head, headings and closing centred | column width, centred |
| plate | one column, 31 em | mark, number, title, text, closing | | under 42 em: edge to edge. From 42 em: 4 em past the column on both sides. Cropped to 70% of the window, not narrowed |

### What changed

- **Every layout.** The mark's box was wider than its ink, so the arch stood 6 px right of the text edge; the box is now the ink. The sheet's margin was 16 px at every width, 21 px from the edge on a 600 px sheet; it now grows. Paragraph space was 1.1 em below plus heading space above, which doubled wherever margins do not collapse; it is now the scale, above only. Pictures had no height limit and no stated width.
- **Column and folio.** 68ch and 76ch held 97 and 103 characters, because `ch` is the width of a zero. They are 30 and 32 em: 66 and 71.
- **Margin.** Redesigned. The head was indented behind a bar on a phone, off the text's edge. Wide, the masthead sat on the margin column's edge and pictures ran across both columns. Now there are two lines: everything in the margin ends on one, everything else starts on the other. The hairline between them is gone. On a phone the number is set larger beside the date, with the dot between them.
- **Broadsheet.** Two columns switched on at 880 px, where each held about 37 characters in mono. The switch is now 64 em, where each holds 47 or more. Between the phone and that width the text was a narrow column on the left of a wide page; the page is now the column. The opening picture ran across both columns, about 700 px tall; it sits in a column. The nameplate was sized from the sheet and broke onto two lines over a one-column page; it is sized from its page. The rule between the columns ran beside a quote's bar as a double rule; it is gone. A long headline was held to 22 em and left the top right empty; it runs the page.
- **Broadsheet needs its own page structure.** WebKit lays columns out wrongly around a heading that spans them: the block after the heading was drawn a second time under the column before it, and a paragraph was left with one line under a picture. So nothing spans. The body is a row of runs, one per heading, each in columns of its own, and the reader must group the blocks that way. Broadsheet joins letter and plate as a layout that is not CSS alone.
- **Cover.** A number set very large in mono had a hole in it, because a monospace space is a whole cell; the number's word space now comes from the layout (0.22 em) in cover and margin. The name is at least four lines above the number however long the title. The block is never taller than 80% of the window.
- **Letter.** The title was 0.72 of the title size, about the size of a section heading; it is 0.85, headings are 1.1 em, and the short rule sits half a line under the title and two lines above the text, so it belongs to the title.
- **Card.** The 1.5 px border drew as 1 px, so the inside was a pixel off its sum; it is 2 px. The card stood 10 px from the edge; it stands on the sheet's margin. On a phone the name broke onto two lines with the date beside the second; the number and date now sit under the name there. The rule under the title was a second accent mark beside the shadow; it is in the text colour.
- **Chapbook.** Spacing moved onto the scale. The title page had a fixed height with its contents centred, so the name moved up as the title grew and the ornament floated under a short one; its spaces are now fixed.
- **Plate.** Pictures were up to 62 em wide, about 740 px tall, and on a 730 px sheet stopped 14 px short of the edge. They now run edge to edge on a narrow sheet and exactly 4 em past the column on a wide one, cropped if the window is short.
- **Titles and the closing line.** A title over 60 characters is set at three quarters of the size (the reader would count the characters). The fingerprint in the closing line no longer breaks in two.
- **Slim** is cut. To hold 45 characters in mono a column must be at least 27.5 em, which is 2.5 em from column. It cannot be told apart.

### Characters per line

Measured by `shots.ts grid` wherever the column has its whole measure, over all the sheet widths that give it.

| layout | serif | sans | mono |
| --- | --- | --- | --- |
| column | 66 | 66 | 47 |
| folio | 71 | 71 | 51 |
| broadsheet (one column, and each of two) | 65 to 71 | 61 to 70 | 47 to 50 |
| margin, cover, letter, plate | 71 | 70 | 50 |
| card, chapbook | 66 | 66 | 47 |

The window that holds all three faces in 45 to 75 is about 27.5 to 32.5 em. A 320 px phone gives 33 to 37 characters (24 to 27 in mono) in every layout; that is the screen.

### What is measured

`shots.ts grid` drives the mixer in its real Fit and Full width states at nine window sizes (320×700, 390×844, 600×900, 768×1024, 844×390, 1024×768, 1280×800, 1600×900, 1920×1080; thirteen sheet widths from 286 to 1886 px; 844×390 is a phone on its side, the one window short enough for the height limit to hold a column-width picture), with a short entry and no picture, a medium entry with one and a long entry with three, in serif, sans and mono, with the usual title, a 103-character title and a one-word title. `grid.ts` works each layout's lines out from the sheet's width and body size alone and compares the page with them, to 1 px:

- the left or right edge, or the centre, of the ink of the mark, name, number, date, every line of the title, every paragraph, list, quote and heading, every picture and the closing line;
- each picture's width against its column, or its height against 70% of the window;
- the space between every pair of neighbouring blocks against the scale;
- no space above the first block or below the last, and more above a heading than below it;
- no text within 16 px of the sheet's edge, nothing outside the sheet, and no two parts overlapping. Overlap is judged on the middle three fifths of each text box, because a font's box is taller than its letters and Fraunces set tight failed on the whole box without touching;
- 45 to 75 characters a line wherever the column has its whole measure.

`shots.ts look` takes the screenshots of the same states. `shots.ts drag` checks that a dragged accent moves only CSS colours until it rests. `webkit.ts` runs the same judgement in Playwright's WebKit.

Last run: 3,807 sheets in Chromium and 1,296 in WebKit (390, 768, 844×390, 1024, 1280 and 1600 px windows, usual and long titles), no failure in either. `shots.ts extra` adds what the turning matrix does not show: three pictures at full height, the Fraunces pairings with the large title, and the short window.

Measurement did not find the worst faults; looking did. Paragraph spacing was zero for a whole run and every edge still passed, which is why the space between blocks is now measured. WebKit's broken columns passed nothing useful until the screenshot was opened. Rects are the font's boxes, not the ink, so an optical fault (a large mono number with a hole in it, a rule halfway between two things) is only seen.

### What was looked at

- 495 Chromium screenshots (every layout, twelve sheet widths, three entries, with the long entry's end as a second picture; face, title and ground turning between them), joined into 108 montages. Three reviewing agents (Opus) opened all 108 and listed faults; their lists are the source of most of the fixes above from the broadsheet nameplate on. Their pass was on the build before those fixes, and their montages did not show a long entry's second and third pictures.
- I opened about 75 of the single sheets myself at half to full size while fixing (every layout at 390, at a 730 px sheet and at a 1304 px sheet, short, medium and long, and the long entry's end), then about 30 more after the reviewers' fixes, reshot only for the layouts and widths each fix touched.
- On the final build I opened 45 more Chromium sheets: every layout with three pictures at its whole height at 390 and 1600, every layout in Fraunces with the large title at 390 and 1600, and every layout in the 844×390 window where the height limit holds the pictures. Nothing new was found. The whole 495 were not looked at again after the last fix; they were re-measured.
- 36 WebKit screenshots of the final build (every layout at 390, 844×390, 1024 in mono and 1600), all opened. They match Chromium, plate's cropped picture included. The 844×390 ones have the study page's own sticky bar across them, which is the screenshot and not the sheet.

### Still imperfect

- **Broadsheet, two columns.** Balancing is the engine's. A picture can stand alone in the first column with text running past its foot in the second, and a short last section can be two lines uneven. WebKit ignores `orphans`, so only the paragraph under a picture is kept whole there. A run of more than about 350 words with no heading still wants a fall back to one column, which is not built.
- **Long titles in mono.** At three quarters size a 103-character title is still five or six short lines in a 31 em column. It is balanced and on the line; it is heavy.
- **Margin on a phone** is column with a larger number and accent headings. It earns its place only on a wide screen. A heading that wraps in the margin column in mono breaks short over long.
- **Cover.** The block's height is fixed and its contents stand on its foot, so the space between the name and the number grows as the title shortens. That is the poster's design, and it is the one place where the title's length moves something.
- **Card.** Wide, the name is centred against the two lines of number and date and shares a baseline with neither.
- **Folio and chapbook** centre the head and set headings flush left (folio) or centred (chapbook) over flush-left text. Declared, and a matter of taste.
- **Plate in a short window.** A cropped plate is a wide band of a picture, and its dots are sized from its full width, so they are coarse. It follows the rule and it is the weakest picture in the set.
- **Optical edges.** The grid is the glyph box. A very large number in serif stands about 2 px right of the line by its side bearing. No per-face correction is possible in CSS.
- **The dot screen** is the product's 120 rows from a 128 px tone map. At column width a dot is about 4.6 px (3 px on a phone), against 11 px in the owner's screenshot. On a dark ground the picture is harder to read than on a light one; that is the treatment and was not changed.
- **Dither** is scaled by a fraction (256 source pixels over 558) with `image-rendering: pixelated`, so its pixels are uneven. Not changed.
- No iPhone, no Ladybird, no Firefox. Sizes in the page are px times the body size; the product would use rem so the reader's text size carries.

### Recommended set, third round

Eight layouts: **column, folio, broadsheet, margin, cover, chapbook, card, letter.**

- **Margin moves in.** Its fault was the grid, and that is fixed; on a wide screen it is the clearest of the set for a long piece with sections.
- **Hold plate.** It is sound now, but without pictures it is column with a bar, and it crops tall pictures. Edge-to-edge is still better as a choice per picture.
- **Slim is cut** from the page and the catalog.
- Three of the eight need the reader to build the page differently: letter (the name moves to the end), broadsheet (runs between headings) and, if kept, plate.
- Presets: Deep moves from slim to column. The rest are unchanged.

## What building it would touch

Phase 1 is axes 1 to 4 and the presets. No new member, no new frame shape, no new pack format.

The second round changes four rows of this table, and the changed work is listed under [What building the layouts and the picker would touch](#what-building-the-layouts-and-the-picker-would-touch). Read the two tables together as follows.

- **Catalog**: the accent pair table and its shade function are replaced by the colour module. The slim layout is replaced by the five recommended layouts.
- **Brand kit**: "one layout rule" becomes one block per recommended layout.
- **Reader**: "passes the paired shade" becomes "computes the adjusted accent for the ground shown".
- **Print**: "the accent's light shade on paper" becomes "the adjusted accent on white".
- The grounds, the type pairings, the presets, the brand page and the docs rows stand as written.

One total for everything recommended (seven grounds, three type pairings, five layouts, the picker with a signed ground, the presets): about 30 files, three working sessions and one review round. The figures in this section and the next are parts of that total, not additions to it.

| area | change | files |
| --- | --- | --- |
| Decision record | The spec's MP-CNT-006 catalog is fixed and `spec/` is not edited, so the wider catalog is an amendment row, plus a short section in `factory/protocol-v2/DESIGN.md` | `factory/amendments.md`, `DESIGN.md` |
| Schema | Widen the three unions and their validators. Old values stay valid | `packages/protocol/src/records.ts`, `schema.ts`, the v2 JSON schema test, `packages/adapters-browser/src/storage/local-data.ts`, `packages/editor/src/services.ts` |
| Catalog | Grounds with scheme and counterpart, type as heading plus body, the slim layout, the accent pair table and a function that returns the shade for a ground. `defaultBranding` picks by `byte % 3` from the order arrays, so the arrays it reads must stay the original three, or the default becomes a preset | `packages/content/src/branding.ts` and its tests |
| Signing | Nothing. The values are strings in a record that is already signed. The frozen dictionary lacks the new names, which is the 1 to 5 bytes each | none |
| Brand kit | Seven palette rules, three typeface rules with a heading font variable, one layout rule, the scheme table. The test that compares the CSS with the spec's catalog must compare with the amended one | `packages/brand/src/publication.css`, `publication.ts`, `test/publication.test.ts`, `test/contrast.test.ts` |
| Reader | `effectivePalette` uses the counterpart in place of the fixed night and paper. `presentation` passes the paired shade | `packages/reader/src/preferences.ts` and tests |
| Studio | The look chooser leads with presets as small live pages, then ground, accent swatches, type and layout. Settings keeps the accent's name across a ground change in place of replacing it | `apps/web/src/studio/start.ts`, `look.ts`, `LookChooser.svelte`, `SettingsDialog.svelte` |
| Print | Use the accent's light shade on paper | `apps/web/src/print/treated.ts`, `mount.ts` |
| Treatments | Nothing. They read the ground, text colour and accent from computed style | none |
| Brand page | It lists every palette × typeface × layout: 18 sheets today, 180 after. Show the presets | `apps/web/src/brand-page/KitView.astro` |
| Docs | The format page lists the catalog | `apps/web/src/docs/format.md` |

Estimate for phase 1: about 20 files and one worker wave. Most of it is catalog data and CSS. The parts that need thought are the Studio chooser (ten live previews must stay usable at 320 px) and the reader's counterpart and shade logic. It changes the protocol schema and a signed record's accepted values, so it needs the independent Codex review that AGENTS.md requires for protocol work, and the layout checks at four widths in two engines. I would plan two working sessions: one to build and test, one for review fixes.

Phase 2, only if the owner wants it: title size as a signed member (a new `branding` shape in the schema, the frame's `MEMBERS` and `SHAPES`, the store and backup parsers, about 8 more files and a second protocol review), and print in the publication's typeface (a Fraunces file for fontkit, a style branch, print proofs).

## Not verified

- No Ladybird run of the prototype, and no iPhone. The third round ran the layouts in Playwright's WebKit build on macOS (see Layout quality). On a phone the layouts and the presets are each one row that scrolls sideways.
- The second round's sheets were seen on three looks (a derived light ground with Fraunces over Georgia, dusk with Fraunces over sans, newsprint in mono), not on every ground, accent and type. The layouts take colour and type only through the same variables, so the rest is inferred.
- The fallback of broadsheet to one column for a long run without headings, and breakpoints in em for a reader at 200% text size, are described and not built.
- The dark-ground target for the adjusted accent (4.5:1 against the 8:1 or so of the first round's pairs) was not tuned.
- No paper was printed. The print results are contrast ratios and a white-ground rendering.
- The byte numbers are one record packed alone. A full link was not rebuilt per variant, since changing `branding` changes every hash that depends on it.
- Whether the hosting page used to publish the prototype allows a `data:` font. If it does not, Fraunces falls back to Georgia there. `shots.ts` asserts the font loads from the file.
