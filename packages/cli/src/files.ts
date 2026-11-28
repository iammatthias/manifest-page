/**
 * Reading a file the command line was pointed at, never past a cap. The size is checked on the open
 * file before any byte is read, so a huge or damaged file costs no memory to refuse.
 */
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { LIMITS, TREATMENT_LIMITS } from '@manifest/protocol';

/**
 * Everything a project holds must fit one project backup (policy.json `backupDecodedBytes`, 32 MiB of
 * JSON). The project file holds the same JSON indented by two spaces, measured at 1.15 times the
 * compact form; twice the backup limit leaves room for that.
 */
export const PROJECT_FILE_BYTES = 2 * 33_554_432;

/** The caps for each kind of file a command reads. */
export const FILE_CAPS = {
  project: PROJECT_FILE_BYTES,
  /** A lock file holds one owner record of a few hundred bytes. */
  lock: 4_096,
  /** A .manifest file: the verifier refuses anything larger. */
  link: LIMITS.fileCompressedBytes,
  /** A draft is stored in the project file, so a larger Markdown file could never be saved. */
  markdown: PROJECT_FILE_BYTES,
  /** An image file or placeholder: the source image limit. */
  image: TREATMENT_LIMITS.externalBytes,
} as const;

export type Capped = { kind: 'ok'; bytes: Uint8Array } | { kind: 'too-large'; size: number; cap: number };

/** The file's bytes, or `too-large` when it holds more than `cap`. Errors from opening or reading are thrown. */
export function readCapped(path: string, cap: number): Capped {
  const fd = openSync(path, 'r');
  try {
    const size = fstatSync(fd).size;
    if (size > cap) return { kind: 'too-large', size, cap };
    // Only the stated size is read: bytes appended after the check are not taken.
    const bytes = new Uint8Array(size);
    let read = 0;
    while (read < size) {
      const n = readSync(fd, bytes, read, size - read, null);
      if (n === 0) break;
      read += n;
    }
    return { kind: 'ok', bytes: bytes.subarray(0, read) };
  } finally {
    closeSync(fd);
  }
}

/** The file as UTF-8 text, under the same cap. */
export function readCappedText(path: string, cap: number): { kind: 'ok'; text: string } | Extract<Capped, { kind: 'too-large' }> {
  const capped = readCapped(path, cap);
  return capped.kind === 'ok' ? { kind: 'ok', text: new TextDecoder().decode(capped.bytes) } : capped;
}

const megabytes = (bytes: number) => `${Math.ceil(bytes / 2 ** 20)} MB`;

/** One plain line for a refused file. */
export const tooLargeLine = (what: string, capped: { size: number; cap: number }) => `${what} is too large: over ${megabytes(capped.cap)}${capped.size > capped.cap ? `, at ${megabytes(capped.size)}` : ''}.`;
