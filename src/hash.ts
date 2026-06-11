import { sha256 as nobleSha256 } from '@noble/hashes/sha256';

export function sha256(input: string): string {
  const bytes = nobleSha256(new TextEncoder().encode(input));
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]?.toString(16).padStart(2, '0');
  }
  return hex;
}

/**
 * Deterministic, TOTAL serialization for the hash-chain. The output is the
 * exact byte string that gets sha256'd, so two semantically-different events
 * MUST never produce the same string, and no value may silently serialize to
 * invalid JSON. Bare `JSON.stringify` is neither total nor injective for the
 * cases handled explicitly below — see hash.canonicalization.test.ts for the
 * full verdict + policy.
 *
 *   • `undefined` object property  → OMITTED (matches JSON object semantics +
 *     the additive-only schema law: an absent optional field and `field:
 *     undefined` are the same event, so they MUST canonicalize identically).
 *   • `NaN` / `Infinity` / `-Infinity` → REJECTED. Bare JSON collapses all of
 *     them (and a real `null`) to `"null"`, a silent collision. A hash must
 *     never lie about which number it covered.
 *   • `bigint` → REJECTED with a clear message (JSON.stringify throws a cryptic
 *     one on its own; we name the value).
 *   • top-level / non-object `undefined` → REJECTED. `undefined` is not a
 *     legitimate event value.
 */
export function canonicalize(value: unknown): string {
  if (typeof value === 'bigint') {
    throw new Error(`canonicalize: cannot hash a bigint (${value}n); convert to string or number`);
  }
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new Error(`canonicalize: cannot hash non-finite number (${value})`);
  }
  if (value === undefined) {
    throw new Error('canonicalize: cannot hash undefined; omit the field or use null');
  }
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  // Drop keys whose value is `undefined` BEFORE sorting/serializing: they carry
  // no information and (left in) would emit the unquoted literal token
  // `undefined`, producing invalid, non-injective JSON.
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function hashOf(value: unknown): string {
  return sha256(canonicalize(value));
}
