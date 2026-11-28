// In-memory stand-ins for the host's services, for the harness only.
import { DOMParser as PMDOMParser } from 'prosemirror-model';
import { isAllowedHref, schema } from '../src/markdown/schema';
import { serializeMarkdown } from '../src/markdown/serialize';
import { compileForPreview } from '../src/preview/compile';
import { neutralizeStyles } from '../src/rich/paste-html';
import type {
  AssetResolver,
  CompileResult,
  ConversionService,
  DroppedKind,
  Draft,
  DraftContent,
  DraftId,
  DraftService,
  DraftSummary,
  PreviewService,
  Revision,
  SaveResult,
} from '../src/services';

/** The one local image the harness has, as an asset hash. */
export const HILLS = 'fhgFGdjrjwy2nZLh5fFqNsvBV7qaaQF9bMQWMLBvIz0';

export const SAMPLE = `Some mornings the valley is a sheet of paper. The fog has not decided what to be yet, and neither have we.

## What we planted

We put in **three rows of beans**, a stubborn line of *sunflowers*, and one experimental \`tomato\` that nobody agreed to.

- Beans along the north fence
- Sunflowers where the light lands last
  1. Water at dawn
  2. Talk to them, quietly

> The garden keeps the only honest calendar in town.

![Rolling hills under a low sun](asset:${HILLS})

### Notes for next year

Read the [almanac](https://example.com/almanac) before the first frost, not after.

---

\`\`\`
plant(beans, { rows: 3 })
\`\`\`
`;

const IMPORTED = `# Imported from elsewhere

This draft came from another tool. It has a <mark>highlight</mark> and a table:

| Crop | Rows |
|------|------|
| Beans | 3 |

- [x] Order seeds
- [ ] Fix the gate

~~Old plan~~ New plan.[^1]

[^1]: Decided at the spring meeting.
`;

export class MemoryDrafts implements DraftService {
  private drafts = new Map<DraftId, Draft>();
  private next = 1;
  /** Set true to make saves fail, to see the failed state. */
  failing = false;

  constructor() {
    this.seed('Field notes from the valley', SAMPLE);
    this.seed('Imported notes', IMPORTED);
    this.seed('', '');
  }

  private seed(title: string, markdown: string): Draft {
    const draft: Draft = { id: `draft-${this.next++}` as DraftId, title, markdown, revision: 1 as Revision };
    this.drafts.set(draft.id, draft);
    return draft;
  }

  async load(id: DraftId): Promise<Draft> {
    const draft = this.drafts.get(id);
    if (!draft) throw new Error('No such draft');
    return { ...draft };
  }

  async save(id: DraftId, content: DraftContent, expected: Revision): Promise<SaveResult> {
    await new Promise((resolve) => setTimeout(resolve, 120));
    const stored = this.drafts.get(id);
    if (!stored) return { kind: 'failed', message: 'The draft no longer exists' };
    if (this.failing) return { kind: 'failed', message: 'Storage is unavailable' };
    if (stored.revision !== expected) return { kind: 'conflict', current: { ...stored } };
    const saved = { ...stored, ...content, revision: (stored.revision + 1) as Revision };
    this.drafts.set(id, saved);
    return { kind: 'saved', revision: saved.revision };
  }

  /** Simulates another tab saving this draft. */
  touch(id: DraftId, markdown: string): void {
    const stored = this.drafts.get(id);
    if (stored) this.drafts.set(id, { ...stored, markdown, revision: (stored.revision + 1) as Revision });
  }

  async create(content: DraftContent): Promise<Draft> {
    return this.seed(content.title, content.markdown);
  }

  async list(): Promise<DraftSummary[]> {
    return [...this.drafts.values()].map((draft) => ({
      id: draft.id,
      title: draft.title,
      excerpt: draft.markdown.replace(/[#>*_`\-[\]()!|~]/g, '').replace(/\s+/g, ' ').trim().slice(0, 140),
    }));
  }
}

/** Preview with the publishing compiler in this thread; the host runs the same in a Worker. */
export const fakePreview: PreviewService = {
  async compile(markdown: string): Promise<CompileResult> {
    return compileForPreview(markdown, [HILLS]);
  },
};

/** Draws a small hill picture into a Blob URL, standing in for a verified local asset. */
export async function harnessAssets(): Promise<AssetResolver> {
  const canvas = document.createElement('canvas');
  canvas.width = 640;
  canvas.height = 280;
  const context = canvas.getContext('2d')!;
  const sky = context.createLinearGradient(0, 0, 0, 280);
  sky.addColorStop(0, '#f3e3b5');
  sky.addColorStop(1, '#f7efdc');
  context.fillStyle = sky;
  context.fillRect(0, 0, 640, 280);
  context.fillStyle = '#d4a012';
  context.beginPath();
  context.arc(460, 130, 34, 0, Math.PI * 2);
  context.fill();
  for (const [color, base, amplitude, phase] of [['#7a9a6a', 170, 26, 0.4], ['#3a6b4a', 205, 22, 2.1]] as const) {
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(0, 280);
    for (let x = 0; x <= 640; x += 8) context.lineTo(x, base + Math.sin(x / 90 + phase) * amplitude);
    context.lineTo(640, 280);
    context.fill();
  }
  const blob = await new Promise<Blob>((resolve) => canvas.toBlob((value) => resolve(value!), 'image/png'));
  const url = URL.createObjectURL(blob);
  return { resolve: (reference) => (reference === `asset:${HILLS}` ? url : undefined) };
}

/**
 * Stands in for `@manifest/content`'s htmlToMarkdown and keepAsLiteral until that branch merges.
 * HTML is parsed in an inert document; active content is counted and dropped; the rest goes
 * through the editor's own schema and serializer. Harness only.
 */
export const fakeConversions: ConversionService = {
  htmlToMarkdown(html) {
    const parsed = new DOMParser().parseFromString(neutralizeStyles(html), 'text/html');
    const discarded = new Map<DroppedKind, number>();
    const drop = (kind: DroppedKind, selector: string) =>
      parsed.querySelectorAll(selector).forEach((element) => {
        element.remove();
        discarded.set(kind, (discarded.get(kind) ?? 0) + 1);
      });
    drop('active-content', 'script, noscript, style, link, iframe, object, embed, svg, canvas');
    drop('form-control', 'form, input, button, select, textarea');
    for (const element of parsed.body.querySelectorAll('*')) {
      for (const attribute of [...element.attributes]) {
        if (!/^on/i.test(attribute.name)) continue;
        element.removeAttribute(attribute.name);
      }
      if (element.tagName === 'A' && !isAllowedHref(element.getAttribute('href') ?? '')) {
        element.replaceWith(...element.childNodes);
        discarded.set('unsafe-link', (discarded.get('unsafe-link') ?? 0) + 1);
      }
    }
    const doc = PMDOMParser.fromSchema(schema).parse(parsed.body);
    return { markdown: serializeMarkdown(doc), dropped: [...discarded].map(([kind, count]) => ({ kind, count })) };
  },
  keepAsLiteral(source, diagnostic) {
    const { start, end } = diagnostic.range;
    const escaped = source.slice(start.offset, end.offset).replace(/[!-/:-@[-`{-~]/g, '\\$&');
    return source.slice(0, start.offset) + escaped + source.slice(end.offset);
  },
};
