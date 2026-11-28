# Study: writing tools and the editor's text input

Researched 2026-11-21. Makers' pages for the tools, three throwaway prototypes driven in headless Chromium at phone width, and measured bundle sizes. Nothing ran on WebKit or a real phone. Prototypes, scripts and screenshots are in the session scratchpad under `research/writing/`; three screenshots are in `factory/research/shots/`.

## Three families of writing tools

| Family | Tools | Trade |
| --- | --- | --- |
| Markdown markers visible, separate preview | iA Writer, StackEdit, HackMD, GitHub | Exact text, but the writer sees `**` and `#` |
| Markers hidden until the caret reaches them | Bear, Typora, Obsidian | Looks rendered. Text jumps as markers appear. Bear: "We wanted people to be able to use Markdown without even knowing it." |
| Rich text, Markdown typed as shortcuts | Linear, Apple Notes, Google Keep, Medium, Ghost | Looks finished while writing. Needs a document model that round-trips to Markdown without changing it |

On phones, iA Writer and Bear put formatting in a bar above the keyboard. No tool shows a split view on a phone.

## Measurements

| Option | Can it change what was typed | Phone input | Strict CSP | Size (gzip) |
| --- | --- | --- | --- | --- |
| Native text box with dimmed markers | No | The operating system's own | Passes | 19.9 KiB |
| CodeMirror 6, markers dimmed | No | Contenteditable, long history of mobile fixes, open issues | Needs a nonce or a shadow root | 100.8 KiB |
| CodeMirror 6, markers hidden until the caret | No | As above, plus a 24 px text jump when markers appear | Needs a nonce or a shadow root | About 101 KiB |
| Rich text on ProseMirror (the first build) | Yes: 6 of 47 fixtures changed their published HTML | Contenteditable, open iOS and Android issues | Passes | 108.6 KiB |

The 6-of-47 figure was measured on the first build's editor. The editor engine was rewritten on the same day to parse and write through the compiler's own syntax tree: for all 79 fixtures the published HTML after a rich round trip now equals the original, and blocks it cannot represent exactly stay as literal text.

On iOS Safari the keyboard covers the page instead of resizing it. A bar pinned above the keyboard needs `visualViewport` math, which lags on iOS (WebKit bug 218465). Text under 16 px in an input zooms the page on focus.

## The study's recommendation, and the decision

The study recommended a native text box with dimmed Markdown markers: it cannot change the text, the phone handles all input natively, and it is the smallest. Its own strongest counter-argument: writers who do not know Markdown see the syntax, and the text box can only use one font size, which rules out a large serif title and sized headings.

The owner's north star is a rich page: a large serif title, rendered headings, no visible syntax. So the decision is:

- **Writing mode is rich text** on the rewritten engine, with Markdown typed as shortcuts. The fidelity problem the study measured is closed by the engine rewrite and its corpus test.
- **Markdown mode is a native text box**, one step away in the mode menu. It is the exact-bytes path, the fallback when a phone's contenteditable misbehaves, and the screen-reader path.
- **Risk kept in view:** rich text on phones depends on contenteditable. ProseMirror has open iOS and Android input issues (#982, #1268, #1043). The owner's iPhone is the test. If Writing mode misbehaves there, Markdown mode becomes the phone default.

## Not verified

Everything on real iOS and Android: autocorrect, dictation, selection handles, undo, the keyboard bar's timing, and VoiceOver.
