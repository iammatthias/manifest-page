# Round 3 · E — Final review

**Ship E with corrections.** The writing page settles the typography question. Settings settles the treatment of surfaces. The states strip is where E still falls short.

## 1. Defects, most serious first

1. **The primary has no pressed state.** Sign and publish returns to its resting colour in both schemes. Publish inside the bar gets this right. Give both the same pressed fill, `#4A5158 / #C1CBD3`. This is a blocker.

2. **The chosen segment nearly disappears in dark.** Hovering Sheet actually makes it lighter than the selected Pages. Give the selected segment `#343A40` in dark, a 1px `#737B83` edge and weight 600. Keep unchecked hover darker at `#282C31`. Use weight 600 in light too. Selection must survive hovering its neighbour.

3. **Disabled segments look enabled.** Both columns are effectively identical to rest. Give the entire disabled group 55% opacity, retain the selected position and suppress hover and press. The disabled joined field has the opposite problem, three nested outlines. Give the group one dashed perimeter and remove both internal outlines.

4. **The off switch loses its thumb.** White on white in light, charcoal on near-black in dark. Give the off thumb the muted ink colour. Keep the existing checked switch, which is excellent. Add a visible hover edge and widen the thumb from 18 to 22px on press, anchored to its current end.

5. **The formatting bar obscures writing.** Especially obvious at 1280, where it bisects a sentence. Reserve the bar’s height plus 16px and the safe-area inset below the caret. Verify scrolling and keyboard navigation with the last line selected. The screenshots establish occlusion, but cannot establish caret behaviour.

6. **The dark Cancel boundary is too faint on the sheet.** Its fill equals its surroundings. Give secondary controls on raised surfaces a 1px white-at-28% edge in dark. Leave the sheet perimeter alone. D demonstrates the cost of strengthening both.

7. **Studio’s draft excerpt runs into its timestamp.** At 390, “We … Today” reads like a single damaged sentence. Give the date its own right-aligned column with a 12px minimum gap. Below 360, drop the excerpt before truncating the date.

8. **The publication heading has three competing left edges.** Drafts starts at 36px, the publication mark at 33px and New publication at 20px. Set the publication strip’s inset to 16px and align New publication with the row text at 36px. Keep its full hit area.

9. **Preset labels look accidentally aligned.** Paper is pulled left by its check while Newsprint is centred. Centre every label independently and position the check absolutely, 10px from the leading edge. Align Preset with Layout and Type at the sheet’s 24px inset.

10. **Text hover and press are indistinguishable.** Keep the 2px hover underline. On press, add a subtle ink tint behind the action. Delete also needs a danger-coloured pressed edge.

11. **The phone header feels slightly disconnected from Drafts.** The transparent treatment wins decisively, but removing its boxes exposes roughly 65px of empty space below the pencil. Reduce the gap by 16px. Preserve the 44px targets and unframed lockup. Ordinary headers should scroll away with their content.

12. **Docs headings barely separate from bold instructions.** Start and Write a draft look like standalone bold paragraphs. Use the existing 22px/600 heading role, with 32px above and 12px below.

## 2. Your six differences

| Difference | Verdict |
|---|---|
| 10/14px corners | **Agree.** The nested geometry looks particularly good in Writing. |
| Five sizes plus 16px fields | **Agree.** The 13/500 labels are sufficient. D’s labels compete with their values. |
| Doubled ink field focus | **Agree.** Clearly visible in both schemes, especially dark. Respect the owner’s decision. |
| Hairline secondaries | **Agree.** Strengthen them locally where raised meets raised. |
| No gold selected underline | **Disagree with elevation alone. Blocker as drawn.** I withdraw the demand for gold if the stronger neutral selection above works. |
| 1.6 writing leading | **Agree.** E is easier to follow than B and recovers useful space from D. |

## 3. Protecting the identity

The greatest generic SaaS risk is Studio’s stack of identical rounded grey rectangles. The publication strip is what rescues it.

**Make the publication’s own lockup the section heading, without the full-width tinted container.** Keep its arch, sun, type and colour, with the settings control opposite. Let the issues sit underneath. That makes Studio feel like a collection of publications and gives the arch the distinction currently being supplied by another rounded box.

## 4. Verdict

**E, revised.** Fix primary feedback and selection before implementation freezes. Keep Instrument Sans, graphite, the unboxed header, restrained gold and the existing publication rendering. No sixth direction.

No files edited. Review based on the supplied drawings and source rules.