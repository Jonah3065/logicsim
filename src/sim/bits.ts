import type { Bit } from '../types.ts';

/** 0 dominates, so unknown data is blocked by a selected-off mux path. */
export function bitAnd(a: Bit, b: Bit): Bit {
  if (a === 0 || b === 0) return 0;
  if (a === 1 && b === 1) return 1;
  return 'X';
}

/** 1 dominates, so unknown data is blocked by a selected-on OR path. */
export function bitOr(a: Bit, b: Bit): Bit {
  if (a === 1 || b === 1) return 1;
  if (a === 0 && b === 0) return 0;
  return 'X';
}

export function bitXor(a: Bit, b: Bit): Bit {
  if (a === 'X' || b === 'X') return 'X';
  return a === b ? 0 : 1;
}

export function bitNot(a: Bit): Bit {
  if (a === 'X') return 'X';
  return a === 0 ? 1 : 0;
}

export function foldAnd(xs: readonly Bit[]): Bit {
  return xs.reduce(bitAnd, 1 as Bit);
}

export function foldOr(xs: readonly Bit[]): Bit {
  return xs.reduce(bitOr, 0 as Bit);
}

export function foldXor(xs: readonly Bit[]): Bit {
  return xs.reduce(bitXor, 0 as Bit);
}

export function resolveDrivers(drivers: readonly Bit[]): Bit {
  if (drivers.length === 0) return 'X';
  let has0 = false;
  let has1 = false;
  let hasX = false;
  for (const d of drivers) {
    if (d === 0) has0 = true;
    else if (d === 1) has1 = true;
    else hasX = true;
  }
  if (has0 && has1) return 'X';
  if (hasX) return 'X';
  if (has0) return 0;
  if (has1) return 1;
  return 'X';
}

/** JK next state. Unknown J/K keeps a bit when every legal case agrees. */
export function jkNext(q: Bit, j: Bit, k: Bit): Bit {
  if (j === 0 && k === 0) return q;
  if (j === 1 && k === 0) return 1;
  if (j === 0 && k === 1) return 0;
  if (j === 1 && k === 1) return bitNot(q);
  if (j === 0 && k === 'X') return q === 0 ? 0 : 'X';
  if (j === 'X' && k === 0) return q === 1 ? 1 : 'X';
  if (j === 1 && k === 'X') return q === 0 ? 1 : 'X';
  if (j === 'X' && k === 1) return q === 1 ? 0 : 'X';
  return 'X';
}
