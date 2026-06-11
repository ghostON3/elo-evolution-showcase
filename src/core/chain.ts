import { hashOf } from './hash';
import type { BaseEvent, EventHash, EventWithoutHash } from './types';

export interface ChainResult {
  valid: boolean;
  failedAt?: number;
  reason?: string;
}

/**
 * Attach prevHash + hash to an event, creating a chain link.
 * Call with `prev = null` for the genesis event.
 */
export function chain<T extends BaseEvent>(
  prev: BaseEvent | null,
  partial: Omit<T, 'hash' | 'prevHash'>,
): T {
  const prevHash = prev?.hash ?? null;
  const withChain = { ...partial, prevHash } as EventWithoutHash<T>;
  const hash = hashOf(withChain) as EventHash;
  return { ...withChain, hash } as T;
}

/**
 * Walk the chain and verify:
 *   1. Each event's prevHash matches the previous event's hash.
 *   2. Each event's hash matches a fresh recomputation of its content.
 *
 * Any mismatch → tamper detected.
 */
export function verifyChain(events: BaseEvent[]): ChainResult {
  for (let i = 0; i < events.length; i++) {
    const event = events[i]!;
    const expectedPrevHash = i === 0 ? null : events[i - 1]?.hash ?? null;

    if (event.prevHash !== expectedPrevHash) {
      return { valid: false, failedAt: i, reason: 'prevHash mismatch' };
    }

    const { hash, ...rest } = event;
    const recomputed = hashOf(rest);
    if (recomputed !== hash) {
      return { valid: false, failedAt: i, reason: 'hash mismatch (tamper detected)' };
    }
  }
  return { valid: true };
}
