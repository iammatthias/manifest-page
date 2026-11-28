import type { Nodes } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { Fragment, type Node, Slice } from 'prosemirror-model';
import type { AnalysisService, ConversionService, DroppedContent, HtmlConversion, InsertedImage, SourceRange } from '../services';
import { prepareSource } from './analysis';
import { parseMarkdown } from './parse';
import { schema } from './schema';
import { compilerDiagnostics, findUnsupportedSyntax, type UnsupportedSyntax } from './unsupported';

/** What a paste or an import changed, for the writer to read before going on. */
export interface ConversionSummary {
  dropped: readonly DroppedContent[];
  /** Images that point off this device: each needs a local copy before publishing. */
  remoteImages: number;
}

/** Images the compiler cannot use because they are not local assets. */
export function remoteImages(markdown: string): number {
  return compilerDiagnostics(markdown).filter((diagnostic) => diagnostic.code === 'unresolved-media').length;
}

/**
 * Pasted HTML as a slice of the rich document, through the host's `htmlToMarkdown` and the
 * same parser as every other Markdown (MP-EDT-006). Scripts, styles, event attributes and embeds
 * never reach the document; the converter reports what it dropped.
 */
export function pasteFromHtml(html: string, conversions: ConversionService): { slice: Slice; summary: ConversionSummary } {
  return pasteFromConversion(conversions.htmlToMarkdown(html));
}

/** A converter's Markdown as a slice to paste, once converted (see pasteFromHtml). */
export function pasteFromConversion({ markdown, dropped }: HtmlConversion): { slice: Slice; summary: ConversionSummary } {
  const { fragment, discarded } = withoutRemoteImages(parseMarkdown(markdown).content);
  return { slice: Slice.maxOpen(fragment), summary: { dropped: withRemoteMedia(dropped, discarded), remoteImages: 0 } };
}

/**
 * Pasted content without images that are not local assets (MP-CNT-002: remote media is
 * discarded during HTML paste). A remote or `data:` reference never reaches the document, so
 * nothing can fetch or decode it later. Returns the count for the paste summary.
 */
export function withoutRemoteImages(fragment: Fragment): { fragment: Fragment; discarded: number } {
  let discarded = 0;
  const clean = (content: Fragment): Fragment => {
    const kept: Node[] = [];
    content.forEach((node) => {
      if (node.type === schema.nodes.image && !String(node.attrs['src']).startsWith('asset:')) return void discarded++;
      kept.push(node.isLeaf ? node : node.copy(clean(node.content)));
    });
    return Fragment.fromArray(kept);
  };
  const result = clean(fragment);
  return { fragment: result, discarded };
}

/** Adds discarded images to a converter's report, as remote media. */
export function withRemoteMedia(dropped: readonly DroppedContent[], images: number): DroppedContent[] {
  if (images === 0) return [...dropped];
  const existing = dropped.find((item) => item.kind === 'remote-media');
  return existing
    ? dropped.map((item) => (item === existing ? { kind: 'remote-media', count: item.count + images } : item))
    : [...dropped, { kind: 'remote-media', count: images }];
}

/** Pasted plain text, read as Markdown through the same parser, so `# Title` or `- item` arrives formatted. */
export function pasteFromMarkdown(markdown: string): { slice: Slice; summary: ConversionSummary } {
  const doc = parseMarkdown(markdown);
  // One paragraph joins the text around the caret; anything with blocks arrives as those blocks.
  const inline = doc.childCount === 1 && doc.firstChild!.type.name === 'paragraph';
  // Remote and data: images never reach the document, as with pasted HTML (MP-CNT-002).
  const { fragment, discarded } = withoutRemoteImages(doc.content);
  return { slice: inline ? Slice.maxOpen(fragment) : new Slice(fragment, 0, 0), summary: { dropped: withRemoteMedia([], discarded), remoteImages: 0 } };
}

/** A Markdown file the writer chose to import, as a new draft, with what Write mode cannot show. */
export interface MarkdownImport {
  title: string;
  markdown: string;
  findings: readonly UnsupportedSyntax[];
  remoteImages: number;
}

/**
 * Reads an imported Markdown file. The source is kept byte for byte (a leading byte order mark
 * aside); findings are listed before any conversion, and the draft opens in Markdown source when
 * there are any. The title is the first heading, or the file name without its extension.
 */
export function readMarkdownImport(text: string, fileName: string): MarkdownImport {
  const markdown = text.replace(/^﻿/, '');
  const heading = /^#{1,6}[ \t]+(.+?)[ \t#]*$/m.exec(markdown)?.[1];
  const title = (heading ?? fileName.replace(/\.(md|markdown|txt)$/i, '')).trim().slice(0, 200);
  return { title, markdown, findings: findUnsupportedSyntax(markdown), remoteImages: remoteImages(markdown) };
}

/**
 * readMarkdownImport for a file that may be large: the source is read off the page thread
 * first, so the findings and the draft's first parse are ready. Rejects when `signal` aborts.
 */
export async function readMarkdownImportOffPage(text: string, fileName: string, analysis: AnalysisService, signal: AbortSignal): Promise<MarkdownImport> {
  await prepareSource(text.replace(/^\uFEFF/, ''), analysis, signal);
  return readMarkdownImport(text, fileName);
}

/** The alt text of the first image in a piece of Markdown, as the parser reads it. */
function altOf(markdown: string): string {
  let alt = '';
  const visit = (node: Nodes): boolean => {
    if (node.type === 'image' || node.type === 'imageReference') return ((alt = node.alt ?? ''), true);
    return 'children' in node && node.children.some(visit);
  };
  visit(fromMarkdown(markdown));
  return alt;
}

/** Points the image a finding names at a local copy, keeping its alt text unless the copy has one. */
export function replaceImage(markdown: string, range: SourceRange, image: InsertedImage): string {
  const alt = image.alt || altOf(markdown.slice(range.from, range.to));
  return `${markdown.slice(0, range.from)}![${alt.replace(/[[\]\\]/g, '\\$&')}](${image.src})${markdown.slice(range.to)}`;
}

const NOUNS: Record<DroppedContent['kind'], [string, string]> = {
  'active-content': ['script or embed', 'scripts or embeds'],
  'form-control': ['form control', 'form controls'],
  'remote-media': ['remote image or video', 'remote images or videos'],
  'unsafe-link': ['unsafe link', 'unsafe links'],
  'table-layout': ['table layout', 'table layouts'],
};

const count = (n: number, [one, many]: [string, string]) => `${n} ${n === 1 ? one : many}`;

/** The announcement after a paste: what was removed, and which images need a local copy. */
export function pasteMessage(summary: ConversionSummary): string {
  const removed = summary.dropped.filter((item) => item.count > 0).map((item) => count(item.count, NOUNS[item.kind]));
  const parts = ['Pasted.'];
  if (removed.length > 0) parts.push(`Removed ${removed.length > 1 ? `${removed.slice(0, -1).join(', ')} and ${removed.at(-1)}` : removed[0]}.`);
  if (summary.remoteImages > 0) parts.push(`${count(summary.remoteImages, ['image is', 'images are'])} not on this device. Import a local copy from Preview.`);
  return parts.join(' ');
}
