# Editor direction

The owner chose the layout of the canvas editor in `editor-layout-reference.png` as the model for the Studio writing surface (2026-11-21). The controls differ from ours. The layout pattern is what carries over. Use manifest.page brand tokens and our own icons and wording, not that product's.

## The pattern

- **Canvas.** The whole viewport is a quiet neutral ground with no header bar, sidebar or footer.
- **Page, not a card.** The owner corrected this on 2026-11-21: "the editor should be pristine, themes only apply to preview and the live site." Write mode and Markdown source mode carry no publication theme, no coloured card, no accent band and no card edge. The writer's text sits directly on the brand ground in a centred column. A themed card under the controls is what the owner called a "post it note under the controls".
- **Preview is themed.** Preview is the only place in Studio that shows the publication's palette, typeface, layout and accent, exactly as the reader page will.
- **Sheet label.** A small muted title sits above the sheet's top-left corner. Small sheet actions sit above its top-right corner.
- **Floating pills.** Every control lives in a rounded floating pill with a light border and soft shadow. Pills sit over the canvas at fixed corners and never push the sheet.
  - Top left: where you are (publication and draft switcher, and a toggle between one draft and the grid of all drafts).
  - Top right: what you do with the page (Write, Source and Preview modes, publication settings, and Review and publish).
  - Bottom center: the tools for the current mode. In Write mode these are the formatting controls.
- **Icons first.** Tools are icon buttons with accessible names and tooltips. The active tool has a tinted background. One text button is allowed per pill for the primary action.
- **Calm.** No dashboards, statistics or empty cards. Save status is a small text state near the sheet label.

## Mapping to the spec

| Reference | Studio |
| --- | --- |
| Page switcher pill | Publication and draft switcher, all-drafts grid toggle |
| Play, settings, zoom pill | Write, Source, Preview; publication settings; Review and publish |
| Bottom tool pill | Block type, bold, italic, quote, lists, code, link, image, undo, redo (MP-EDT-004) |
| Title above the sheet | Save state inside the top-left pill. No label row |
| Expand and download above the sheet | Focus mode and export draft |

On narrow screens the pills stay, the sheet fills the width, and Write, Source, Preview and Publish remain reachable at all times (MP-A11Y-005).
