/** What a textarea shows for `markdown`: browsers normalize CR and CRLF to LF. */
export function shownText(markdown: string): string {
  return markdown.replace(/\r\n?/g, '\n');
}

/** The offset in `original` of a position in its shown text. */
function originalOffset(original: string, shown: number): number {
  let offset = 0;
  for (let count = 0; count < shown && offset < original.length; count++) {
    offset += original[offset] === '\r' && original[offset + 1] === '\n' ? 2 : 1;
  }
  return offset;
}

/**
 * Applies a textarea edit to the original source, so bytes outside the edit stay as they were,
 * CRLF line endings included (MP-ARC-014). `before` is the shown text of `original`.
 */
export function applyShownEdit(original: string, before: string, after: string): string {
  if (!original.includes('\r')) return after;
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start++;
  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before[endBefore - 1] === after[endAfter - 1]) {
    endBefore--;
    endAfter--;
  }
  return original.slice(0, originalOffset(original, start)) + after.slice(start, endAfter) + original.slice(originalOffset(original, endBefore));
}

/** The shown-text offset of an offset into `original`, for selecting a source range in the textarea. */
export function shownOffset(original: string, offset: number): number {
  return shownText(original.slice(0, offset)).length;
}
