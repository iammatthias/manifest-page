// Where Studio's header and footer point: the reader's origin, which the page's markup carries.
export const readerOrigin = (): string => document.querySelector<HTMLElement>('[data-studio]')?.dataset['readerOrigin'] ?? '';
export const readerHome = (): string => `${readerOrigin()}/`;
