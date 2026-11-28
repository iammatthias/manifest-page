import { parseMarkdown } from './parse';
import { serializeMarkdown } from './serialize';

// The rich editor's Markdown boundary. Parsing reads the publishing compiler's own mdast
// (`mdast-util-from-markdown`), and serializing writes mdast back through
// `mdast-util-to-markdown`, so Write mode and publishing share one engine (MP-ARC-013).
export { parseMarkdown, parseWithSpans, type ParsedMarkdown, type SourceSpan } from './parse';
export { serializeMarkdown } from './serialize';
export { ANALYSIS_DEADLINE_MS, inlineAnalysis, isPrepared, prepareSource, workerAnalysis } from './analysis';

/** The normalized form of a Markdown source, as a rich edit would write it. */
export function normalizeMarkdown(markdown: string): string {
  return serializeMarkdown(parseMarkdown(markdown));
}
