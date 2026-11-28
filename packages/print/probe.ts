import { composeEdition } from './src/compose';
import { createFixtureMeasurer } from './src/testing/fixture-measurer';
import { edition, recipeFor } from './test/fixtures';
const m = createFixtureMeasurer();
for (const html of [`<p>${'x'.repeat(200000)}</p>`, `<pre><code>${'y'.repeat(200000)}</code></pre>`, '<h2>h</h2>'.repeat(5000)]) {
  const s2 = await edition(html);
  for (const fmt of ['mini8','reading'] as const) {
  let t = Date.now();
  const d = await composeEdition(s2, recipeFor(s2, 'A4', fmt), { measurer: m }).catch(e => e.code + ' ' + e.message);
  console.log(html.slice(0,12), fmt, typeof d === 'string' ? d : d.state + ' ' + d.metrics.layoutCandidates, Date.now() - t, 'ms');
  }
}
