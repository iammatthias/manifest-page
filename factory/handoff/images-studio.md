# Wiring images into Studio's screens

The image engine and client are on `main` (commit 3699350). Studio's screens do not call them yet.

- `const images = new StudioImages(author, (message) => announce(message))` (`apps/web/src/studio/images.ts`).
- `const drafts = images.drafts(draftService(author))` replaces `draftService(author)`; its `load` calls `images.open(draftId)`.
- Workspace prop `assets={images.resolver}`.
- In `render.ts`, `renderEdition` and `renderCard` take `asset: images.renderAsset`.
- Insert: choose a file (`image/png,image/jpeg,image/webp,image/heic,.heic`); `const target = await images.targetFor(title, markdown, linkBefore)`; `const p = await images.addImage(file, { targetBytes: target, onProgress })`; if `p` is `ready` return `images.inserted(p.image)`, else announce `p.message`. States: `reading`, `optimizing`, `ready`, `failed`.
- Rich editor: `imageFiles(onImageFiles)` before `richPlugins(...)`, with prop `onImageFiles(files) => Promise<(InsertedImage | null)[]>` for drag and drop and paste.
- Size: `images.fit(title, markdown, linkBefore)` returns `{ kind: 'link' | 'file', ... }`.
- Remove: `images.removeImage(markdown, hash)`. Replace: `images.replaceImage(markdown, hash, file)`. On unmount: `images.dispose()`.
- Preview compiles with the draft's saved assets: flush the save before opening Preview.
- Strings are in `IMAGE_TEXT`, refusals in `packages/adapters-browser/src/media/types.ts` `REFUSALS`, and the editor exports `DESCRIBE`. Cut them per design rule 9.

Known gaps: the client's save wrapper, drag and drop, paste and the HEIC route have never run in a browser; `tests/e2e/images.ts` adds the image through the bridge and should move to the screen; cancelling an optimization cannot be reached; there is no crop; one 16 KB image fits a link and two never do; the source limit is 20 megapixels, below what recent iPhones shoot by default.
