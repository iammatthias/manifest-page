import { canonicalize, encodeBase64Url, sha256, type JsonValue } from '@manifest/protocol';
import { DOMAINS } from './policy';
import type { Hash, PrintPlan, PrintRecipe, ProofSettings, RecipeWarningProjection, WarningContext } from './types';

const encoder = new TextEncoder();

/** The canonical bytes of a print object: the protocol's JCS subset, integers only. */
export const canonicalBytes = (value: unknown): Uint8Array => encoder.encode(canonicalize(value as JsonValue));

/** `Base64url(SHA-256(domain || 0x00 || canonical(value)))`, the protocol's domain-separated digest. */
export async function domainDigest(domain: string, value: unknown): Promise<Hash> {
  const prefix = encoder.encode(`${domain}\u0000`);
  const body = canonicalBytes(value);
  const bytes = new Uint8Array(prefix.length + body.length);
  bytes.set(prefix);
  bytes.set(body, prefix.length);
  return encodeBase64Url(await sha256(bytes));
}

export const recipeDigest = (recipe: PrintRecipe) => domainDigest(DOMAINS.recipe, recipe);
export const proofDigest = (settings: ProofSettings) => domainDigest(DOMAINS.proof, settings);
export const layoutDigest = (plan: PrintPlan) => domainDigest(DOMAINS.plan, plan);
export const warningDigest = (context: WarningContext) => domainDigest(DOMAINS.warning, context);

/** The recipe with acknowledgments removed, so acknowledging a warning cannot change its ID. */
export function warningProjection(recipe: PrintRecipe): RecipeWarningProjection {
  const { acknowledgedWarnings: _, ...projection } = recipe;
  return projection;
}
