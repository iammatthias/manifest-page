// The Worker that reads Markdown off the page thread. The host constructs it from this module
// (see workerAnalysis); it answers one source with one AnalysisOutcome, sent in parts.
import { analyzeSource, postInParts } from './analysis';

self.addEventListener('message', (event: MessageEvent<string>) => {
  postInParts(analyzeSource(event.data), (part) => self.postMessage(part));
});
