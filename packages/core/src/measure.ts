/**
 * Transport measurement (PROTOCOL.md sections 6 and 7, MP-API-012). Preparation measures the
 * bundle with a reserved proof in place of the real one; publication measures the exact output.
 */
import {
  encodeBase64Url,
  encodeBundleJson,
  formatShareUrl,
  gzip,
  LIMITS,
  sha256,
  type Bundle,
  type Digest,
  type KeyDescriptor,
  type WebAuthnProof,
} from '@manifest/protocol';
import type { LimitDetails } from './envelope';
import type { Diagnostic, OutputFormat } from './wire';

/** The share link, unchecked so it can be measured. The reader origin is injected so local builds produce local links. */
export const shareUrl = (readerOrigin: string, compressed: Uint8Array, edition: Digest | null) =>
  formatShareUrl(compressed, edition, readerOrigin);

export type Encoded = {
  /** The gzip bundle: the `.manifest` file bytes and the URL payload. */
  compressed: Uint8Array;
  canonicalBytes: number;
  url: string;
};

/** Measures without enforcing limits, so `exceeded` can report each one; nothing oversized is emitted. */
export async function encode(bundle: Bundle, readerOrigin: string, edition: Digest | null): Promise<Encoded> {
  const json = encodeBundleJson(bundle);
  const compressed = await gzip(json);
  return { compressed, canonicalBytes: json.length, url: shareUrl(readerOrigin, compressed, edition) };
}

/** Every hard limit the output exceeds in this format. */
export function exceeded(encoded: Encoded, format: OutputFormat): LimitDetails[] {
  const over: LimitDetails[] = [];
  const check = (resource: string, measured: number, allowed: number, unit: LimitDetails['unit']) => {
    if (measured > allowed) over.push({ resource, measured, allowed, unit });
  };
  check('decoded-bundle', encoded.canonicalBytes, LIMITS.bundleDecodedBytes, 'bytes');
  if (format === 'url') {
    check('url-payload', encoded.compressed.length, LIMITS.urlCompressedBytes, 'bytes');
    check('share-url', encoded.url.length, LIMITS.shareUrlCharacters, 'characters');
  } else {
    check('manifest-file', encoded.compressed.length, LIMITS.fileCompressedBytes, 'bytes');
  }
  return over;
}

/** True when only the URL tier is exceeded, so the same content fits a `.manifest` file. */
export const fitsFile = (encoded: Encoded) => exceeded(encoded, 'file').length === 0;

const SIZE_MESSAGES: Readonly<Record<string, (measured: string, allowed: string) => string>> = {
  'decoded-bundle': (m, a) => `The issue would be ${m} bytes, over the ${a}-byte limit.`,
  'url-payload': (m, a) => `The link would carry ${m} compressed bytes, over the ${a}-byte limit.`,
  'share-url': (m, a) => `The link would be ${m} characters long, over the ${a}-character limit.`,
  'manifest-file': (m, a) => `The file would be ${m} bytes, over the ${a}-byte limit.`,
};

/** `images` says the bundle carries asset records, so a smaller image is one way to fit. */
export function sizeDiagnostics(encoded: Encoded, format: OutputFormat, images = false): Diagnostic[] {
  const file = format === 'url' && fitsFile(encoded);
  const instead = images ? (file ? ' Use smaller images, or publish it as a .manifest file instead.' : ' Use smaller or fewer images.') : file ? ' Publish it as a .manifest file instead.' : '';
  const diagnostics: Diagnostic[] = exceeded(encoded, format).map((limit) => ({
    code: 'SIZE_LIMIT',
    message: `${SIZE_MESSAGES[limit.resource]!(limit.measured.toLocaleString('en'), limit.allowed.toLocaleString('en'))}${instead}`,
    fieldPath: '/params/outputFormat',
    severity: 'error',
  }));
  if (format === 'url' && encoded.url.length > LIMITS.shareUrlWarningCharacters && diagnostics.length === 0) {
    diagnostics.push({
      code: 'SHARE_SIZE_WARNING',
      message: `The link is about ${encoded.url.length.toLocaleString('en')} characters long. Some apps cut off links longer than ${LIMITS.shareUrlWarningCharacters.toLocaleString('en')} characters.`,
      fieldPath: null,
      severity: 'warning',
    });
  }
  return diagnostics;
}

/** Reserved space for the real assertion (MP-API-012): a realistic upper size with incompressible bytes. */
const RESERVED_CLIENT_DATA_BYTES = 512;
const RESERVED_SIGNATURE_BYTES = LIMITS.signatureDerBytes;

/** A stand-in proof of reserved size, derived from the commitment so the estimate is deterministic. */
export async function reservedProof(commitmentHash: Digest, key: KeyDescriptor): Promise<WebAuthnProof> {
  const filler = async (length: number) => {
    const out = new Uint8Array(length);
    let block = new TextEncoder().encode(commitmentHash);
    for (let at = 0; at < length; at += 32) {
      block = await sha256(block);
      out.set(block.subarray(0, Math.min(32, length - at)), at);
    }
    return encodeBase64Url(out);
  };
  return {
    profile: 'webauthn-es256-v1',
    purpose: 'snapshot',
    commitmentHash,
    keyId: key.keyId,
    nonce: await filler(32),
    credentialId: key.credentialId,
    clientDataJSON: await filler(RESERVED_CLIENT_DATA_BYTES),
    authenticatorData: await filler(LIMITS.authenticatorDataBytes),
    signature: await filler(RESERVED_SIGNATURE_BYTES),
  };
}
