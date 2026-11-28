/** A small element builder for the reader's own page. Text always becomes a text node. */
export type Child = Node | string | null | undefined | false;
export type Attributes = Record<string, string | number | boolean | null | undefined>;

export type Build = <K extends keyof HTMLElementTagNameMap>(tag: K, attributes?: Attributes, ...children: Child[]) => HTMLElementTagNameMap[K];

export function builder(doc: Document): Build {
  return (tag, attributes = {}, ...children) => {
    const element = doc.createElement(tag);
    for (const [name, value] of Object.entries(attributes)) {
      if (value === null || value === undefined || value === false) continue;
      element.setAttribute(name, value === true ? '' : String(value));
    }
    for (const child of children) {
      if (child === null || child === undefined || child === false) continue;
      element.appendChild(typeof child === 'string' ? doc.createTextNode(child) : child);
    }
    return element;
  };
}

/** How dates are shown: the reader's own locale and time zone unless the host fixes them (tests). */
export type DateFormat = { locale?: string; timeZone?: string };

/**
 * "21 November 2026" for a protocol timestamp, in the reader's time zone and locale, so an edition
 * published on a local evening shows that evening's date. An unparsable timestamp shows its day as written.
 */
export function formatDate(timestamp: string, format: DateFormat = {}): string {
  const instant = new Date(timestamp);
  if (Number.isNaN(instant.getTime())) return timestamp.slice(0, 10);
  return new Intl.DateTimeFormat(format.locale, { dateStyle: 'long', ...(format.timeZone ? { timeZone: format.timeZone } : {}) }).format(instant);
}

/** The exact instant in UTC, for Details: "2026-11-21 22:14:05 UTC". */
export function utcInstant(timestamp: string): string {
  const instant = new Date(timestamp);
  if (Number.isNaN(instant.getTime())) return timestamp;
  return `${instant.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

/** A `<time>` element with the machine-readable instant and the local date. */
export function timeElement(h: Build, timestamp: string, format: DateFormat): HTMLTimeElement {
  return h('time', { datetime: timestamp }, formatDate(timestamp, format));
}

/** Studio's name for a publication nobody named. A public page never shows it. */
export const DEFAULT_PUBLICATION_TITLE = 'Untitled publication';

/** The publication's own name, or null when it has none worth showing. */
export function publicationName(title: string | undefined | null): string | null {
  const name = title?.replace(/\s+/g, ' ').trim() ?? '';
  return name === '' || name === DEFAULT_PUBLICATION_TITLE ? null : name;
}
