import type { Bit } from '../types.ts';

const HEX_PINS = ['1', '2', '4', '8'] as const;

/** 4-bit hex digit. Any unknown input is X. Pin 1 is the least significant bit. */
export function hexDigit(values: Readonly<Record<string, Bit>>, compId: string): string {
  let n = 0;
  for (let i = 0; i < HEX_PINS.length; i++) {
    const v = values[`${compId}:${HEX_PINS[i]}`];
    if (v !== 0 && v !== 1) return 'X';
    if (v === 1) n |= 1 << i;
  }
  return n.toString(16).toUpperCase();
}

export function bitColor(bit: Bit | undefined): string {
  if (bit === 1) return '#3aa0ff';
  if (bit === 0) return '#b7c0d0';
  return '#ff4d4d';
}
