// DESIGN 32.19: the stored value under a key derived from the passkey's PRF output, attacked on its
// model (./value-key-model.ts) before any product code. SOFTWARE SECRETS stand in for each credential's
// PRF. Nothing here is a passkey ceremony, a provider, a sync or a device; whether two devices get one
// PRF output is a device fact (factory/experiments/publication-keys/results.md) and is not tested here.
//
// The K tests run today: they are the delta's claims and its stated limits. The `test.todo` lines at
// the end name what the package and Studio must pass once the delta is built; none can pass yet.
import { describe, expect, test } from 'bun:test';
import { sha256 } from '../../src';
import { encodeValueBody, packValue } from '../../src/v2/value';
import {
  ASSERTION_LEAVES,
  ENVELOPE_BYTES,
  KEY_CHECK_BYTES,
  NO_VALUE,
  concat,
  deriveValueKey,
  extensionsFor,
  judge,
  macInput,
  openEnvelope,
  pinAfter,
  prfInput,
  same,
  seal,
  sealRaw,
  softwarePrf,
  valueDigest,
  lineageOf,
  readIsFresh,
  READ_CAP_MS,
  READ_AWAY_MS,
  valueNameOf,
  type Attachment,
  type Bytes,
  type Ceremony,
  type Pin,
  type ReadFacts,
  type Refusal,
} from './value-key-model';
import { makeAuthor } from './value-fixtures';

const random = (n: number) => crypto.getRandomValues(new Uint8Array(n));

/** One passkey, as each device that holds it sees it: the same PRF secret, so the same key. And a stream to carry. */
async function world() {
  const prf = await softwarePrf();
  const input = await prfInput();
  const key = await deriveValueKey(await prf(input));
  const author = await makeAuthor();
  const stream = (await encodeValueBody({ ...(await author.state([])), content: [] })) as Bytes;
  return { prf, input, key, stream };
}
/** A device whose PRF differs for the same passkey: another provider path, the QR path, a platform change. */
const otherDevice = async () => deriveValueKey(await (await softwarePrf())(await prfInput()));

const verdict = async (value: Uint8Array, key: Awaited<ReturnType<typeof deriveValueKey>>) => {
  const opened = await openEnvelope(value, key);
  return opened.ok ? 'ok' : opened.refusal;
};
const facts = (over: Partial<ReadFacts> & Pick<ReadFacts, 'mine' | 'opened'>): ReadFacts => ({ pin: null, attachment: 'platform', ...over });

describe('DESIGN 32.19 on the model: what a reader of the envelope accepts', () => {
  test('K1: a value sealed under the derived key opens on every device that derives that key, and the key cannot be exported', async () => {
    const w = await world();
    const value = await seal(w.key, w.stream);
    expect(value.length - w.stream.length).toBe(ENVELOPE_BYTES);
    // A second device: the same PRF output, derived again from nothing kept.
    const again = await deriveValueKey(await w.prf(w.input));
    expect(same(again.keyCheck, w.key.keyCheck)).toBe(true);
    const opened = await openEnvelope(value, again);
    expect(opened.ok && same(opened.stream, w.stream) && same(opened.previous, NO_VALUE)).toBe(true);
    expect(w.key.mac.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', w.key.mac)).rejects.toThrow();
    // Another purpose's input gives another key: the PRF input separates purposes at the authenticator, and the HKDF `info` separates the MAC key from the key check.
    const elsewhere = await deriveValueKey(await w.prf((await sha256(new TextEncoder().encode('manifest.page probe prf input'))) as Bytes));
    expect(await verdict(value, elsewhere)).toBe('value-key');
  });

  test('K1b, review F8: the envelope is 81 bytes whatever the browser returns, and what a 2,048-byte write then carries (measured, fixtures)', async () => {
    expect(ENVELOPE_BYTES).toBe(81);
    const author = await makeAuthor();
    const rows: string[] = [];
    const fits: Record<string, { whole: number; text: number; records: number; proofs: number; bytes: number }> = {};
    for (const pubs of [1, 2, 3]) {
      const helds = [];
      for (let p = 1; p <= pubs; p++) helds.push(await author.held(await author.publication(p), 10, { start: Date.UTC(2026, 0, p) }));
      const state = await author.state(helds);
      // The one format there is: the stream gets what the envelope leaves of a 2,048-byte write.
      const packed = await packValue(state, 2048 - ENVELOPE_BYTES);
      fits[pubs] = { bytes: packed.bytes.length, whole: packed.editions.whole, text: packed.editions.text, records: packed.editions.records, proofs: packed.proofs };
      rows.push(`${pubs} publication(s) of 10 short entries, ${2048 - ENVELOPE_BYTES} bytes for the stream: ${packed.bytes.length} bytes: ${packed.editions.whole} whole, ${packed.editions.text} with text, ${packed.editions.records} by title, ${packed.proofs} proofs`);
    }
    console.log(rows.join('\n'));
    // This envelope's column of the same table: 10 whole, 20 whole with 6 bytes to spare, 12 by title (unchanged by the removal of format 6: one CBOR item per publication for `vouchers` against one format byte).
    expect([fits[1]!.whole, fits[2]!.whole, fits[3]!.records]).toEqual([10, 20, 12]);
    expect(1967 - fits[2]!.bytes).toBe(6);
    // What the older formats carried at this size, quoted from DESIGN 32.19 part 1 ("What the value carries"), not measured here:
    // today (format 6, 2,047 bytes for the stream): 10 whole, 20 whole, 15 by title for 1, 2 and 3 publications of 10 entries;
    // session key (1,440 offered): 10 whole, 10 by title, 2 by title. The envelope here never carries fewer entries than the session key's.
    const session = { 1: 10, 2: 10, 3: 2 } as const;
    for (const pubs of [1, 2, 3] as const) expect(fits[pubs]!.records).toBeGreaterThanOrEqual(session[pubs]);
  });

  test('K2, rule 1: an authentic value with its envelope stripped is refused, under any first byte', async () => {
    const w = await world();
    const value = await seal(w.key, w.stream);
    const stream = value.subarray(ENVELOPE_BYTES);
    expect(await verdict(concat(Uint8Array.of(6), stream), w.key)).toBe('value-format');
    expect(await verdict(concat(Uint8Array.of(7), stream), w.key)).toBe('value-format');
    // First byte 8 over a bare stream: its first bytes are read as a key check, and they are not this reader's.
    expect(await verdict(concat(Uint8Array.of(8), stream), w.key)).toBe('value-key');
    // The envelope kept and the tag zeroed, or cut short.
    expect(await verdict(sealRaw(w.key.keyCheck, NO_VALUE, new Uint8Array(32), w.stream), w.key)).toBe('value-mac');
    expect(await verdict(value.subarray(0, ENVELOPE_BYTES), w.key)).toBe('envelope-malformed');
    expect(await verdict(new Uint8Array(0), w.key)).toBe('value-format');
  });

  test('K3, rule 1: a real tag over a swapped body, a swapped predecessor or a changed byte is refused', async () => {
    const w = await world();
    const value = await seal(w.key, w.stream);
    const tag = value.subarray(ENVELOPE_BYTES - 32, ENVELOPE_BYTES);
    const other = concat(w.stream, Uint8Array.of(0));
    expect(await verdict(sealRaw(w.key.keyCheck, NO_VALUE, tag, other), w.key)).toBe('value-mac');
    expect(await verdict(sealRaw(w.key.keyCheck, random(32), tag, w.stream), w.key)).toBe('value-mac');
    for (const at of [ENVELOPE_BYTES - 1, ENVELOPE_BYTES, value.length - 1]) {
      const bent = value.slice();
      bent[at]! ^= 1;
      expect(await verdict(bent, w.key)).toBe('value-mac');
    }
    // The tag of one value in front of another value this key also wrote.
    const second = await seal(w.key, other, await valueDigest(value));
    expect(await verdict(concat(second.subarray(0, ENVELOPE_BYTES - 32), tag, second.subarray(ENVELOPE_BYTES)), w.key)).toBe('value-mac');
  });

  test('K6, rule 1: an old-format value is no value, and is never read as a question about keys', async () => {
    const w = await world();
    // A format 6 value, and a format 7 value as unit 1 laid it out (0x07, a length, a CBOR authorization, …): bytes whose layout would otherwise parse.
    for (const first of [6, 7]) {
      const old = concat(Uint8Array.of(first), random(600));
      expect(await verdict(old, w.key)).toBe('value-format');
      for (const pin of [null, { check: w.key.keyCheck, provisional: false }]) expect(judge(facts({ mine: w.key.keyCheck, pin, opened: 'value-format' })).verdict).toBe('unvouched');
    }
  });

  test('K7, reviews F4 and N2: a value moved from one passkey to another is refused, so no value is ever "saved by a passkey you removed"', async () => {
    const x = await world();
    const y = await world();
    const onY = await seal(y.key, y.stream);
    expect(await verdict(onY, y.key)).toBe('ok');
    // A party that can write puts Y's value on X. A read of X derives X's key.
    expect(await verdict(onY, x.key)).toBe('value-key');
    // With X's key check written over it, it is still not X's.
    expect(await verdict(concat(Uint8Array.of(8), x.key.keyCheck, onY.subarray(1 + KEY_CHECK_BYTES)), x.key)).toBe('value-mac');
  });

  test('K8, review F7: one value has one tag and one name, and the name is known before the tag exists', async () => {
    const w = await world();
    const previous = random(32) as Bytes;
    const a = await seal(w.key, w.stream, previous);
    const b = await seal(w.key, w.stream, previous);
    expect(same(a, b)).toBe(true);
    expect(same(await valueDigest(a), await valueNameOf(w.key.keyCheck, previous, w.stream))).toBe(true);
    // Any other 32 bytes in the tag's place are refused, and carry the same name: the chain cannot be made to cry wolf (M12's two halves).
    const forged = sealRaw(w.key.keyCheck, previous, random(32), w.stream);
    expect(await verdict(forged, w.key)).toBe('value-mac');
    expect(same(await valueDigest(forged), await valueDigest(a))).toBe(true);
    // A name exists for any bytes, so a refused read still sets a basis (M12b).
    expect(same(await valueDigest(null), NO_VALUE)).toBe(true);
    expect((await valueDigest(random(40))).length).toBe(32);
    expect(macInput(w.key.keyCheck, previous, w.stream).length).toBe(17 + 16 + 32 + w.stream.length);
  });
});

describe('DESIGN 32.19 and 32.20 on the model: a wrong key fails safe', () => {
  const confirmed = (check: Uint8Array): Pin => ({ check, provisional: false });
  const provisional = (check: Uint8Array): Pin => ({ check, provisional: true });
  const ALL = ['empty', 'ok', 'value-format', 'envelope-malformed', 'value-key', 'value-mac', 'newer-format'] as const;

  test('K4: a device that derives a different key takes nothing, writes nothing and is not offered "Replace"', async () => {
    const w = await world();
    const honest = await seal(w.key, w.stream);
    const wrong = await otherDevice();
    const opened = (await verdict(honest, wrong)) as Refusal;
    expect(opened).toBe('value-key');
    // A browser with no memory of this passkey: it cannot say whose key is the odd one.
    expect(judge(facts({ mine: wrong.keyCheck, opened }))).toEqual({ verdict: 'other-key', write: false, replace: 'withheld' });
    // A browser that once verified a value under the writer's key and now derives another: certain, and nothing is even judged.
    for (const o of ALL) expect(judge(facts({ mine: wrong.keyCheck, pin: confirmed(w.key.keyCheck), opened: o }))).toEqual({ verdict: 'key-changed', write: false, replace: 'withheld' });
    // A passkey that returned no PRF result.
    expect(judge(facts({ mine: null, pin: confirmed(w.key.keyCheck), opened: 'empty' }))).toEqual({ verdict: 'no-key', write: false, replace: 'withheld' });
  });

  test('K4b: who writes the first value. An empty passkey is written by an established key, or from the passkey’s own authenticator, and never through another device', async () => {
    const mine = random(16);
    expect(judge(facts({ mine, opened: 'empty', attachment: 'platform' })).write).toBe(true);
    expect(judge(facts({ mine, opened: 'empty', attachment: 'cross-platform' })).write).toBe(false);
    expect(judge(facts({ mine, pin: provisional(mine), opened: 'empty', attachment: 'cross-platform' })).write).toBe(true);
  });

  test('T-K5 (model side), 32.20: the pin’s lifecycle, row by row', () => {
    const [mine, other] = [random(16), random(16)];
    const read = (verdict: Parameters<typeof pinAfter>[1] extends infer E ? (E extends { kind: 'read'; verdict: infer V } ? V : never) : never, attachment: Attachment = 'platform', key = mine) => ({ kind: 'read' as const, mine: key, attachment, verdict });
    // A creation here: provisional. Through another device, or with no result: none.
    expect(pinAfter(null, { kind: 'created', mine, attachment: 'platform' })).toEqual(provisional(mine));
    expect(pinAfter(null, { kind: 'created', mine, attachment: 'cross-platform' })).toBeNull();
    expect(pinAfter(null, { kind: 'created', mine: null, attachment: 'platform' })).toBeNull();
    // A read whose value verified confirms the read key: over no pin, over the same pin.
    expect(pinAfter(null, read('vouched'))).toEqual(confirmed(mine));
    expect(pinAfter(provisional(mine), read('vouched'))).toEqual(confirmed(mine));
    // C1: a provisional pin that the passkey's own authenticator contradicts gives way: confirmed when the value verified, provisional otherwise.
    expect(pinAfter(provisional(other), read('vouched'))).toEqual(confirmed(mine));
    for (const v of ['rekey', 'empty', 'other-key', 'unvouched'] as const) expect(pinAfter(provisional(other), read(v))).toEqual(provisional(mine));
    // Not through another device.
    for (const v of ['vouched', 'rekey', 'empty', 'other-key', 'unvouched'] as const) expect(pinAfter(provisional(other), read(v, 'cross-platform'))).toEqual(provisional(other));
    // A read that verified nothing sets no pin.
    for (const v of ['empty', 'other-key', 'unvouched', 'key-changed', 'no-key'] as const) expect(pinAfter(null, read(v))).toBeNull();
    // C3: this browser's first committed write to a passkey with no pin: provisional. A write never moves a pin that exists.
    expect(pinAfter(null, { kind: 'wrote', mine })).toEqual(provisional(mine));
    expect(pinAfter(provisional(other), { kind: 'wrote', mine })).toEqual(provisional(other));
    // A confirmed pin never moves, whatever happens.
    for (const v of ['vouched', 'empty', 'rekey', 'other-key', 'unvouched', 'key-changed', 'no-key'] as const)
      for (const a of ['platform', 'cross-platform'] as Attachment[]) expect(pinAfter(confirmed(other), read(v, a))).toEqual(confirmed(other));
    expect(pinAfter(confirmed(other), { kind: 'created', mine, attachment: 'platform' })).toEqual(confirmed(other));
    expect(pinAfter(confirmed(other), { kind: 'wrote', mine })).toEqual(confirmed(other));
    // Review H1: the pin is only ever a key this browser derived.
    for (const e of [{ kind: 'created', mine, attachment: 'platform' }, read('vouched'), read('rekey'), { kind: 'wrote', mine }] as const) {
      const p = pinAfter(null, e);
      expect(p === null || p.check === mine).toBe(true);
    }
  });

  test('K4c, review D2 (C1): a creation whose key no read returns again is not a dead end, a value that verifies under the read key is taken, and it is no door', async () => {
    const w = await world();
    const born = await otherDevice(); // what create() returned, on an engine where reads return another key
    const first = await seal(born, w.stream);
    // The creating browser's next read derives the read key. The passkey holds its own first write, by name.
    const opened = (await verdict(first, w.key)) as Refusal;
    expect(opened).toBe('value-key');
    const j = judge(facts({ mine: w.key.keyCheck, pin: provisional(born.keyCheck), ownWrite: true, opened }));
    expect(j).toEqual({ verdict: 'rekey', write: true, replace: 'offer' });
    expect(pinAfter(provisional(born.keyCheck), { kind: 'read', mine: w.key.keyCheck, attachment: 'platform', verdict: j.verdict })).toEqual(provisional(w.key.keyCheck));
    // It writes the same content again under the read key, and every device then opens it.
    expect(await verdict(await seal(w.key, w.stream), w.key)).toBe('ok');
    // The same with nothing written yet.
    expect(judge(facts({ mine: w.key.keyCheck, pin: provisional(born.keyCheck), opened: 'empty' })).verdict).toBe('rekey');
    // X2 (a), closed: another holder wrote under the read key. The tag verifies, so the value is taken and the pin confirmed.
    expect(judge(facts({ mine: w.key.keyCheck, pin: provisional(born.keyCheck), opened: 'ok' }))).toEqual({ verdict: 'vouched', write: true, replace: 'offer' });
    // X2 (b): junk that is not this browser's own write. Old-format junk is replaceable; format 8 junk under a foreign check is the no-pin limit.
    expect(judge(facts({ mine: w.key.keyCheck, pin: provisional(born.keyCheck), opened: 'value-format' }))).toEqual({ verdict: 'unvouched', write: false, replace: 'offer' });
    expect(judge(facts({ mine: w.key.keyCheck, pin: provisional(born.keyCheck), ownWrite: false, opened }))).toEqual({ verdict: 'other-key', write: false, replace: 'withheld' });
    // No door: a pin a read once confirmed never moves, and a provisional one does not yield through another device.
    expect(judge(facts({ mine: w.key.keyCheck, pin: confirmed(born.keyCheck), ownWrite: true, opened })).verdict).toBe('key-changed');
    for (const o of ALL) expect(judge(facts({ mine: w.key.keyCheck, pin: provisional(born.keyCheck), ownWrite: true, opened: o, attachment: 'cross-platform' })).verdict).toBe('key-changed');
  });

  test('review D3 (C3), X1 closed: one empty read does not move a wrong-key device to "Replace anyway" over the honest value', async () => {
    const w = await world();
    const wrong = await otherDevice(); // device W derives another key for the same passkey, and holds publications from a backup file
    const honest = await seal(w.key, w.stream);
    const opened = (await verdict(honest, wrong)) as Refusal;
    expect(judge(facts({ mine: wrong.keyCheck, opened }))).toEqual({ verdict: 'other-key', write: false, replace: 'withheld' });
    // The party with write access serves W an empty read once (or sync lag does, 29.14). W may write, and that write's pin is provisional.
    expect(judge(facts({ mine: wrong.keyCheck, opened: 'empty' }))).toEqual({ verdict: 'empty', write: true, replace: 'withheld' });
    const pin = pinAfter(null, { kind: 'wrote', mine: wrong.keyCheck });
    expect(pin).toEqual(provisional(wrong.keyCheck));
    // The honest value again: still withheld.
    expect(judge(facts({ mine: wrong.keyCheck, pin, opened }))).toEqual({ verdict: 'other-key', write: false, replace: 'withheld' });
    // The stated remainder: once a read here verified W's own value, the pin is confirmed and "Replace anyway" is reached, behind its step.
    expect(judge(facts({ mine: wrong.keyCheck, pin: confirmed(wrong.keyCheck), opened }))).toEqual({ verdict: 'unvouched', write: false, replace: 'warned' });
    // The cost of C3: a first writer whose pin is still provisional is not offered "Replace anyway" over junk under a foreign check.
    expect(judge(facts({ mine: w.key.keyCheck, pin: provisional(w.key.keyCheck), opened: 'value-key' })).replace).toBe('withheld');
  });

  test('review D4 (C2), X3 closed: with no pin, bytes that are no format 8 value are replaceable from the passkey’s own authenticator, where publications are held', async () => {
    const w = await world();
    const formatSix = concat(Uint8Array.of(6), random(300)); // what a passkey of an older build holds
    expect(await verdict(formatSix, w.key)).toBe('value-format');
    expect(await verdict(concat(Uint8Array.of(7, 1, 2), random(300)), w.key)).toBe('value-format');
    const mine = w.key.keyCheck;
    for (const opened of ['value-format', 'envelope-malformed'] as const) {
      expect(judge(facts({ mine, opened }))).toEqual({ verdict: 'unvouched', write: false, replace: 'offer' });
      expect(judge(facts({ mine, opened, attachment: 'cross-platform' })).replace).toBe('withheld');
      expect(judge(facts({ mine, opened, holds: false })).replace).toBe('withheld');
      expect(judge(facts({ mine, pin: provisional(mine), opened, holds: false })).replace).toBe('withheld');
    }
    // The replace is a write with no pin, so it sets a provisional one.
    expect(pinAfter(null, { kind: 'wrote', mine })).toEqual(provisional(mine));
    // A newer Studio's value is never replaced by this build.
    for (const pin of [null, provisional(mine), confirmed(mine)]) expect(judge(facts({ mine, pin, opened: 'newer-format' }))).toEqual({ verdict: 'unvouched', write: false, replace: 'withheld' });
  });

  test('review D1, X4, a limit: when a passkey’s PRF changes for every device, its stored copy is opened by none and written by none', async () => {
    const [before, after] = [await otherDevice(), await otherDevice()];
    const value = await seal(before, (await world()).stream);
    const opened = (await verdict(value, after)) as Refusal;
    expect(opened).toBe('value-key');
    for (const pin of [null, confirmed(before.keyCheck), provisional(before.keyCheck)])
      for (const attachment of ['platform', 'cross-platform'] as Attachment[]) {
        const j = judge({ mine: after.keyCheck, pin, attachment, opened, ownWrite: false });
        expect(j.verdict === 'vouched' || j.write).toBe(false);
        expect(j.replace).toBe('withheld');
      }
  });

  test('review D7 (C4), X5: a copy whose tag was replaced carries the same name, so a keyless comparison must be over whole bytes', async () => {
    const w = await world();
    const value = await seal(w.key, w.stream);
    const bent = value.slice();
    bent.set(random(32), ENVELOPE_BYTES - 32);
    expect(same(await valueDigest(bent), await valueDigest(value))).toBe(true);
    expect(await verdict(bent, w.key)).toBe('value-mac');
    expect(same(bent, value)).toBe(false);
  });

  test('K5: a forged key check. A party that can write the value cannot make a forged value pass, whatever it writes in the key check', async () => {
    const w = await world();
    const honest = await seal(w.key, w.stream);
    const junk = random(w.stream.length) as Bytes;
    const pinned = (opened: Refusal | 'ok') => judge(facts({ mine: w.key.keyCheck, pin: confirmed(w.key.keyCheck), opened }));
    const fresh = (opened: Refusal | 'ok') => judge(facts({ mine: w.key.keyCheck, opened }));

    // (a) The honest key check, which the party can read in any value, over its own bytes and tag.
    const copied = sealRaw(w.key.keyCheck, NO_VALUE, random(32), junk);
    expect(await verdict(copied, w.key)).toBe('value-mac');
    expect(pinned('value-mac')).toEqual({ verdict: 'unvouched', write: false, replace: 'offer' });
    expect(fresh('value-mac')).toEqual({ verdict: 'unvouched', write: false, replace: 'offer' });

    // (b) A key check of its own choosing. A browser with a confirmed pin is not told its own key is wrong. Any other browser cannot tell (the limit).
    const chosen = sealRaw(random(16), NO_VALUE, random(32), junk);
    expect(await verdict(chosen, w.key)).toBe('value-key');
    expect(pinned('value-key')).toEqual({ verdict: 'unvouched', write: false, replace: 'warned' });
    expect(fresh('value-key')).toEqual({ verdict: 'other-key', write: false, replace: 'withheld' });

    // (c) The key check swapped on an honest value: it is under the tag, so the value now verifies under no key.
    const wrong = await otherDevice();
    const swapped = concat(Uint8Array.of(8), wrong.keyCheck, honest.subarray(1 + KEY_CHECK_BYTES));
    expect(await verdict(swapped, wrong)).toBe('value-mac');
    expect(await verdict(swapped, w.key)).toBe('value-key');

    // (d) Its own key, check and tag, all consistent: a value another device's key would open. No reader of this passkey derives that key.
    const own = await otherDevice();
    expect(await verdict(await seal(own, junk), w.key)).toBe('value-key');

    // (e) The safety properties, over every input to the rule.
    const checks: (Uint8Array | null)[] = [null, w.key.keyCheck, wrong.keyCheck];
    for (const mine of checks)
      for (const check of checks)
        for (const isProvisional of [false, true])
          for (const attachment of ['platform', 'cross-platform'] as Attachment[])
            for (const opened of ALL)
              for (const ownWrite of [false, true])
                for (const holds of [false, true]) {
                  const pin = check === null ? null : { check, provisional: isProvisional };
                  const j = judge({ mine, pin, attachment, opened, ownWrite, holds });
                  const differs = mine !== null && pin !== null && !same(pin.check, mine);
                  // `rekey` is reached only from a pin no read confirmed, on the passkey's own answer, over nothing or over this browser's own write.
                  expect(j.verdict === 'rekey').toBe(differs && isProvisional && attachment === 'platform' && (opened === 'empty' || (opened === 'value-key' && ownWrite)));
                  // Nothing is taken unless the tag verified under the key this read derived; a confirmed pin for another key stops even that.
                  if (j.verdict === 'vouched') expect(opened === 'ok' && mine !== null && !(differs && !(isProvisional && attachment === 'platform'))).toBe(true);
                  if (j.write) expect(['vouched', 'empty', 'rekey']).toContain(j.verdict);
                  // Only a confirmed pin says the key changed, or a provisional one that the passkey's own authenticator cannot be asked about.
                  if (differs && !(isProvisional && attachment === 'platform')) expect(j).toEqual({ verdict: 'key-changed', write: false, replace: 'withheld' });
                  if (j.verdict === 'key-changed') expect(differs).toBe(true);
                  // "Replace anyway" needs a confirmed pin that equals the derived key. Nothing is replaced over another key's check otherwise.
                  if (j.replace === 'warned') expect(pin !== null && !isProvisional && !differs && opened === 'value-key').toBe(true);
                  if (opened === 'value-key' && !(pin !== null && !isProvisional && !differs) && j.verdict !== 'rekey') expect(j.replace).toBe('withheld');
                  if (j.verdict === 'key-changed' || j.verdict === 'no-key' || j.verdict === 'other-key') expect([j.write, j.replace]).toEqual([false, 'withheld']);
                  // A browser that holds nothing is offered no "Replace" over bytes it could not take.
                  if (!holds && j.verdict === 'unvouched' && opened !== 'value-key') expect(j.replace).toBe('withheld');
                  if (opened === 'newer-format' && j.verdict !== 'key-changed' && j.verdict !== 'no-key' && j.verdict !== 'rekey') expect(j).toEqual({ verdict: 'unvouched', write: false, replace: 'withheld' });
                }
  });

  test('K12, the limit (32.19 part 6): script that sees one PRF output holds the key for as long as the passkey exists, and for that passkey only', async () => {
    const w = await world();
    // Hostile script reads the 32 bytes one read returned, and takes them off the device.
    const stolen = await deriveValueKey(await w.prf(w.input));
    const planted = await seal(stolen, random(64) as Bytes, random(32) as Bytes);
    // Every device that reads this passkey takes what it signs. The format has nothing that ends it: no generation, no clock.
    expect(await verdict(planted, w.key)).toBe('ok');
    // It opens nothing on another passkey of the same publisher: that passkey's readers derive another key.
    const second = await world();
    expect(await verdict(planted, second.key)).toBe('value-key');
  });
});

describe('DESIGN 32.19 on the model: PRF stays out of every ceremony whose assertion leaves the device', () => {
  test('K9: a head ceremony’s request carries no `prf` member, nor does any other signing call or any write; the creation and the reads carry it with the one input', async () => {
    const input = await prfInput();
    const write = random(100);
    for (const ceremony of ASSERTION_LEAVES) {
      for (const parts of [{}, { write }, { read: true }]) expect('prf' in extensionsFor(ceremony, input, parts)).toBe(false);
    }
    expect(ASSERTION_LEAVES).toContain('head');
    expect('prf' in extensionsFor('save', input, { write })).toBe(false);
    for (const ceremony of ['create', 'read'] as Ceremony[]) expect(extensionsFor(ceremony, input).prf).toEqual({ eval: { first: input } });
    // One read gives the key and the value together, and no call asks to read and write.
    expect(extensionsFor('read', input).largeBlob).toEqual({ read: true });
    for (const ceremony of ['create', 'read', 'head', 'close', 'account-close', 'authority', 'key-accept', 'save'] as Ceremony[]) {
      const blob = extensionsFor(ceremony, input, { write, read: true }).largeBlob ?? {};
      expect('read' in blob && 'write' in blob).toBe(false);
    }
    expect(input.length).toBe(32);
  });
});

describe('DESIGN 32.16 on the model: each value names the one it was built on', () => {
  const of = async (value: Uint8Array) => ({ digest: await valueDigest(value), previous: value.slice(1 + KEY_CHECK_BYTES, 1 + KEY_CHECK_BYTES + 32) });

  test('M10: the name of the value before is under the tag', async () => {
    const w = await world();
    const first = await seal(w.key, w.stream);
    const second = await seal(w.key, w.stream, await valueDigest(first));
    const opened = await openEnvelope(second, w.key);
    expect(opened.ok && same(opened.previous, await valueDigest(first))).toBe(true);
    // A provider that points an honest value at another predecessor breaks the tag.
    const repointed = concat(second.subarray(0, 1 + KEY_CHECK_BYTES), NO_VALUE, second.subarray(1 + KEY_CHECK_BYTES + 32));
    expect(await verdict(repointed, w.key)).toBe('value-mac');
  });

  test('M11: what a browser can tell from the chain: a successor, a lost update, a value put back, and what it cannot tell', async () => {
    const w = await world();
    const v0 = await seal(w.key, w.stream);
    const v1 = await seal(w.key, concat(w.stream, Uint8Array.of(1)), await valueDigest(v0));
    const memory = { last: await valueDigest(v1), seen: [await valueDigest(v0)] };
    expect(lineageOf(await of(v1), memory)).toBe('same');
    // B read v1 and wrote on it.
    expect(lineageOf(await of(await seal(w.key, w.stream, await valueDigest(v1))), memory)).toBe('next');
    // B read v0, never saw v1, and wrote: A's write was replaced unseen.
    const lost = await seal(w.key, concat(w.stream, Uint8Array.of(2)), await valueDigest(v0));
    expect(lineageOf(await of(lost), memory)).toBe('replaced');
    // A provider puts v0 back: authentic, and this browser saw it replaced.
    expect(await verdict(v0, w.key)).toBe('ok');
    expect(lineageOf(await of(v0), memory)).toBe('rolled-back');
    // B wrote twice since: the newest names a value this browser never saw.
    expect(lineageOf(await of(await seal(w.key, w.stream, await valueDigest(lost))), memory)).toBe('unknown');
    // A browser that never saw this passkey has nothing to compare. A value put back looks like any other to it.
    expect(lineageOf(await of(v0), { last: null, seen: [] })).toBe('first');
  });

  test('M15, review F5 (E3), a limit: a replaced write whose only browser is gone is detected by nobody', async () => {
    const w = await world();
    const v0 = await seal(w.key, w.stream);
    // Both read v0. A publishes E (v1), then "Remove from this browser": A's memory and data are gone.
    const v1 = await seal(w.key, concat(w.stream, Uint8Array.of(69)), await valueDigest(v0));
    expect(await verdict(v1, w.key)).toBe('ok');
    // B, whose read of v0 still counts, publishes: v2 is built on v0 and lacks E.
    const v2 = await seal(w.key, concat(w.stream, Uint8Array.of(70)), await valueDigest(v0));
    expect(lineageOf(await of(v2), { last: await valueDigest(v2), seen: [await valueDigest(v0)] })).toBe('same');
    expect(lineageOf(await of(v2), { last: null, seen: [] })).toBe('first');
    // No browser holds v1's name, so no read anywhere reports the loss. E is in its link and in a backup, if either was kept.
  });
});

describe('DESIGN 32.16 on the model, review F2: how long a read counts', () => {
  const MIN = 60_000;
  test('M16: a write does not make the read newer, and the cap is measured from the read', () => {
    expect(READ_CAP_MS).toBe(480 * MIN);
    expect(READ_AWAY_MS).toBe(30 * MIN);
    // The reviewer's tab (E2): a write every 25 minutes, the person never away, here for 16 hours. Under the first design it read once.
    let readAt = 0;
    let reads = 1;
    let writes = 0;
    for (let t = 25 * MIN; t <= 16 * 60 * MIN; t += 25 * MIN) {
      if (!readIsFresh({ readAt, awayFor: 0, now: t })) {
        reads++;
        readAt = t;
      }
      writes++; // answered written: true. It moves the basis's digest and never `readAt`.
    }
    expect(writes).toBe(38);
    expect(reads).toBe(2);
    // A clock that went backwards proves nothing.
    expect(readIsFresh({ readAt: 10, awayFor: 0, now: 9 })).toBe(false);
  });

  test('M16b: the hour-long draft on a phone: asked once more only when the writer left the page for 30 minutes in a row', () => {
    const draft = (aways: number[]) => (readIsFresh({ readAt: 0, awayFor: Math.max(0, ...aways), now: 60 * MIN }) ? 0 : 1);
    expect(draft([])).toBe(0);
    // Six looks at another app of 1 to 5 minutes, the phone locked for 10 while thinking, and a 20-minute call.
    expect(draft([1 * MIN, 2 * MIN, 5 * MIN, 3 * MIN, 1 * MIN, 4 * MIN, 10 * MIN, 20 * MIN])).toBe(0);
    // One meal of 30 minutes or more.
    expect(draft([2 * MIN, 30 * MIN])).toBe(1);
    // Many absences still cost one prompt, at the write: a lapse asks nothing by itself.
    expect(draft([40 * MIN, 30 * MIN, 31 * MIN])).toBe(1);
  });
});

describe('DESIGN 32.19: what the build must still pass', () => {
  test.todo('T-K3, unit 2b: passkey.ts asks for `prf` in armCreate and armRead only (a scan of every extensions object, as vouched-scan pins get())');
  test.todo('T-K4, the switch: Studio keeps the PRF output nowhere: no store, no log, no toJSON() of a read’s credential');
  test.todo('T-K6, the switch: a journey on the virtual authenticator with hasPrf: first visit in 2 prompts, and a second browser lists the entry after 1');
  test.todo('T-K7, the switch: a journey where the second authenticator’s PRF differs: nothing is listed, no "Replace" is offered while its pin is provisional or absent, and the first device’s value is unchanged');
});
