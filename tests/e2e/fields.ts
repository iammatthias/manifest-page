// Every text field Studio shows tells the browser what it holds (owner, 2026-11-27: "the editor is
// suggesting street addresses for web addresses"). The journey walks the screens that have a field,
// reads each field's type, autocomplete, inputmode, autocapitalize and spellcheck as the browser
// holds them, and compares them with one table. A field the table does not know fails the run, so a
// new field has to say what it holds. Chromium shows no autofill suggestions: whether Safari stops
// offering addresses is the owner's check on a real device. Evidence class: Chromium's virtual
// authenticator, test-only.
//
// Not reached here (one edit each, covered by reading): an image's description field, which needs a picture.
//
//   BASE_PORT=8851 CDP_PORT_OFFSET=851 CHROME_PATH=... bun tests/e2e/fields.ts
import { launch, type Tab } from './cdp';
import { syntheticLargeBlob } from './large-blob';
import * as S from './studio';

const { q, check, pointerClick } = S;
const GATE = '[data-part="gate"]';
const NAMING = '[data-part="name-publication"]';
const START = 'dialog[aria-labelledby="mp-start-title"]';

type Field = { type?: string; inputmode?: string; autocomplete: string; autocapitalize?: string; spellcheck: string };

const NAME: Field = { type: 'text', autocomplete: 'off', autocapitalize: 'words', spellcheck: 'false' };
const ADDRESS: Field = { type: 'url', inputmode: 'url', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false' };
const HEX: Field = { type: 'text', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false' };
const SENTENCES: Field = { autocomplete: 'off', autocapitalize: 'sentences', spellcheck: 'true' };

/** What each field holds, by its id, data-part or class. */
const EXPECTED: Record<string, Field> = {
  '#mp-publisher-name': NAME,
  '#mp-publication-title': NAME,
  '#mp-publication-name': NAME,
  '#mp-passkeys-publisher': NAME,
  '[data-part=name]': NAME,
  '[data-part=accent]': HEX,
  '[data-part=ground-colour]': HEX,
  '#mp-link-input': ADDRESS,
  '[data-part=adopt-link]': ADDRESS,
  '[data-part=link]': ADDRESS,
  '.mp-title-field': SENTENCES,
  '#mp-source': SENTENCES,
  '[data-part=description]': SENTENCES,
  '.ProseMirror': { autocomplete: '', spellcheck: 'true' },
};

/** The key a field goes by in EXPECTED, and the attributes the browser holds for it. */
const scan = (tab: Tab) =>
  tab.evaluate<Array<{ key: string; type: string; inputmode: string; autocomplete: string; autocapitalize: string; spellcheck: string }>>(`(() => {
    const out = [];
    for (const e of document.querySelectorAll('input, textarea, [contenteditable="true"]')) {
      if (e instanceof HTMLInputElement && ['file', 'radio', 'checkbox', 'range', 'color', 'hidden', 'button', 'submit'].includes(e.type)) continue;
      if (e.closest('[hidden], [inert]') || (e.getClientRects().length === 0)) continue;
      const part = e.dataset.part;
      const key = e.id.startsWith('mp-') ? '#' + e.id : part ? '[data-part=' + part + ']' : e.classList.contains('mp-title-field') ? '.mp-title-field' : e.classList.contains('ProseMirror') ? '.ProseMirror' : e.tagName.toLowerCase();
      out.push({ key, type: e instanceof HTMLInputElement ? e.type : '', inputmode: e.getAttribute('inputmode') ?? '', autocomplete: e.getAttribute('autocomplete') ?? '', autocapitalize: e.getAttribute('autocapitalize') ?? '', spellcheck: e.getAttribute('spellcheck') ?? '' });
    }
    return out;
  })()`);

const seen = new Set<string>();
async function expectFields(tab: Tab, screen: string, keys: string[]) {
  const fields = await scan(tab);
  for (const key of keys) {
    const f = fields.find((x) => x.key === key);
    check(!!f, `${screen}: ${key} is on the screen`);
    if (!f) continue;
    seen.add(key);
    const want = EXPECTED[key]!;
    const got = { type: f.type, inputmode: f.inputmode, autocomplete: f.autocomplete, autocapitalize: f.autocapitalize, spellcheck: f.spellcheck };
    for (const attribute of ['type', 'inputmode', 'autocomplete', 'autocapitalize', 'spellcheck'] as const) {
      const expected = want[attribute];
      if (expected === undefined) continue;
      check(got[attribute] === expected, `${screen}: ${key} ${attribute}="${got[attribute]}" (wanted "${expected}")`);
    }
  }
  const unknown = fields.filter((f) => !(f.key in EXPECTED)).map((f) => f.key);
  check(unknown.length === 0, `${screen}: every text field is in the table${unknown.length ? ` (missing ${unknown.join(', ')})` : ''}`);
}

const tab = await launch(9770);
try {
  await tab.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
  await syntheticLargeBlob(tab);
  await S.withPasskey(tab);

  // The gate's publisher name, before the passkey is made.
  await S.openGate(tab, '/');
  await S.click(tab, `${GATE} [data-part="create"]`);
  await tab.until(q(`${GATE} [data-part="publisher-name"]`), 'the publisher name field');
  await expectFields(tab, 'gate', ['#mp-publisher-name']);
  await S.createPasskey(tab);
  await tab.until(`${q(NAMING)} || ${q(GATE + ' [role="alert"]')}`, 'the naming screen', 30_000);

  // The first publication's name.
  await expectFields(tab, 'naming', ['#mp-publication-title']);
  await S.nameFirst(tab, 'Field Notes');

  // The writing page: title, text, the link bar and the Markdown source.
  await S.typeTitle(tab, 'Hills');
  await expectFields(tab, 'writing', ['.mp-title-field', '.ProseMirror']);
  await tab.evaluate(`${q('.ProseMirror')}.focus()`);
  await pointerClick(tab, q('.mp-pill [aria-label="Link"]'));
  await tab.until(q('#mp-link-input'), 'the link bar');
  await expectFields(tab, 'link bar', ['#mp-link-input']);
  await tab.press('Escape');
  await S.chooseMode(tab, 'Markdown');
  await expectFields(tab, 'markdown', ['.mp-title-field', '#mp-source']);
  await S.chooseMode(tab, 'Writing');
  await S.waitSaved(tab);

  // Home: the account menu's two dialogs, and the dialogs that start and set up a publication.
  await S.goHome(tab);
  await pointerClick(tab, q('[data-part="account"]'));
  await tab.until(`${q(S.ACCOUNT)}?.matches(':popover-open')`, 'the account menu');
  await pointerClick(tab, q(`${S.ACCOUNT} [data-part="open-link-menu"]`));
  await tab.until(q('[data-part="adopt-link"]'), 'Open a link');
  await expectFields(tab, 'open a link', ['[data-part=adopt-link]']);
  await tab.press('Escape');
  await tab.until(`!${q('dialog[aria-labelledby="mp-adopt-title"]')}?.open`, 'Open a link to close');

  await pointerClick(tab, q('[data-part="account"]'));
  await tab.until(`${q(S.ACCOUNT)}?.matches(':popover-open')`, 'the account menu');
  await pointerClick(tab, q(`${S.ACCOUNT} [data-part="passkeys"]`));
  await tab.until(`${q(S.PASSKEYS)}?.open && ${q(`${S.PASSKEYS} [data-part="publisher-rename"]`)}`, 'Passkeys with Rename', 15_000);
  await expectFields(tab, 'passkeys', ['#mp-passkeys-publisher']);
  await pointerClick(tab, q(`${S.PASSKEYS} .mp-dialog-close`));
  await tab.until(`!${q(S.PASSKEYS)}?.open`, 'Passkeys to close');

  await S.newPublication(tab, { name: 'Second', until: 'name' });
  await expectFields(tab, 'new publication name', ['#mp-publication-name']);
  await S.newPublication(tab, { name: 'Second', until: 'look' });
  await tab.until(q('[data-part="accent"]'), 'the look fields');
  await expectFields(tab, 'new publication look', ['[data-part=accent]']);
  await tab.press('Escape');
  await tab.until(`!${q(START)}?.open`, 'the start to close');

  await pointerClick(tab, q('[data-part="publication"] [data-part="settings"]'));
  await tab.until(`${q('dialog[aria-labelledby="mp-settings-title"]')}?.open && ${q('[data-part="name"]')}`, 'settings');
  await expectFields(tab, 'settings', ['[data-part=name]', '[data-part=description]']);

  // The table has no row nobody checked on a screen above (the ground colour and the published link need a published look).
  const unseen = Object.keys(EXPECTED).filter((key) => !seen.has(key) && !['[data-part=ground-colour]', '[data-part=link]'].includes(key));
  check(unseen.length === 0, `every row of the table was checked on a screen${unseen.length ? ` (not reached: ${unseen.join(', ')})` : ''}`);
  check(tab.problems.length === 0, `no console errors, exceptions or CSP violations${tab.problems.length ? `: ${tab.problems.join(' | ')}` : ''}`);
  console.log('PASS field attributes');
} finally {
  tab.close();
}
