// VK-4 (factory/reviews/codex-v2-value-key.md): a map member named `__proto__` is an ordinary member.
// Packing and unpacking give back every JSON value of non-negative safe integers unchanged (21.3).
import { expect, test } from 'bun:test';
import { canonicalize, type JsonValue } from '../../src/json';
import { packJson, unpackJson } from '../../src/v2/pack';

const roundTrip = async (value: JsonValue) => new TextDecoder().decode(await unpackJson(await packJson(value)));

for (const text of ['{"__proto__":{}}', '{"__proto__":null}', '{"__proto__":1,"a":[{"__proto__":"x"}]}', '{"constructor":1}']) {
  test(`${text} packs and unpacks unchanged`, async () => {
    const value = JSON.parse(text) as JsonValue;
    const out = await roundTrip(value);
    expect(out).toBe(canonicalize(value));
    const parsed = JSON.parse(out) as object;
    expect(Object.getPrototypeOf(parsed)).toBe(Object.prototype);
  });
}
