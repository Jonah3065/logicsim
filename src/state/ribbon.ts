import type { Circuit, PinRef, Wire } from '../types.ts';
import { uid } from '../types.ts';

export interface RibbonPin {
  compId: string;
  pinId: string;
  y: number;
}

export function togglePin(group: readonly RibbonPin[], pin: RibbonPin): RibbonPin[] {
  if (group.some((item) => item.compId !== pin.compId)) return [pin];
  const index = group.findIndex((item) => item.compId === pin.compId && item.pinId === pin.pinId);
  if (index >= 0) return group.filter((_, i) => i !== index);
  return [...group, pin];
}

/** Top of the screen first. Equal heights fall back to the pin id. */
export function byTop(pins: readonly RibbonPin[]): RibbonPin[] {
  return [...pins].sort((a, b) => a.y - b.y || (a.pinId < b.pinId ? -1 : a.pinId > b.pinId ? 1 : 0));
}

/** A drag that starts on one of several selected outputs pulls a ribbon, not a single wire. */
export function pinGesture(compId: string, pinId: string, outputs: readonly RibbonPin[]): 'ribbon' | 'wire' {
  return outputs.length >= 2 && outputs.some((pin) => pin.compId === compId && pin.pinId === pinId) ? 'ribbon' : 'wire';
}

/**
 * Pick the inputs a ribbon lands on.
 * A grouped drop of a different length refuses the connection.
 * Otherwise the drop pin and the pins below it are used, and a short run refuses.
 */
export function chooseInputs(
  count: number,
  dropPinId: string,
  grouped: readonly RibbonPin[] | null,
  inputs: readonly RibbonPin[],
): { pins: RibbonPin[] } | { message: string } {
  if (count < 2) return { message: 'Shift-click at least two output pins.' };
  if (grouped && grouped.length > 0) {
    if (grouped.length !== count) {
      return { message: `That group has ${grouped.length} inputs. The ribbon has ${count} outputs.` };
    }
    return { pins: byTop(grouped) };
  }
  const sorted = byTop(inputs);
  const start = sorted.findIndex((pin) => pin.pinId === dropPinId);
  const slice = start >= 0 ? sorted.slice(start, start + count) : [];
  if (slice.length !== count) return { message: `Need ${count} input pins from there downward.` };
  return { pins: slice };
}

function sameEnd(a: PinRef, b: PinRef): boolean {
  return a.compId === b.compId && a.pinId === b.pinId;
}

function pairExists(wires: readonly Wire[], a: PinRef, b: PinRef): boolean {
  return wires.some(
    (wire) => (sameEnd(wire.a, a) && sameEnd(wire.b, b)) || (sameEnd(wire.a, b) && sameEnd(wire.b, a)),
  );
}

/**
 * Add one normal wire per pair. Wires that already join a pair are left untouched,
 * so a ribbon never rewrites an older connection. Nothing is saved when no wire is new.
 */
export function addRibbon(
  circuit: Circuit,
  sources: readonly PinRef[],
  targets: readonly PinRef[],
): { circuit: Circuit; added: number } {
  if (sources.length < 2 || sources.length !== targets.length) return { circuit, added: 0 };
  const bundle = uid('rb');
  const wires = circuit.wires.slice();
  let added = 0;
  for (let i = 0; i < sources.length; i += 1) {
    const a = sources[i];
    const b = targets[i];
    if (!a || !b || sameEnd(a, b) || pairExists(wires, a, b)) continue;
    wires.push({ id: uid('w'), a: { compId: a.compId, pinId: a.pinId }, b: { compId: b.compId, pinId: b.pinId }, bundle });
    added += 1;
  }
  if (added === 0) return { circuit, added: 0 };
  return { circuit: { ...circuit, wires }, added };
}

export function bundleMates(wires: readonly Wire[], wireId: string): string[] {
  const wire = wires.find((item) => item.id === wireId);
  if (!wire) return [];
  if (!wire.bundle) return [wire.id];
  const mates = wires.filter((item) => item.bundle === wire.bundle).map((item) => item.id);
  return mates.length > 0 ? mates : [wire.id];
}

/** Selecting one strand selects the whole cable. Shift-click removes the whole cable. */
export function wireSelection(
  wires: readonly Wire[],
  wireId: string,
  shift: boolean,
  current: readonly string[],
): string[] {
  const mates = bundleMates(wires, wireId);
  if (!shift) return mates;
  const selected = new Set(current);
  if (mates.every((id) => selected.has(id))) return current.filter((id) => !mates.includes(id));
  return [...new Set([...current, ...mates])];
}

export interface RibbonGraphic {
  bundle: string;
  strandIds: string[];
  trunk: { x1: number; y1: number; x2: number; y2: number };
  legs: { x1: number; y1: number; x2: number; y2: number; wireId: string }[];
}

function centroid(points: readonly { x: number; y: number }[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  const n = points.length || 1;
  return { x: x / n, y: y / n };
}

/** Split wires into ordinary curves and ribbons whose two ends are two parts. */
export function layoutRibbons(
  wires: readonly Wire[],
  locate: (ref: PinRef) => { x: number; y: number } | null,
): { loose: Wire[]; ribbons: RibbonGraphic[] } {
  const groups = new Map<string, Wire[]>();
  const loose: Wire[] = [];
  for (const wire of wires) {
    if (!wire.bundle) {
      loose.push(wire);
      continue;
    }
    const list = groups.get(wire.bundle);
    if (list) list.push(wire);
    else groups.set(wire.bundle, [wire]);
  }
  const ribbons: RibbonGraphic[] = [];
  for (const [bundle, group] of groups) {
    const byComp = new Map<string, Map<string, { x: number; y: number; wireId: string }>>();
    let ok = true;
    const put = (ref: PinRef, at: { x: number; y: number }, wireId: string) => {
      let pins = byComp.get(ref.compId);
      if (!pins) {
        pins = new Map();
        byComp.set(ref.compId, pins);
      }
      if (!pins.has(ref.pinId)) pins.set(ref.pinId, { x: at.x, y: at.y, wireId });
    };
    for (const wire of group) {
      const a = locate(wire.a);
      const b = locate(wire.b);
      if (!a || !b) {
        ok = false;
        break;
      }
      put(wire.a, a, wire.id);
      put(wire.b, b, wire.id);
    }
    const ends = [...byComp.values()];
    const left = ends[0];
    const right = ends[1];
    if (!ok || ends.length !== 2 || !left || !right) {
      loose.push(...group);
      continue;
    }
    const leftPins = [...left.values()];
    const rightPins = [...right.values()];
    const a = centroid(leftPins);
    const b = centroid(rightPins);
    ribbons.push({
      bundle,
      strandIds: group.map((wire) => wire.id),
      trunk: { x1: a.x, y1: a.y, x2: b.x, y2: b.y },
      legs: [
        ...leftPins.map((pin) => ({ x1: pin.x, y1: pin.y, x2: a.x, y2: a.y, wireId: pin.wireId })),
        ...rightPins.map((pin) => ({ x1: pin.x, y1: pin.y, x2: b.x, y2: b.y, wireId: pin.wireId })),
      ],
    });
  }
  return { loose, ribbons };
}

export function distToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}
