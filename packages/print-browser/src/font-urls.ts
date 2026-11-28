/**
 * Same-origin addresses of the bundled font files, written by fonts/build.ts. Each is a literal
 * `new URL(..., import.meta.url)`, so the bundler emits the file as a hashed first-party asset;
 * in Bun the same call gives a file URL that `fetch` reads from disk.
 */
export const FONT_URLS: Readonly<Record<string, URL>> = {
  'NotoSerif-Regular.ttf': new URL('../fonts/files/NotoSerif-Regular.ttf', import.meta.url),
  'NotoSans-Regular.ttf': new URL('../fonts/files/NotoSans-Regular.ttf', import.meta.url),
  'NotoSerif-Italic.ttf': new URL('../fonts/files/NotoSerif-Italic.ttf', import.meta.url),
  'NotoSans-Italic.ttf': new URL('../fonts/files/NotoSans-Italic.ttf', import.meta.url),
  'NotoSerif-Bold.ttf': new URL('../fonts/files/NotoSerif-Bold.ttf', import.meta.url),
  'NotoSans-Bold.ttf': new URL('../fonts/files/NotoSans-Bold.ttf', import.meta.url),
  'NotoSerif-BoldItalic.ttf': new URL('../fonts/files/NotoSerif-BoldItalic.ttf', import.meta.url),
  'NotoSans-BoldItalic.ttf': new URL('../fonts/files/NotoSans-BoldItalic.ttf', import.meta.url),
  'NotoSansMono-Regular.ttf': new URL('../fonts/files/NotoSansMono-Regular.ttf', import.meta.url),
  'NotoSansHebrew-Regular.ttf': new URL('../fonts/files/NotoSansHebrew-Regular.ttf', import.meta.url),
  'NotoNaskhArabic-Regular.ttf': new URL('../fonts/files/NotoNaskhArabic-Regular.ttf', import.meta.url),
  'NotoSansCJKsc-Regular-subset.otf': new URL('../fonts/files/NotoSansCJKsc-Regular-subset.otf', import.meta.url),
};
