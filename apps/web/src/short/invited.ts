// Who may make short links, as Studio asks it (DESIGN 34.15): the Worker answers one list of tags for
// everyone and Studio looks for its own in it, so an account that is not invited sends nothing that
// names it. A tag is a hash of a public ID: anyone who knows an ID can look it up, as 34.5 accepts.
import { encodeBase64Url, sha256 } from '@manifest/protocol';

const TAG_BYTES = 16;

export const invitedTag = async (publisher: string): Promise<string> =>
  encodeBase64Url((await sha256(new TextEncoder().encode(`mp-short-invited-v1|${publisher}`))).slice(0, TAG_BYTES));
