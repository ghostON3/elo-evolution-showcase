/**
 * Glicko-2 rating reducer (Glickman, 2012).
 *
 * Pure: same inputs → bit-identical outputs. No I/O, no Date.now(),
 * no Math.random(), no global state, no time-of-day dependence.
 *
 * Reference: M. E. Glickman, "Example of the Glicko-2 system" (2012).
 */

export const STARTING_RATING = 1500;
export const STARTING_RD = 350;
export const STARTING_VOLATILITY = 0.06;

/** System constant τ — bounds change in volatility. Glickman recommends 0.3..1.2; 0.5 is the canonical default. */
export const SYSTEM_CONSTANT = 0.5;

/** Glicko-2 internal scale conversion factor (≈ 173.7178 = 400 / ln(10)). */
const SCALE = 173.7178;

/** Convergence tolerance for the volatility iteration (Glickman §5.1). */
const VOLATILITY_EPSILON = 0.000_001;

/** Hard cap on RD; an unrated player tops out at STARTING_RD. */
export const MAX_RD = STARTING_RD;

/**
 * Hard cap on the volatility bracket-expansion search (Glickman §5.1, step 2).
 * Mirrors the 1000-iteration cap on the Illinois loop below so neither numeric
 * loop can ever spin unbounded on a pathological input (e.g. a non-canonical τ).
 */
const BRACKET_EXPANSION_MAX = 1000;

export interface Glicko2Rating {
  /** Public rating (default scale, 1500 baseline). */
  r: number;
  /** Rating deviation. */
  rd: number;
  /** Volatility σ (default 0.06). */
  sigma: number;
}

export interface MatchOutcome {
  opponent: Glicko2Rating;
  /** 1 = win, 0.5 = draw, 0 = loss. */
  score: 0 | 0.5 | 1;
}

function g(phi: number): number {
  return 1 / Math.sqrt(1 + (3 * phi * phi) / (Math.PI * Math.PI));
}

function expected(mu: number, muJ: number, phiJ: number): number {
  return 1 / (1 + Math.exp(-g(phiJ) * (mu - muJ)));
}

/**
 * Solve for new volatility σ' via Glickman §5.1's Illinois algorithm.
 * Pure numeric iteration — deterministic, bounded.
 *
 * Exported for direct property/known-answer testing; it is intentionally NOT
 * re-exported from the package barrel, so the public `@elo/core` surface is
 * unchanged. The only production caller is {@link updateRating}, which always
 * passes the canonical positive `tau = SYSTEM_CONSTANT`.
 *
 * Robustness: BOTH numeric loops are capped. The Illinois loop caps at 1000;
 * the bracket-expansion loop now caps at {@link BRACKET_EXPANSION_MAX}. Without
 * the bracket cap, a pathological `tau` (e.g. negative or extreme) makes the
 * probe march the wrong way and `f(a - k·tau) < 0` stays true for ~|709/tau|
 * iterations (hundreds of millions before `exp` overflows) — an effectively
 * unbounded spin. When the bracket cannot be established within the cap the
 * root cannot be solved reliably, so we fall back deterministically to the
 * unchanged input volatility `sigma` rather than returning garbage.
 */
export function newVolatility(
  sigma: number,
  phi: number,
  v: number,
  delta: number,
  tau: number,
): number {
  const a = Math.log(sigma * sigma);
  const f = (x: number): number => {
    const ex = Math.exp(x);
    const num = ex * (delta * delta - phi * phi - v - ex);
    const den = 2 * (phi * phi + v + ex) * (phi * phi + v + ex);
    return num / den - (x - a) / (tau * tau);
  };

  // Bracket the root.
  let A = a;
  let B: number;
  if (delta * delta > phi * phi + v) {
    B = Math.log(delta * delta - phi * phi - v);
  } else {
    let k = 1;
    while (f(a - k * tau) < 0) {
      k += 1;
      if (k > BRACKET_EXPANSION_MAX) {
        // Root not bracketable within the cap (only reachable via a non-canonical
        // tau). No reliable volatility update exists; keep σ unchanged.
        return sigma;
      }
    }
    B = a - k * tau;
  }

  let fA = f(A);
  let fB = f(B);

  // Illinois variant of regula falsi.
  let iterations = 0;
  while (Math.abs(B - A) > VOLATILITY_EPSILON && iterations < 1000) {
    const C = A + ((A - B) * fA) / (fB - fA);
    const fC = f(C);
    if (fC * fB <= 0) {
      A = B;
      fA = fB;
    } else {
      fA = fA / 2;
    }
    B = C;
    fB = fC;
    iterations += 1;
  }

  return Math.exp(A / 2);
}

/**
 * Inactivity decay: φ' = sqrt(φ² + σ²). r and σ unchanged.
 * Apply once per rating period in which the player did not play.
 */
export function decayRD(current: Glicko2Rating): Glicko2Rating {
  const phi = current.rd / SCALE;
  const phiPrime = Math.sqrt(phi * phi + current.sigma * current.sigma);
  const rd = Math.min(SCALE * phiPrime, MAX_RD);
  return { r: current.r, rd, sigma: current.sigma };
}

/**
 * Apply a rating period's worth of match outcomes to `current` and return
 * the new rating triple. With an empty match list this reduces to decayRD.
 */
export function updateRating(
  current: Glicko2Rating,
  matches: readonly MatchOutcome[],
): Glicko2Rating {
  if (matches.length === 0) {
    return decayRD(current);
  }

  // Step 2: convert to Glicko-2 scale.
  const mu = (current.r - 1500) / SCALE;
  const phi = current.rd / SCALE;

  // Step 3: variance v.
  let vInv = 0;
  // Step 4: improvement Δ accumulator.
  let deltaSum = 0;

  for (const m of matches) {
    const muJ = (m.opponent.r - 1500) / SCALE;
    const phiJ = m.opponent.rd / SCALE;
    const gJ = g(phiJ);
    const eJ = expected(mu, muJ, phiJ);
    vInv += gJ * gJ * eJ * (1 - eJ);
    deltaSum += gJ * (m.score - eJ);
  }

  // Guard: a degenerate match set (e.g. ≥1 opponent so distant that the
  // expected score saturates to 0/1, making g²·E·(1−E) underflow to 0) leaves
  // vInv at/near zero. Dividing then yields v = Infinity, which propagates NaN
  // through σ', RD and r — silently corrupting the rating and every downstream
  // replay (INV-7/INV-8). Such a set carries no informative outcome, so it must
  // collapse to the same no-games path as `matches.length === 0`: rating stays
  // put and RD decays.
  if (!Number.isFinite(vInv) || vInv < VOLATILITY_EPSILON) {
    return decayRD(current);
  }

  const v = 1 / vInv;
  const delta = v * deltaSum;

  // Step 5: new volatility.
  const sigmaPrime = newVolatility(current.sigma, phi, v, delta, SYSTEM_CONSTANT);

  // Step 6: pre-period RD.
  const phiStar = Math.sqrt(phi * phi + sigmaPrime * sigmaPrime);

  // Step 7: new RD and rating in Glicko-2 scale.
  const phiPrime = 1 / Math.sqrt(1 / (phiStar * phiStar) + 1 / v);
  const muPrime = mu + phiPrime * phiPrime * deltaSum;

  // Step 8: convert back.
  const r = SCALE * muPrime + 1500;
  const rd = Math.min(SCALE * phiPrime, MAX_RD);

  return { r, rd, sigma: sigmaPrime };
}
