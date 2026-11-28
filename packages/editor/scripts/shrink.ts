// Shrinks a fuzz failure to a minimal source. Debugging aid for test/fuzz.test.ts.
//   bun scripts/shrink.ts source <seed>     generated Markdown that changes meaning
//   bun scripts/shrink.ts doc <seed>        a generated document, shown as its Markdown
import { compileMarkdown } from '@manifest/content';
import { parseMarkdown, serializeMarkdown } from '../src/markdown/adapter';
import { Fragment, type Node } from 'prosemirror-model';
import { schema } from '../src/markdown/schema';
import { HASH, blockContent, meaning, random, sourceBlocks } from '../test/generate';

const outcome = (markdown: string) => {
  const compiled = compileMarkdown(markdown, [HASH]);
  return JSON.stringify(compiled.ok ? compiled.html : compiled.diagnostics.map((d) => [d.code, 'construct' in d ? d.construct : null]));
};
const fails = (source: string) => {
  try {
    const written = serializeMarkdown(parseMarkdown(source));
    return outcome(written) !== outcome(source) || serializeMarkdown(parseMarkdown(written)) !== written;
  } catch {
    return true;
  }
};

const [kind, seedText] = process.argv.slice(2);
const seed = Number(seedText);
const docFails = (doc: Node) => {
  const written = serializeMarkdown(doc);
  const again = parseMarkdown(written);
  return JSON.stringify(meaning(again)) !== JSON.stringify(meaning(doc)) || serializeMarkdown(again) !== written;
};
const wrap = (block: Node) => schema.nodes.doc.create(null, block);

/** Descends to the smallest block that still fails, then drops inline children while it fails. */
function shrinkBlock(block: Node): Node {
  for (let i = 0; i < block.childCount; i++) {
    const child = block.child(i);
    const candidate = child.isBlock && child.type.spec.group === 'block' ? child : child.type === schema.nodes.list_item && block.childCount > 1 ? block.copy(Fragment.from(child)) : null;
    if (candidate && candidate !== block && docFails(wrap(candidate))) return shrinkBlock(candidate);
    if (child.type === schema.nodes.list_item) {
      for (let j = 0; j < child.childCount; j++) if (docFails(wrap(child.child(j)))) return shrinkBlock(child.child(j));
    }
  }
  let current = block;
  for (let i = current.childCount - 1; i >= 0; i--) {
    const children: Node[] = [];
    current.forEach((child, _, index) => index !== i && children.push(child));
    try {
      const candidate = current.copy(Fragment.from(children));
      candidate.check();
      if (docFails(wrap(candidate))) current = candidate;
    } catch {}
  }
  return current;
}

if (kind === 'doc') {
  const doc = schema.nodes.doc.create(null, blockContent(random(seed), 0, 1 + random(seed).int(4)));
  let failing: Node | null = null;
  doc.forEach((block) => void (!failing && docFails(wrap(block)) && (failing = block)));
  if (!failing) {
    for (let i = 0; i + 1 < doc.childCount; i++) {
      const pair = schema.nodes.doc.create(null, [doc.child(i), doc.child(i + 1)]);
      if (!docFails(pair)) continue;
      console.log(JSON.stringify(serializeMarkdown(pair)));
      console.log(JSON.stringify(meaning(pair)), '\n', JSON.stringify(meaning(parseMarkdown(serializeMarkdown(pair)))));
      process.exit(0);
    }
    throw new Error('no block or pair of blocks fails');
  }
  const small = shrinkBlock(failing);
  const written = serializeMarkdown(wrap(small));
  console.log(JSON.stringify(small.toJSON()));
  console.log(JSON.stringify(written));
  console.log('want', JSON.stringify(meaning(wrap(small))));
  console.log('got ', JSON.stringify(meaning(parseMarkdown(written))));
  console.log('again', JSON.stringify(serializeMarkdown(parseMarkdown(written))));
  process.exit(0);
}
let source = sourceBlocks(random(seed), 0);
if (!fails(source)) throw new Error('does not fail');
for (let size = Math.ceil(source.length / 2); size >= 1; size = Math.floor(size / 2)) {
  for (let at = 0; at + size <= source.length; ) {
    const candidate = source.slice(0, at) + source.slice(at + size);
    if (fails(candidate)) source = candidate;
    else at += size;
  }
}
const written = serializeMarkdown(parseMarkdown(source));
console.log(JSON.stringify(source), '->', JSON.stringify(written));
console.log(outcome(source));
console.log(outcome(written));
