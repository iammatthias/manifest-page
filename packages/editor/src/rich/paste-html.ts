/**
 * Clipboard HTML arrives full of style attributes and <style> blocks. Under the Studio CSP
 * (`style-src 'self'`) parsing them reports violations and blanks the CSSOM, which made
 * Google Docs' `<b style="font-weight:normal">` wrapper turn a whole paste bold. Before
 * ProseMirror parses the HTML, styles move to an inert data attribute that the schema's
 * parse rules read as text.
 */
export const STYLE_ATTRIBUTE = 'data-mp-style';

export function neutralizeStyles(html: string): string {
  return html
    .replace(/<style\b[\s\S]*?<\/style\s*>/gi, '')
    .replace(/(<[a-zA-Z][^>]*?\s)style(\s*=)/gi, `$1${STYLE_ATTRIBUTE}$2`);
}

/** The value of one declaration in an element's neutralized style, lower-cased. */
export function styleValue(element: HTMLElement, property: string): string {
  const declarations = element.getAttribute(STYLE_ATTRIBUTE) ?? '';
  const match = new RegExp(`(?:^|;)\\s*${property}\\s*:\\s*([^;]+)`, 'i').exec(declarations);
  return match?.[1]?.trim().toLowerCase() ?? '';
}
