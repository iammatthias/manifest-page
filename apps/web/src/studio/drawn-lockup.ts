/**
 * Every Studio page arrives with its lockup drawn (StudioPage.astro). Those nodes are kept before the first
 * screen replaces them, so the words' outlines are in the page once and not in the script. write.ts imports
 * this itself: the header loads with home, which on a draft's address is after the page's nodes are gone.
 */
export const DRAWN_LOCKUP: readonly Node[] = [...(document.querySelector('.mp-lockup')?.childNodes ?? [])];
