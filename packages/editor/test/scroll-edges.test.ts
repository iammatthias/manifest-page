// ProseMirror's scroll margins from the rows the floating controls leave clear. ProseMirror measures the
// caret from the layout viewport against a window from 0 to the visual viewport's height, so a visual
// viewport that iOS has panned needs the pan added at the top and taken off at the bottom.
import { expect, test } from 'bun:test';
import { scrollEdgesFor } from '../src/components/dom';

/** The rows of the layout viewport where ProseMirror leaves the caret alone, for these margins. */
const allowed = (edges: { top: number; bottom: number }, height: number) => ({ top: edges.top, bottom: height - edges.bottom });

test('keyboard closed: the corners above and the pill below', () => {
  expect(scrollEdgesFor({ top: 70, bottom: 776 }, { offsetTop: 0, height: 844 })).toEqual({ top: 70, bottom: 68 });
});

test('keyboard open with the pill under the corners: text runs to the keyboard', () => {
  expect(scrollEdgesFor({ top: 122, bottom: 508 }, { offsetTop: 0, height: 508 })).toEqual({ top: 122, bottom: 5 });
});

test('a panned visual viewport: the caret is kept in the rows that show, not the rows of the layout viewport', () => {
  // Panned 113 px, the clear rows 122 to 508 of the visual viewport are rows 235 to 621 of the layout viewport.
  const edges = scrollEdgesFor({ top: 122, bottom: 508 }, { offsetTop: 113, height: 508 });
  expect(allowed(edges, 508)).toEqual({ top: 235, bottom: 616 });
});

test('with nothing floating, the caret still keeps a little room from the edges', () => {
  expect(scrollEdgesFor({ top: 0, bottom: 900 }, { offsetTop: 0, height: 900 })).toEqual({ top: 5, bottom: 5 });
});
