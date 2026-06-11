import { createHash } from 'node:crypto';

/** SHA-256 hex digest of a UTF-8 string (Node.js built-in, zero deps). */
export function sha256(input: string): string {
  return createHash('sha256').update(input, 'utf8').digest('hex');
}

/**
 * Deterministic, TOTAL serialization for the hash-chain.
 *
 * Rules:
 *   - `undefined` object properties → OMITTED (additive-only schema law)
 *   - `NaN` / `Infinity` / `-Infinity` → REJECTED (silent JSON collision)
 *   - `bigint` → REJECTED (not a legitimate event value)
 *   - Object keys sorted lexicographically (canonical ordering)
 */
export function canonicalize(value: unknown): string {
  if (typeof value === 'bigint') {
    throw new Error(`canonicalize: cannot hash a bigint (${value}n)`);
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
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined)
    .sort();
  const entries = keys.map((k) => `${JSON.stringify(k)}:${canonicalize(obj[k])}`);
  return `{${entries.join(',')}}`;
}

export function hashOf(value: unknown): string {
  return sha256(canonicalize(value));
}
