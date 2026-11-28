import { FONT_URLS } from '../src/font-urls';
import type { FontSource } from '../src/fonts';

/** The bundled font files, read through the same URLs the browser build uses. */
export const diskFonts: FontSource = async (file) => new Uint8Array(await (await fetch(FONT_URLS[file.file]!)).arrayBuffer());
