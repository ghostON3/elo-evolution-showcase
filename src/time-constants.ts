/**
 * Canonical time constants for the elo-evolution-v2 monorepo.
 *
 * `@elo/core` is the leaf shared package; everything that needs
 * millisecond-per-unit math (intent parser, view-model timescale,
 * apps/web) imports from here so the values can never drift.
 */

export const MS_PER_MINUTE = 60_000;
export const MS_PER_HOUR = 60 * 60 * 1000;
export const MS_PER_DAY = 24 * MS_PER_HOUR;
export const MS_PER_WEEK = 7 * MS_PER_DAY;
/** Approximate — month projection rounds to the calendar boundary. */
export const MS_PER_MONTH = 30 * MS_PER_DAY;
export const MS_PER_YEAR = 365 * MS_PER_DAY;
