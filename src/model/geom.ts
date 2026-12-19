import { screenPinSpecs, screenSize } from '../sim/screen.ts';
import { soundModeOf, soundPinSpecs } from '../sim/sound.ts';
import type { Circuit, Comp, CustomIc, Kind, PinSpec } from '../types.ts';
import { gateInputCount } from '../types.ts';
import { noteBox } from './notes.ts';

export interface PinGeom extends PinSpec {
  x: number;
  y: number;
}

export interface Geom {
  w: number;
  h: number;
  pins: PinGeom[];
  title: string;
}

const PITCH = 24;

const GATE_TITLE: Record<string, string> = {
  not: 'NOT',
  and: 'AND',
  or: 'OR',
  xor: 'XOR',
  nand: 'NAND',
  nor: 'NOR',
  xnor: 'XNOR',
};

function gateSpecs(n: number): PinSpec[] {
  const left = 'ABCDEFGH'
    .slice(0, n)
    .split('')
    .map((id) => ({ id, name: id, dir: 'in' as const, side: 'left' as const }));
  return [...left, { id: 'Y', name: 'Y', dir: 'out', side: 'right' }];
}

export function pinSpecs(comp: Comp, library: readonly CustomIc[]): PinSpec[] {
  switch (comp.kind) {
    case 'toggle':
    case 'button':
    case 'clock':
    case 'key':
      return [{ id: 'Q', name: 'Q', dir: 'out', side: 'right' }];
    case 'screen':
      return screenPinSpecs(screenSize(comp));
    case 'sound':
      return soundPinSpecs(soundModeOf(comp));
    case 'note':
      return [];
    case 'high':
      return [{ id: 'Y', name: '1', dir: 'out', side: 'right' }];
    case 'low':
      return [{ id: 'Y', name: '0', dir: 'out', side: 'right' }];
    case 'bulb':
      return [{ id: 'A', name: 'IN', dir: 'in', side: 'left' }];
    case 'hex':
      return [1, 2, 4, 8].map((w) => ({
        id: String(w),
        name: String(w),
        dir: 'in' as const,
        side: 'left' as const,
      }));
    case 'not':
    case 'and':
    case 'or':
    case 'xor':
    case 'nand':
    case 'nor':
    case 'xnor':
      return gateSpecs(gateInputCount(comp));
    case 'dff':
      return [
        { id: 'PRE', name: "PRE'", dir: 'in', side: 'left' },
        { id: 'D', name: 'D', dir: 'in', side: 'left' },
        { id: 'CLK', name: '>', dir: 'in', side: 'left' },
        { id: 'CLR', name: "CLR'", dir: 'in', side: 'left' },
        { id: 'Q', name: 'Q', dir: 'out', side: 'right' },
        { id: 'QN', name: "Q'", dir: 'out', side: 'right' },
      ];
    case 'tff':
      return [
        { id: 'PRE', name: "PRE'", dir: 'in', side: 'left' },
        { id: 'T', name: 'T', dir: 'in', side: 'left' },
        { id: 'CLK', name: '>', dir: 'in', side: 'left' },
        { id: 'CLR', name: "CLR'", dir: 'in', side: 'left' },
        { id: 'Q', name: 'Q', dir: 'out', side: 'right' },
        { id: 'QN', name: "Q'", dir: 'out', side: 'right' },
      ];
    case 'jkff':
      return [
        { id: 'PRE', name: "PRE'", dir: 'in', side: 'left' },
        { id: 'J', name: 'J', dir: 'in', side: 'left' },
        { id: 'CLK', name: '>', dir: 'in', side: 'left' },
        { id: 'K', name: 'K', dir: 'in', side: 'left' },
        { id: 'CLR', name: "CLR'", dir: 'in', side: 'left' },
        { id: 'Q', name: 'Q', dir: 'out', side: 'right' },
        { id: 'QN', name: "Q'", dir: 'out', side: 'right' },
      ];
    case 'ic': {
      const chip = library.find((c) => c.id === comp.icId);
      if (!chip) return [];
      return chip.pins.map((p) => ({ id: p.id, name: p.name, dir: p.dir, side: p.side }));
    }
    default:
      return [];
  }
}

function titleOf(comp: Comp, library: readonly CustomIc[]): string {
  switch (comp.kind) {
    case 'toggle':
      return 'Switch';
    case 'button':
      return 'Button';
    case 'clock':
      return 'Clock';
    case 'key':
      return 'Key';
    case 'screen':
      return 'Screen';
    case 'sound':
      return 'Sound';
    case 'note':
      return comp.label?.trim() || 'Note';
    case 'high':
      return 'High';
    case 'low':
      return 'Low';
    case 'bulb':
      return 'Bulb';
    case 'hex':
      return 'Hex';
    case 'dff':
      return 'D FF';
    case 'tff':
      return 'T FF';
    case 'jkff':
      return 'JK FF';
    case 'ic':
      return library.find((c) => c.id === comp.icId)?.name ?? 'Missing IC';
    default:
      return GATE_TITLE[comp.kind] ?? comp.kind;
  }
}

function minWidth(kind: Kind): number {
  if (kind === 'high' || kind === 'low') return 76;
  if (kind === 'bulb') return 84;
  if (kind === 'toggle' || kind === 'button' || kind === 'key') return 116;
  if (kind === 'clock') return 116;
  if (kind === 'screen') return 312;
  if (kind === 'sound') return 168;
  if (kind === 'hex') return 108;
  if (kind === 'dff' || kind === 'tff' || kind === 'jkff') return 132;
  if (kind === 'ic') return 156;
  return 108;
}

export function geometry(comp: Comp, library: readonly CustomIc[]): Geom {
  if (comp.kind === 'note') {
    const box = noteBox(comp);
    return { w: box.w, h: box.h, pins: [], title: comp.label?.trim() || 'Note' };
  }
  const specs = pinSpecs(comp, library);
  const title = titleOf(comp, library);
  const left = specs.filter((p) => p.side === 'left');
  const right = specs.filter((p) => p.side === 'right');
  if (comp.kind === 'ic') {
    left.sort((a, b) => pinOrder(comp, library, a.id) - pinOrder(comp, library, b.id));
    right.sort((a, b) => pinOrder(comp, library, a.id) - pinOrder(comp, library, b.id));
  }
  const rows = Math.max(left.length, right.length, 1);
  let h = Math.max(comp.kind === 'bulb' ? 84 : 72, rows * PITCH + 36);
  if (comp.kind === 'screen') h = Math.max(h, 288);
  const maxL = left.reduce((m, p) => Math.max(m, p.name.length), 0);
  const maxR = right.reduce((m, p) => Math.max(m, p.name.length), 0);
  let w = Math.max(
    minWidth(comp.kind),
    Math.ceil(title.length * 7.5 + 32),
    Math.ceil((maxL + maxR) * 7.4 + 40),
  );
  if (comp.kind === 'screen') w = Math.max(w, 312);
  const ys = (n: number) => {
    if (n <= 0) return [];
    const block = n * PITCH;
    const start = (h - block) / 2 + PITCH / 2;
    return Array.from({ length: n }, (_, i) => start + i * PITCH);
  };
  const ly = ys(left.length);
  const ry = ys(right.length);
  return {
    w,
    h,
    title,
    pins: [
      ...left.map((p, i) => ({ ...p, x: 0, y: ly[i] ?? h / 2 })),
      ...right.map((p, i) => ({ ...p, x: w, y: ry[i] ?? h / 2 })),
    ],
  };
}

/** World-space hole the HTML pixel canvas covers. Y grows downward inside it. */
export function screenDisplay(geom: Geom): { x: number; y: number; size: number } {
  const size = Math.max(48, Math.min(240, geom.w - 72, geom.h - 40));
  return {
    x: geom.w - size - 14,
    y: (geom.h - size) / 2,
    size,
  };
}

function pinOrder(comp: Comp, library: readonly CustomIc[], pinId: string): number {
  const chip = library.find((c) => c.id === comp.icId);
  return chip?.pins.find((p) => p.id === pinId)?.order ?? 0;
}

/** Parts whose centers sit inside a selected Note, including notes nested in that note. */
export function expandNoteDrag(circuit: Circuit, library: readonly CustomIc[], ids: readonly string[]): string[] {
  const set = new Set(ids);
  const queue = [...ids];
  while (queue.length > 0) {
    const id = queue.pop();
    const note = circuit.components.find((comp) => comp.id === id);
    if (!note || note.kind !== 'note') continue;
    const box = geometry(note, library);
    for (const comp of circuit.components) {
      if (set.has(comp.id)) continue;
      const body = geometry(comp, library);
      const cx = comp.x + body.w / 2;
      const cy = comp.y + body.h / 2;
      if (cx < note.x || cx > note.x + box.w || cy < note.y || cy > note.y + box.h) continue;
      set.add(comp.id);
      queue.push(comp.id);
    }
  }
  return [...set];
}

/** True when this chip's circuit contains a Sound Chip, including one nested in another chip. */
export function icContainsSound(
  icId: string | undefined,
  library: readonly CustomIc[],
  stack: readonly string[] = [],
): boolean {
  if (!icId || stack.includes(icId)) return false;
  const chip = library.find((item) => item.id === icId);
  if (!chip) return false;
  const next = [...stack, icId];
  return chip.circuit.components.some((comp) => {
    if (comp.kind === 'sound') return true;
    return comp.kind === 'ic' && icContainsSound(comp.icId, library, next);
  });
}
