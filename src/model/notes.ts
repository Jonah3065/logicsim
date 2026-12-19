import type { Comp } from '../types.ts';

export const NOTE_COLORS = [
  { id: 'amber', fill: 'rgba(255, 196, 64, 0.16)', stroke: '#e6b04a', ink: '#2a1c08' },
  { id: 'green', fill: 'rgba(61, 220, 151, 0.14)', stroke: '#3ddc97', ink: '#062218' },
  { id: 'blue', fill: 'rgba(120, 168, 255, 0.14)', stroke: '#8eb6ff', ink: '#101828' },
  { id: 'red', fill: 'rgba(255, 130, 130, 0.14)', stroke: '#ff8d8d', ink: '#2a1010' },
  { id: 'violet', fill: 'rgba(200, 150, 255, 0.14)', stroke: '#d7a4ff', ink: '#1c1028' },
  { id: 'teal', fill: 'rgba(90, 214, 190, 0.14)', stroke: '#7ee0c6', ink: '#06211c' },
] as const;

export type NoteColorId = (typeof NOTE_COLORS)[number]['id'];

const NOTE_COLOR_IDS: readonly string[] = NOTE_COLORS.map((color) => color.id);

export function isNoteColor(value: string): value is NoteColorId {
  return NOTE_COLOR_IDS.includes(value);
}

export function noteColor(id: string | undefined) {
  return NOTE_COLORS.find((color) => color.id === id) ?? NOTE_COLORS[0];
}

/** Frame size stored on a Note. The title sits inside the top of this box. */
export function noteBox(comp: Comp): { w: number; h: number } {
  const w = typeof comp.w === 'number' && Number.isFinite(comp.w) ? comp.w : 220;
  const h = typeof comp.h === 'number' && Number.isFinite(comp.h) ? comp.h : 140;
  return { w: Math.max(80, w), h: Math.max(64, h) };
}
