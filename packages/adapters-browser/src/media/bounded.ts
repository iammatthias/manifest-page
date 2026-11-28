/**
 * Reading a fetched body no further than a limit (release review R2). The stream is cancelled at
 * the limit, so a site that serves more costs at most one chunk past it. The reader, Studio and the
 * command line read external images through this one function.
 */

/** Reads at most `limit` bytes, cancelling the body there; null when the body is longer. */
export async function readBounded(response: Response, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  if (!response.body) return new Uint8Array(await response.arrayBuffer());
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > limit) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(length);
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}
