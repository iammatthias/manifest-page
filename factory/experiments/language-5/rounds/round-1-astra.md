# Language 5 — Proof

I’d make manifest.page feel like a precision writing instrument. Quiet, neutral, exceptionally legible, with a clear distinction between the work, the tools and the act of publishing. The little window supplies the personality. Give it room to do that.

## 1. Diagnosis

**Typography.** The five sizes are reasonable individually. Their assignments flatten the hierarchy.

- `--mp-text-small` at 15px carries app copy, navigation, buttons, list titles, menu items and notices. Studio’s account name, storage warning and commands consequently compete at almost identical volume.
- The 17px/1.5 writing face produces 25.5px lines across a 680px measure. The screenshot shows a dense, continuous wall of text. Writing needs more vertical rhythm.
- `.mp-dialog-title`, `.mp-step-title`, `.mp-page-title` and prose headings all use Fraunces 400. In Settings, the sheet title and the writer’s publication preview speak the same typographic language. The instrument and its output become difficult to distinguish.
- The 500/650 weight distinction depends on how the platform’s system font resolves intermediate weights.

**Controls.** `--mp-radius-pill: 100px` makes navigation, commands, formatting tools, menu rows and segmented views share a silhouette. Even the hex field becomes a capsule beside three 12px-radius fields. Shape communicates almost nothing.

`--mp-lift` combines a highlight, a half-pixel contact shadow and a 3px shadow. Floating controls add a 32px fall. The README reports button outlines at just 1.1–1.5:1. Considerable rendering effort buys a weak boundary. The 34px desktop formatting targets and 38px menu rows also miss the requested 44px minimum.

**Themes.** Light ground `#F5F3F0`, sunken `#EBE7E0`, paper foot `#EBE6DE` and ink `#2A2520` put warmth everywhere. Dark repeats the brown cast. The light paper foot is nearly indistinguishable from the sunken panel. Gradients describe lighting more clearly than hierarchy. The Settings screenshot shows the result especially well around the preset chooser.

## 2. Direction

### Type

Keep the entire lockup exactly as drawn, including its existing colours, Fraunces settings, spacing, optical adjustments, arch and `#D4A012` sun. Freeze its inherited values independently of the new interface tokens.

Use `system-ui, -apple-system, "Segoe UI", sans-serif` throughout the interface and writing canvas. No additional font download. Reserve monospace for actual code and source editing.

| Role | Size / line px | Weight | Tracking |
|---|---:|---:|---:|
| Dates, metadata, hints | 13/18 | 400 | 0 |
| Field labels, section labels | 14/20 | 600 | 0 |
| Commands, navigation | 15/20 | 500 | 0 |
| App copy, menus, field values | 16/24 | 400 | 0 |
| Draft names, primary commands | 16/22 | 600 | −0.01em |
| Writing and docs prose | 18/30 | 400 | 0 |
| Sheet titles, prose headings | 22/28 | 600 | −0.02em |
| Page and draft titles | 32/38 | 600 | −0.025em |

Set prose to `min(100%, 65ch)`, with 18px between paragraphs. Keep the editor unboxed. Use sentence case everywhere.

### Controls

**Geometry.** A 44px minimum target in both dimensions, including desktop tools and menu rows. Buttons and fields get 8px corners, 14px horizontal padding and 1px borders. Menus and sheets get 12px corners. Keep the existing 20px icons.

**Depth.** Flat fills throughout. Only overlapping surfaces receive a shadow, `0 8px 24px rgb(0 0 0 / 12%)` in light and 32% in dark. No highlights, dents or gradients.

| Role | Rest | Hover | Pressed or open |
|---|---|---|---|
| Primary | Solid ink, ground label | `#343A40` / `#D9DFE4` | `#080B0E` / `#C1CBD3` |
| Secondary | Raised fill, edge border | Sunken fill | Press fill, ink border |
| Text action | Ink, 1px underline | 2px underline | Accent text |
| Destructive | Danger label and warning icon, secondary shape | Sunken fill | Press fill, danger border |
| Icon or menu action | Clear | Sunken fill | Press fill |

One primary per active surface. Publish and Save deserve it. Keep destructive actions separate from routine commands with a rule and 12px breathing room.

- **Focus** gets a 2px focus outline with 2px clearance, including fields. Invalid fields retain their danger border and explanatory message.
- **Disabled** gets muted text, sunken fill, dashed edge and no interaction feedback. Disabled text actions lose their underline. Busy actions retain width and show progress.
- **Bars** fit their contents, 52px high with 4px padding. Transparent in ordinary headers and footers. Floating bars get raised fill, a single edge and shadow. Children stay flat and borderless. Publish retains its solid fill. Reserve space so floating tools never obscure the active line.
- **Fields** use raised fill and field edge, turning ink on hover. Joined controls share one 8px outline. Make the accent field the same height as its neighbours.
- **Segmented controls and active tools** use a sunken track, raised selection, 2px accent underline and 600-weight label. Reserve solid ink for the next action.
- **Switch** uses a 40×24px rounded track within a 44px row, 18px ink thumb on sunken when off, ground thumb on ink when on.
- **Choices** sit directly on the sheet. Remove the enclosing preset panel and individual shadows. Give each sample an 8px frame, 1px edge, and a reserved check slot. Selection gets a 2px accent edge and check. Leave every `.mp-pub` pixel alone.

### Themes

Use neutral graphite with one functional accent derived from the window’s sun. Danger and success are reserved for outcomes.

| Token | Light | Dark |
|---|---|---|
| Ground | `#F7F8F9` | `#17191C` |
| Sunken | `#ECEFF1` | `#101215` |
| Raised / field | `#FFFFFF` | `#24282D` |
| Press | `#DDE2E6` | `#343A40` |
| Ink | `#191D21` | `#F1F3F5` |
| Muted ink | `#505961` | `#B8C1CA` |
| Edge | `#717980` | `#919CA6` |
| Field edge | `#626B73` | `#A3ADB7` |
| Focus / accent | `#765000` | `#F3C45B` |
| Danger | `#A42132` | `#FF9DA6` |
| Success | `#17613F` | `#80D7AA` |

**Computed WCAG contrast**, each cell light / dark, in ratios to 1.

| Foreground | Ground | Sunken | Raised | Press |
|---|---:|---:|---:|---:|
| Ink | 15.94 / 15.83 | 14.68 / 16.87 | 16.95 / 13.33 | 12.99 / 10.34 |
| Muted | 6.71 / 9.66 | 6.18 / 10.29 | 7.14 / 8.13 | 5.47 / 6.31 |
| Accent | 6.77 / 10.78 | 6.23 / 11.49 | 7.20 / 9.08 | 5.52 / 7.04 |
| Danger | 6.95 / 8.91 | 6.40 / 9.49 | 7.39 / 7.50 | 5.66 / 5.82 |
| Success | 7.01 / 10.25 | 6.45 / 10.92 | 7.45 / 8.63 | 5.71 / 6.69 |

Minimum edge contrast is 3.39 / 4.11, field edge 4.16 / 5.05. Primary labels across all states stay above 10.6:1.

## 3. Directions rejected

**A more tactile Paper.** Better shadows and shallower gradients would preserve continuity, but still spend attention describing every object's material. The preset chooser would remain visually crowded.

**A literary desktop.** Fraunces headings, a dedicated reading serif and restrained editorial rules would suit a magazine. They would also impose a house style on a tool whose purpose is letting each writer establish their own.

**My strongest recommendation is to give the window exclusive ownership of the interface’s typographic personality.** Everything surrounding it should make writing, choosing and publishing easier to distinguish.

No files edited. Contrast was calculated from the proposed colours. The direction has not been rendered or device-tested.