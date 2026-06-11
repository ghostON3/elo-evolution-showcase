import { hashOf } from './hash';
import type { Event, EventHash, EventWithoutHash } from './types';

export interface ChainResult {
  valid: boolean;
  failedAt?: number | undefined;
  reason?: string | undefined;
}

export function chain<T extends Event>(
  prev: Event | null,
  partial: Omit<T, 'hash' | 'prevHash'> & { prevHash?: EventHash | null },
): T {
  const prevHash = prev?.hash ?? null;
  const withChain = { ...partial, prevHash } as EventWithoutHash<T>;
  const hash = hashOf(withChain) as EventHash;
  return { ...withChain, hash } as T;
}

export function verifyChain(events: Event[]): ChainResult {
  for (let i = 0; i < events.length; i++) {
    // biome-ignore lint/style/noNonNullAssertion: value is guaranteed by iteration over own keys/structure
    const event = events[i]!;
    const expectedPrevHash = i === 0 ? null : events[i - 1]?.hash;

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
