// The editor's reading Worker, bundled from Studio so it gets Studio's Worker build (the entity
// decoder without the DOM; see astro.config.ts). It reads large drafts, imports and pastes off the
// page thread.
import '@manifest/editor/analysis-worker';
