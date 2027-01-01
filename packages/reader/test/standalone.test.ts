// SOFTWARE-KEY FIXTURES (the protocol's test press), never a passkey. An issue whose publication
// holds that one entry, under a frozen publication title equal to its own, is shown with no
// publication around it (DESIGN 34.8). Anything else keeps the publication's frame.
import { afterEach, describe, expect, test } from 'bun:test';
import { encodeLinkUrl } from '@manifest/protocol/v2';
import { makePress } from '../../protocol/test/v2/press';
import { mount, type Mounted } from './support/dom';

let open: Mounted | null = null;
afterEach(async () => {
  await open?.close();
  open = null;
});

/** Entry 1 of `entries`, frozen under `frozen`, in a link whose head carries `current` as the publication's title. */
async function shown(frozen: string, entries = 1, current = frozen) {
  const press = await makePress({ title: frozen });
  const published = await press.editions(entries);
  const state = await press.state(published, entries, { ...press.publication, title: current });
  open = await mount({ source: { kind: 'url', url: await encodeLinkUrl(await state.link(1)) } });
  expect((await open.settled()).kind).toBe('verified');
  return {
    masthead: open.root.querySelector('.mp-pub-masthead .mp-pub-name')?.textContent ?? null,
    number: open.root.querySelector('.mp-pub-number')?.textContent ?? null,
    title: open.text('h1.mr-title'),
    date: open.text('.mp-pub-dateline time'),
    details: open.text('.mr-details-signed'),
  };
}

describe('an issue without a publication', () => {
  test('one entry under its own title has no masthead and no number, and keeps its title and date', async () => {
    const page = await shown('Edition 1');
    expect(page).toMatchObject({ masthead: null, number: null, title: 'Edition 1' });
    expect(page.date).toMatch(/\d{4}$/);
    expect(page.details).not.toContain('No. 1');
    expect(page.details.match(/Edition 1/g)).toHaveLength(1);
  });

  test('a second entry in the publication brings the frame back', async () => {
    expect(await shown('Edition 1', 2)).toMatchObject({ masthead: 'Edition 1', number: 'No. 1' });
  });

  test('a publication with another name keeps its frame', async () => {
    expect(await shown('Field Notes')).toMatchObject({ masthead: 'Field Notes', number: 'No. 1' });
  });

  test("the title frozen in the edition decides, not the head's current one", async () => {
    // Renamed to the issue's title afterwards: still framed, under the name the edition froze.
    expect(await shown('Field Notes', 1, 'Edition 1')).toMatchObject({ masthead: 'Field Notes', number: 'No. 1' });
    await open!.close();
    // Renamed away afterwards: still alone.
    expect(await shown('Edition 1', 1, 'Field Notes')).toMatchObject({ masthead: null, number: null });
  });
});
