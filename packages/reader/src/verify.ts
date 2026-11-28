/**
 * Verification without the page: for a host that checks an edition and draws it itself (the print
 * page). Importing this instead of the package index keeps the reading page's layer out of its bundle.
 */
export { verifySource, settle, type ReaderState, type Session, type VerifyOptions } from './state';
export { type ReaderSource } from './source';
export { expiredLine } from './page/messages';
export { heldEdition, type HeldEdition, type Opened } from './opened';
