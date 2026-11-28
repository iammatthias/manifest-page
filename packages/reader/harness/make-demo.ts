// Signs the harness demo entry, and one whose content the reader refuses, with the protocol's
// SOFTWARE TEST KEY (test/support/entry.ts). Synthetic fixtures for looking at the reader, not
// passkey-signed entries. Run again after the link format changes: bun harness/make-demo.ts
import { join } from 'node:path';
import { checkRaster } from '@manifest/protocol';
import { assetRecord, signEntry } from '../test/support/entry';

const webp = new Uint8Array(await Bun.file(join(import.meta.dir, 'demo-hills.webp')).arrayBuffer());
const size = checkRaster({ mediaType: 'image/webp', width: 720, height: 405, byteLength: webp.length }, webp);
if (!size.ok) throw new Error(`demo image fails the reader's own check: ${size.problem}`);
const hills = assetRecord(webp, 'image/webp', 720, 405);

const demo = await signEntry({
  title: 'Field Recordings',
  sequence: 2,
  assets: [hills],
  publication: {
    title: 'The Hedgerow Review',
    description: 'Notes from a small press at the edge of town.',
    branding: { palette: 'paper', typeface: 'serif', layout: 'column', accent: '#2F5D46' },
  },
  html: ([hill]) =>
    [
      '<h1 id="zine-field-recordings">Field recordings</h1>',
      '<p>We spent the spring walking the same three miles of hedgerow every Sunday, writing down what we heard before we wrote down what we saw. This issue is that notebook, lightly edited.</p>',
      `<p><img data-asset="${hill}" alt="Three ridges of green hills under a low gold sun"></p>`,
      '<h2 id="zine-what-we-heard">What we heard</h2>',
      '<ul><li>A wren, louder than anything that small should be.</li><li>Rain arriving on the far field a full minute before it reached us.</li><li>The <em>tick</em> of the electric fence, steady as a metronome.</li></ul>',
      '<blockquote><p>Listen first. The hedge has been here longer than the lane.</p></blockquote>',
      '<p>Recordings are archived at <a href="https://example.org/hedgerow" title="External archive">the parish sound map</a>; corrections go to <a href="mailto:press@example.org">press@example.org</a>.</p>',
      '<h2 id="zine-method">Method</h2>',
      '<ol><li>Walk at the same hour.</li><li>Stop at every gate for one minute.</li><li>Write the time, then the sound.</li></ol>',
      '<pre><code data-language="text">07:42  gate 3   wren, close, left\n07:43  gate 3   tractor, far, east</code></pre>',
      '<hr>',
      '<p>Skip to <a href="#zine-method">the method</a>, or read it again from the top.</p>',
    ].join(''),
});
const unsafe = await signEntry({ title: 'Unsafe', html: '<p onclick="alert(1)">Signed, but not inert.</p><script>alert(1)</script>' });
await Bun.write(join(import.meta.dir, 'demo.url.txt'), `${demo.url}\n`);
await Bun.write(join(import.meta.dir, 'unsafe.url.txt'), `${unsafe.url}\n`);
console.log('demo.url.txt', demo.url.length, 'characters; unsafe.url.txt', unsafe.url.length);
