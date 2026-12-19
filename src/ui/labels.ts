import type { Kind } from '../types.ts';

export const KIND_LABEL: Record<Kind, string> = {
  toggle: 'Toggle Switch',
  button: 'Push Button',
  clock: 'Clock',
  high: 'High Constant',
  low: 'Low Constant',
  bulb: 'Light Bulb',
  hex: 'Hex Digit',
  not: 'NOT',
  and: 'AND',
  or: 'OR',
  xor: 'XOR',
  nand: 'NAND',
  nor: 'NOR',
  xnor: 'XNOR',
  dff: 'D Flip-Flop',
  tff: 'T Flip-Flop',
  jkff: 'JK Flip-Flop',
  key: 'Keyboard Key',
  screen: 'Color Pixel Screen',
  sound: 'Sound Chip',
  note: 'Note',
  ic: 'Integrated Circuit',
};

export type Accent = 'in' | 'out' | 'gate' | 'ff' | 'ic' | 'note';
