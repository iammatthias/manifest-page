// Built for Node by runtime.test.ts and run there: decodes gzip inputs and inspects the corpus
// file, printing one JSON result. Node's DecompressionStream accepts trailing data, so this is
// where the gzip reader must not depend on the platform.
import { readFileSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { gunzipBounded, inspectBundle, ProtocolError } from '../../src';

const outcome = async (run: () => Promise<unknown>) => {
  try {
    await run();
    return 'accepted';
  } catch (error) {
    return error instanceof ProtocolError ? error.code : `threw ${String(error)}`;
  }
};

const member = new Uint8Array(gzipSync('{"a":1}'));
const junk = new Uint8Array([...member.subarray(0, -8), ...new TextEncoder().encode('JUNKJUNK'), ...member.subarray(-8)]);
const corpus = new Uint8Array(readFileSync(process.argv[2]!));
const result = {
  member: await outcome(() => gunzipBounded(member)),
  junkBeforeTrailer: await outcome(() => gunzipBounded(junk)),
  secondMember: await outcome(() => gunzipBounded(new Uint8Array([...member, ...member]))),
  corpusTwice: await outcome(() => gunzipBounded(new Uint8Array([...corpus, ...corpus]))),
  inspectCorpus: await inspectBundle({ form: 'file', bytes: corpus }, { profile: { origin: 'https://studio.manifest.page', rpId: 'studio.manifest.page' } })
    .then((inspection) => inspection.status, (error) => `threw ${String(error)}`),
};
console.log(JSON.stringify(result));
