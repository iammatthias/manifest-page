# Round 2 · E — Proof, revised

**Build on B. Ranking: B, D, C, A.** B has the best typography, D the best hierarchy of controls, C the clearest sense of identity, A the least reason to change.

## 1. The four drawings

### A · Plain

- **Type.** The sans-serif sheet title is an improvement. But look at *Publish an issue* in Docs and *Last boat* in Writing. Fraunces still makes the application sound like the publication. The writing itself is virtually unchanged.
- **Controls.** Losing the gradients helps enormously. The floating Writing bar is handsome. On Studio home, however, the wordmark, navigation and footer all look like enormous secondary buttons. The states strip confirms that resemblance.
- **Themes.** The charcoal dark is excellent. Light retains just enough warmth to make the cream publication preview feel related to the application. I'd prefer a clearer distinction.

A is a good maintenance release of language 4.

### B · Plate

- **Type.** Instrument Sans wins. Look at the shape and density of *Publish an issue*, then the numbered instructions below. It has character without borrowing the publication's voice. Studio even fits another word of draft preview. Writing remains too tightly led.
- **Controls.** The nested corners on Writing are particularly convincing. The primary belongs inside its bar. Settings still has three layers of containment around the presets. The black selected segment in the states strip carries precisely the emphasis of Publish.
- **Themes.** The dark scheme has the best surface ordering. Drafts sit slightly above the ground, tools above drafts. The white light ground makes the writing page rather stark, and the outlined header boxes conspicuous.

### C · Daylight

- **Type.** Figtree feels inviting, particularly in Settings. At paragraph length its generous, rounded forms become tiring to my eye. In Docs the first instruction starts considerably farther down than B's.
- **Controls.** The gold pencil is the quickest thing to find across all five Studio screens. Gold also makes the dark publish sheet exceptionally clear. But the grey lozenges around the wordmark and footer are surprisingly heavy. The checked switch in the states strip appears to have swallowed its thumb.
- **Themes.** The blue-black gives the window a lovely setting. The light primary's measured 2:1 boundary is a real weakness. More fundamentally, gold makes Publish the protagonist throughout a writing session.

### D · Proof

- **Type.** I overcorrected. The 32px system title dominates Docs, and the bold draft names make Studio feel heavier than B. The 1280 dark writing comparison vindicates the extra leading, although 18/30 costs considerable space on mobile.
- **Controls.** The bare Studio header lets the window breathe. Settings is the decisive win. Removing the preset tray makes the samples immediately intelligible. My insistence on strong outlines everywhere was excessive. Look at the dark publish sheet's perimeter, Cancel and Expires.
- **Themes.** Graphite works beautifully around the cream preview. The recessed dark draft rows look like holes beside B's raised rows.

**Where D differs from my proposal.** The checked switch has a nearly invisible light thumb on a light track. I specified an ink track. Delete lacks its warning icon, pressed text actions stay black, and the fine-pointer formatting tools retain their inherited narrow spacing. The toolbar still covers prose, though a screenshot cannot establish whether it covers the caret. The oversized title and excessive borders are my mistakes.

## 2. Why B

The strongest objection is that B could be any competent productivity app, and costs 29 kB to get there. I think the drawings settle the font question. D demonstrates exactly what the free alternative buys. B's distinction survives paragraphs, menus and headings. Give its typography D's unframed window and selective gold, and the product has an identity of its own.

## 3. E · Shipping rules

Start with B. The following supersedes its rules. Preserve the original lockup and every publication preview unchanged.

### Type

Self-host Instrument Sans Variable, Latin, 400–600, with `system-ui, sans-serif` fallback.

| Role | Size/line px | Weight |
|---|---:|---:|
| Metadata, hints | 13/18 | 400 |
| Labels, sections | 14/20 | 600 |
| Navigation, commands | 15/20 | 500 |
| App copy, menus, inputs | 16/24 | 400 |
| Draft names | 16/22 | 600 |
| Primary commands | 15/20 | 600 |
| Writing, Docs | 18/30 | 400 |
| Sheet titles, H2 | 22/28 | 600 |
| Page, draft titles | 28/34 | 600 |

Track titles −0.02em, headings −0.01em, everything else normally. Prose measures 65ch maximum, paragraphs 18px apart.

### Palette

Values are light / dark.

| Token | Light | Dark |
|---|---|---|
| Ground | `#F7F8F9` | `#101214` |
| Panel | `#ECEFF1` | `#181B1E` |
| Raised | `#FFFFFF` | `#1D2024` |
| Hover | `#ECEFF1` | `#282C31` |
| Press | `#DDE2E6` | `#343A40` |
| Ink | `#191D21` | `#F1F3F5` |
| Muted | `#505961` | `#B8C1CA` |
| Edge | `#717980` | `#919CA6` |
| Field | `#FFFFFF` | `#0B0C0E` |
| Field edge | `#626B73` | `#A3ADB7` |
| Accent | `#765000` | `#F3C45B` |

Keep B's danger and success for semantic feedback.

### Controls

**8px corners**, 44px minimum targets, 14px horizontal padding. Menus, sheets and floating bars take 12px corners.

- **Primary.** One per active surface. Ink fill, ground label, no border. Hover `#343A40 / #D9DFE4`, press `#080B0E / #C1CBD3`. Same inside bars.
- **Secondary.** Raised, 1px edge. Hover and press use their named fills, press adds ink border. Delete uses danger text and icon, danger border on press.
- **Text.** Ink, 1px underline, 2px on hover, accent on press. Icons start clear and take hover/press fills.
- **Focus.** 2px accent outline, 2px clearance. Disabled uses panel, muted label, dashed edge, no feedback. Disabled links lose underline. Busy retains width.
- **Bars.** Fit contents, 52px high, 4px padding. Transparent ordinary header and footer. Floating bars retain B's surface, hairline and shadow. Reserve caret clearance. Move overflow tools into More.
- **Fields.** 44px, 1px field edge, ink on hover, full focus ring. Joined fields share one outline.
- **Selection.** Adopt D's preset frames, checkmarks and tray removal. Raised active segments and tools on panel with 2px accent underline. Switch 40×24, 18px ink thumb on panel off, ground thumb on ink on.

Gold belongs exclusively to the original sun, focus, selection and pressed text links. **Ink carries action.** The window gets to remain the most memorable thing in the room.

No files edited. E is a specification, still awaiting rendering.