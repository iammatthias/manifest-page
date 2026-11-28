/**
 * A small document model with two writers, so a generated page has an HTML and a Markdown
 * representation made from the same blocks. Every string is escaped by the writer; nothing a
 * schema or fixture contains becomes markup.
 */
export type Inline = string | { code: string } | { link: string; href: string } | { strong: string };
export type Line = Inline | readonly Inline[];

export type Block =
  | { kind: 'heading'; level: 2 | 3; text: string; id?: string }
  | { kind: 'paragraph'; text: Line }
  | { kind: 'list'; items: readonly Line[] }
  | { kind: 'table'; head: readonly string[]; rows: readonly (readonly Line[])[] }
  | { kind: 'code'; language: string; text: string };

const parts = (line: Line): readonly Inline[] => (typeof line === 'string' || !Array.isArray(line) ? [line as Inline] : (line as readonly Inline[]));

const escapeHtml = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const escapeMarkdown = (text: string) => text.replace(/([\\`*_[\]<>|])/g, '\\$1');

function inlineHtml(line: Line): string {
  return parts(line)
    .map((part) =>
      typeof part === 'string'
        ? escapeHtml(part)
        : 'code' in part
          ? `<code>${escapeHtml(part.code)}</code>`
          : 'strong' in part
            ? `<strong>${escapeHtml(part.strong)}</strong>`
            : `<a href="${escapeHtml(part.href)}">${escapeHtml(part.link)}</a>`,
    )
    .join('');
}

function inlineMarkdown(line: Line): string {
  return parts(line)
    .map((part) => {
      if (typeof part === 'string') return escapeMarkdown(part);
      if ('code' in part) return part.code.includes('`') ? `\`\` ${part.code} \`\`` : `\`${part.code}\``;
      if ('strong' in part) return `**${escapeMarkdown(part.strong)}**`;
      return `[${escapeMarkdown(part.link)}](${part.href})`;
    })
    .join('');
}

export function toHtml(blocks: readonly Block[]): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case 'heading':
          return `<h${block.level}${block.id ? ` id="${escapeHtml(block.id)}"` : ''}>${escapeHtml(block.text)}</h${block.level}>`;
        case 'paragraph':
          return `<p>${inlineHtml(block.text)}</p>`;
        case 'list':
          return `<ul>${block.items.map((item) => `<li>${inlineHtml(item)}</li>`).join('')}</ul>`;
        case 'table':
          return `<table><thead><tr>${block.head.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${block.rows
            .map((row) => `<tr>${row.map((cell) => `<td>${inlineHtml(cell)}</td>`).join('')}</tr>`)
            .join('')}</tbody></table>`;
        case 'code':
          return `<pre><code>${escapeHtml(block.text)}</code></pre>`;
      }
    })
    .join('\n');
}

export function toMarkdown(blocks: readonly Block[]): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case 'heading':
          return `${'#'.repeat(block.level)} ${block.text}`;
        case 'paragraph':
          return inlineMarkdown(block.text);
        case 'list':
          return block.items.map((item) => `- ${inlineMarkdown(item)}`).join('\n');
        case 'table':
          return [`| ${block.head.join(' | ')} |`, `| ${block.head.map(() => '---').join(' | ')} |`, ...block.rows.map((row) => `| ${row.map((cell) => inlineMarkdown(cell).replace(/\n/g, ' ')).join(' | ')} |`)].join('\n');
        case 'code':
          return `\`\`\`${block.language}\n${block.text}\n\`\`\``;
      }
    })
    .join('\n\n');
}
