import { geometry } from '../model/geom.ts';
import { screenPinSpecs, screenSize } from '../sim/screen.ts';
import { soundModeOf, soundPinSpecs } from '../sim/sound.ts';
import type { Circuit, Comp, CustomIc, Doc, IcPin, Kind, PinRef, PinSpec, SoundMode, ViewFrame, Wire } from '../types.ts';
import { gateInputCount, snap, uid } from '../types.ts';

/** Wires and outside parts a Create IC row lights up on the board. */
export interface PinFocus {
  wireIds: readonly string[];
  compIds: readonly string[];
}

export interface DialogPin {
  key: string;
  id: string;
  name: string;
  dir: 'in' | 'out';
  side: 'left' | 'right';
  binding: PinRef;
  /** Other inside pins tied to this same outside source. */
  also?: PinRef[];
  required: boolean;
  include: boolean;
  /** Set when the outside wire is dangling or lands on a part that cannot use it. */
  warning?: string;
  focus?: PinFocus;
}

export function viewKey(doc: Doc): string {
  return doc.view.map((frame) => (frame.kind === 'board' ? 'board' : frame.icId)).join('/');
}

export function currentCircuit(doc: Doc): Circuit {
  const top = doc.view[doc.view.length - 1];
  if (!top || top.kind === 'board') return doc.circuit;
  return doc.library.find((chip) => chip.id === top.icId)?.circuit ?? doc.circuit;
}

export function scopeOf(doc: Doc): string {
  const top = doc.view[doc.view.length - 1];
  if (!top || top.kind === 'board') return 'root';
  return `edit:${top.icId}`;
}

export function ensureView(doc: Doc): Doc {
  const view: ViewFrame[] = [];
  for (const frame of doc.view.length > 0 ? doc.view : [{ kind: 'board' as const }]) {
    if (view.length === 0) {
      view.push({ kind: 'board' });
      if (frame.kind === 'board') continue;
    }
    if (frame.kind === 'chip' && doc.library.some((chip) => chip.id === frame.icId)) {
      view.push(frame);
    } else {
      break;
    }
  }
  if (view.length === 0) view.push({ kind: 'board' });
  return { ...doc, view };
}

export function mapCircuit(doc: Doc, fn: (circuit: Circuit) => Circuit): Doc {
  const top = doc.view[doc.view.length - 1];
  if (!top || top.kind === 'board') return { ...doc, circuit: fn(doc.circuit) };
  return {
    ...doc,
    library: doc.library.map((chip) =>
      chip.id === top.icId ? { ...chip, circuit: fn(chip.circuit) } : chip,
    ),
  };
}

export function withCircuit(doc: Doc, circuit: Circuit): Doc {
  return mapCircuit(doc, () => circuit);
}

export function enterChip(doc: Doc, icId: string): Doc {
  if (!doc.library.some((chip) => chip.id === icId)) return doc;
  return { ...doc, view: [...doc.view, { kind: 'chip', icId }] };
}

export function goToView(doc: Doc, index: number): Doc {
  return { ...doc, view: doc.view.slice(0, Math.max(1, index + 1)) };
}

export function addWire(circuit: Circuit, a: PinRef, b: PinRef): Circuit {
  if (a.compId === b.compId && a.pinId === b.pinId) return circuit;
  const exists = circuit.wires.some(
    (wire) =>
      (wire.a.compId === a.compId &&
        wire.a.pinId === a.pinId &&
        wire.b.compId === b.compId &&
        wire.b.pinId === b.pinId) ||
      (wire.b.compId === a.compId &&
        wire.b.pinId === a.pinId &&
        wire.a.compId === b.compId &&
        wire.a.pinId === b.pinId),
  );
  if (exists) return circuit;
  return { ...circuit, wires: [...circuit.wires, { id: uid('w'), a, b }] };
}

export function deleteParts(circuit: Circuit, compIds: readonly string[], wireIds: readonly string[]): Circuit {
  const comps = new Set(compIds);
  const wires = new Set(wireIds);
  return {
    components: circuit.components.filter((comp) => !comps.has(comp.id)),
    wires: circuit.wires.filter(
      (wire) => !wires.has(wire.id) && !comps.has(wire.a.compId) && !comps.has(wire.b.compId),
    ),
  };
}

export function moveComps(circuit: Circuit, ids: readonly string[], dx: number, dy: number): Circuit {
  if (dx === 0 && dy === 0) return circuit;
  const selected = new Set(ids);
  return {
    ...circuit,
    components: circuit.components.map((comp) =>
      selected.has(comp.id) ? { ...comp, x: comp.x + dx, y: comp.y + dy } : comp,
    ),
  };
}

export function updateComp(circuit: Circuit, id: string, patch: Partial<Comp>): Circuit {
  return {
    ...circuit,
    components: circuit.components.map((comp) => (comp.id === id ? { ...comp, ...patch, id: comp.id } : comp)),
  };
}

export function setInputCount(circuit: Circuit, id: string, count: number): Circuit {
  const comp = circuit.components.find((item) => item.id === id);
  if (!comp || comp.kind === 'not') return circuit;
  const next = Math.min(8, Math.max(2, Math.round(count)));
  const keep = new Set('ABCDEFGH'.slice(0, next).split(''));
  keep.add('Y');
  return {
    components: circuit.components.map((item) => (item.id === id ? { ...item, inputCount: next } : item)),
    wires: circuit.wires.filter((wire) => {
      for (const end of [wire.a, wire.b]) {
        if (end.compId === id && !keep.has(end.pinId)) return false;
      }
      return true;
    }),
  };
}

export function setSoundMode(circuit: Circuit, id: string, mode: SoundMode): Circuit {
  const comp = circuit.components.find((item) => item.id === id);
  if (!comp || comp.kind !== 'sound') return circuit;
  const next = mode === 'chiptune' || mode === 'dac' ? mode : 'synth';
  if (soundModeOf(comp) === next) return circuit;
  const keep = new Set(soundPinSpecs(next).map((pin) => pin.id));
  return {
    components: circuit.components.map((item) => (item.id === id ? { ...item, soundMode: next } : item)),
    wires: circuit.wires.filter((wire) => {
      for (const end of [wire.a, wire.b]) {
        if (end.compId === id && !keep.has(end.pinId)) return false;
      }
      return true;
    }),
  };
}

export function setScreenSize(circuit: Circuit, id: string, resolution: number): Circuit {
  const comp = circuit.components.find((item) => item.id === id);
  if (!comp || comp.kind !== 'screen') return circuit;
  const size = screenSize({ resolution });
  const keep = new Set(screenPinSpecs(size).map((pin) => pin.id));
  return {
    components: circuit.components.map((item) => (item.id === id ? { ...item, resolution: size } : item)),
    wires: circuit.wires.filter((wire) => {
      for (const end of [wire.a, wire.b]) {
        if (end.compId === id && !keep.has(end.pinId)) return false;
      }
      return true;
    }),
  };
}

export function draftsFromChip(chip: CustomIc): DialogPin[] {
  return [...chip.pins]
    .sort((a, b) => (a.side === b.side ? a.order - b.order : a.side === 'left' ? -1 : 1))
    .map((pin) => ({
      key: pin.id,
      id: pin.id,
      name: pin.name,
      dir: pin.dir,
      side: pin.side,
      binding: pin.binding,
      required: false,
      include: true,
    }));
}

const OUTSIDE_KIND: Partial<Record<Kind, string>> = {
  toggle: 'Switch',
  button: 'Button',
  high: 'High',
  low: 'Low',
  bulb: 'Bulb',
  hex: 'Hex',
  screen: 'Screen',
  sound: 'Sound',
  not: 'NOT',
  and: 'AND',
  or: 'OR',
  xor: 'XOR',
  nand: 'NAND',
  nor: 'NOR',
  xnor: 'XNOR',
  dff: 'D FF',
  tff: 'T FF',
  jkff: 'JK FF',
};

function endpointKey(ref: PinRef): string {
  return `${ref.compId}\0${ref.pinId}`;
}

function hzText(hz: number): string {
  const value = Number.isFinite(hz) ? Math.round(hz * 1000) / 1000 : 1;
  return String(value);
}

/** Word used in a pin name. Arrow keys read as Up, Down, Left, and Right. */
function keyWord(code: string): string {
  const arrows: Record<string, string> = {
    ArrowUp: 'Up',
    ArrowDown: 'Down',
    ArrowLeft: 'Left',
    ArrowRight: 'Right',
  };
  if (arrows[code]) return arrows[code];
  if (code.startsWith('Key') && code.length === 4) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  if (code.startsWith('Numpad')) return code.slice(6);
  if (code === 'Space') return 'Space';
  if (code === 'Enter' || code === 'NumpadEnter') return 'Enter';
  return code;
}

function outsidePartName(comp: Comp, pinName: string, library: readonly CustomIc[]): string {
  const many = geometry(comp, library).pins.length > 1;
  const label = comp.label?.trim();
  if (label) return many ? `${label} ${pinName}` : label;
  if (comp.kind === 'clock') return `${hzText(comp.hz ?? 1)}Hz Clock`;
  if (comp.kind === 'key') return `Key ${keyWord(comp.keyCode || 'Space')}`;
  if (comp.kind === 'ic') {
    const chipName = library.find((chip) => chip.id === comp.icId)?.name ?? 'Chip';
    return many ? `${chipName} ${pinName}` : chipName;
  }
  const kindName = OUTSIDE_KIND[comp.kind] ?? comp.kind;
  return many ? `${kindName} ${pinName}` : kindName;
}

function insidePortName(comp: Comp, pinName: string): string {
  const label = comp.label?.trim();
  return label ? `${label}.${pinName}` : pinName;
}

function joinNames(names: readonly string[]): string {
  if (names.length === 0) return '';
  if (names.length === 1) return names[0] ?? '';
  const used = new Map<string, number>();
  const parts = names.map((name) => {
    const seen = (used.get(name) ?? 0) + 1;
    used.set(name, seen);
    return seen === 1 ? name : `${name} ${seen}`;
  });
  if (parts.length === 2) return `${parts[0]} / ${parts[1]}`;
  return `${parts[0]} / ${parts[1]} +${parts.length - 2}`;
}

interface OutsideEnd {
  name: string;
  compId: string;
  dir: 'in' | 'out';
}

interface PinCandidate {
  comp: Comp;
  pin: PinSpec;
  net: string;
  boundary: string[];
}

function pinWarning(
  dir: 'in' | 'out',
  insideOutputs: number,
  drivers: readonly OutsideEnd[],
  sinks: readonly OutsideEnd[],
  bad: number,
): string | undefined {
  if (drivers.length + sinks.length === 0) return 'This wire does not reach a part.';
  if (dir === 'out' && drivers.length > 0) {
    return `Tied to ${drivers[0]?.name ?? 'another output'}, which already drives this wire.`;
  }
  if (dir === 'out' && insideOutputs > 1) return 'This pin ties more than one output together.';
  if (dir === 'in' && drivers.length === 0) {
    const sink = sinks[0]?.name;
    return sink ? `Ends at ${sink}, which does not drive this input.` : 'This wire does not reach a part.';
  }
  if (dir === 'in' && drivers.length > 1) {
    const first = drivers[0]?.name ?? 'one part';
    const second = drivers[1]?.name ?? 'another part';
    if (drivers.length === 2) return `Driven by ${first} and ${second}.`;
    return `Driven by ${first}, ${second}, and ${drivers.length - 2} more.`;
  }
  if (bad > 0) return 'One wire ends on a pin that part does not have.';
  return undefined;
}

export function suggestPins(circuit: Circuit, compIds: readonly string[], library: readonly CustomIc[]): DialogPin[] {
  const selected = new Set(compIds);
  const byId = new Map(circuit.components.map((comp) => [comp.id, comp]));
  const parent = new Map<string, string>();
  const find = (id: string): string => {
    if (!parent.has(id)) parent.set(id, id);
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cur = id;
    while (cur !== root) {
      const next = parent.get(cur)!;
      parent.set(cur, root);
      cur = next;
    }
    return root;
  };
  const union = (a: string, b: string) => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  for (const wire of circuit.wires) union(endpointKey(wire.a), endpointKey(wire.b));

  const candidates: PinCandidate[] = [];
  for (const comp of circuit.components) {
    if (!selected.has(comp.id)) continue;
    // A sound chip or clock that is part of the selection stays inside the package.
    // Its pins are not exported, so the clock keeps ticking at its own frequency.
    if (comp.kind === 'sound' || comp.kind === 'clock' || comp.kind === 'note') continue;
    for (const pin of geometry(comp, library).pins) {
      let external = false;
      let internal = false;
      const boundary: string[] = [];
      for (const wire of circuit.wires) {
        const here =
          (wire.a.compId === comp.id && wire.a.pinId === pin.id) ||
          (wire.b.compId === comp.id && wire.b.pinId === pin.id);
        if (!here) continue;
        const other = wire.a.compId === comp.id && wire.a.pinId === pin.id ? wire.b : wire.a;
        if (selected.has(other.compId)) internal = true;
        else {
          external = true;
          boundary.push(wire.id);
        }
      }
      if (internal && !external) continue;
      const net = external ? find(endpointKey({ compId: comp.id, pinId: pin.id })) : `solo:${comp.id}:${pin.id}`;
      candidates.push({ comp, pin, net, boundary });
    }
  }

  const groups = new Map<string, PinCandidate[]>();
  const order: string[] = [];
  for (const candidate of candidates) {
    if (!groups.has(candidate.net)) {
      groups.set(candidate.net, []);
      order.push(candidate.net);
    }
    groups.get(candidate.net)!.push(candidate);
  }

  const names = new Map<string, number>();
  const drafts: DialogPin[] = [];
  for (const net of order) {
    const members = groups.get(net) ?? [];
    const lead = members[0];
    if (!lead) continue;
    const dir: 'in' | 'out' = members.some((member) => member.pin.dir === 'out') ? 'out' : 'in';
    const primary = members.find((member) => member.pin.dir === dir) ?? lead;
    const boundary = new Set<string>();
    for (const member of members) for (const id of member.boundary) boundary.add(id);

    const drivers: OutsideEnd[] = [];
    const sinks: OutsideEnd[] = [];
    const seenEnds = new Set<string>();
    const compIds: string[] = [];
    const seenComps = new Set<string>();
    let bad = 0;
    for (const wire of circuit.wires) {
      if (!boundary.has(wire.id)) continue;
      const outside = selected.has(wire.a.compId) ? wire.b : wire.a;
      const comp = byId.get(outside.compId);
      const spec = comp?.kind ? geometry(comp, library).pins.find((pin) => pin.id === outside.pinId) : undefined;
      if (!comp || !spec) {
        bad += 1;
        continue;
      }
      const endKey = endpointKey(outside);
      if (seenEnds.has(endKey)) continue;
      seenEnds.add(endKey);
      if (!seenComps.has(comp.id)) {
        seenComps.add(comp.id);
        compIds.push(comp.id);
      }
      const end: OutsideEnd = { name: outsidePartName(comp, spec.name, library), compId: comp.id, dir: spec.dir };
      if (spec.dir === 'out') drivers.push(end);
      else sinks.push(end);
    }

    const namedFrom = drivers.length > 0 ? drivers : sinks;
    const base = joinNames(namedFrom.map((end) => end.name)) || insidePortName(primary.comp, primary.pin.name);
    const seen = (names.get(base) ?? 0) + 1;
    names.set(base, seen);
    const insideOutputs = members.filter((member) => member.pin.dir === 'out').length;
    const warning = boundary.size > 0 ? pinWarning(dir, insideOutputs, drivers, sinks, bad) : undefined;
    const wireIds = [...boundary];
    drafts.push({
      key: uid('p'),
      id: '',
      name: seen === 1 ? base : `${base} ${seen}`,
      dir,
      side: dir === 'in' ? 'left' : 'right',
      binding: { compId: primary.comp.id, pinId: primary.pin.id },
      also:
        members.length > 1
          ? members
              .filter((member) => member !== primary)
              .map((member) => ({ compId: member.comp.id, pinId: member.pin.id }))
          : undefined,
      required: boundary.size > 0,
      include: true,
      warning,
      focus: wireIds.length > 0 || compIds.length > 0 ? { wireIds, compIds } : undefined,
    });
  }
  return drafts;
}

function uniqueId(preferred: string, used: Set<string>): string {
  const base = preferred.trim() || 'P';
  let id = base;
  let n = 2;
  while (used.has(id)) {
    id = `${base}${n}`;
    n += 1;
  }
  used.add(id);
  return id;
}

function orderedIncluded(drafts: readonly DialogPin[]): DialogPin[] {
  const included = drafts.filter((pin) => pin.include || pin.required);
  return [...included.filter((pin) => pin.side === 'left'), ...included.filter((pin) => pin.side === 'right')];
}

export function pinsFromDrafts(drafts: readonly DialogPin[]): IcPin[] {
  const used = new Set<string>();
  const ordered = orderedIncluded(drafts);
  const left = ordered.filter((pin) => pin.side === 'left');
  const right = ordered.filter((pin) => pin.side === 'right');
  return ordered.map((pin) => {
    const sideIndex = (pin.side === 'left' ? left : right).indexOf(pin);
    return {
      id: uniqueId(pin.id || pin.name, used),
      name: pin.name.trim() || pin.id || 'P',
      dir: pin.dir,
      side: pin.side,
      order: sideIndex,
      binding: pin.binding,
    };
  });
}

function cloneComp(comp: Comp, id: string, dx: number, dy: number): Comp {
  return {
    ...comp,
    id,
    x: snap(comp.x + dx),
    y: snap(comp.y + dy),
  };
}

export function createIntegratedCircuit(
  doc: Doc,
  compIds: readonly string[],
  name: string,
  drafts: readonly DialogPin[],
): Doc {
  const circuit = currentCircuit(doc);
  const selectedIds = new Set(compIds);
  const selected = circuit.components.filter((comp) => selectedIds.has(comp.id));
  if (selected.length === 0) return doc;
  let minX = Infinity;
  let minY = Infinity;
  let accX = 0;
  let accY = 0;
  for (const comp of selected) {
    minX = Math.min(minX, comp.x);
    minY = Math.min(minY, comp.y);
    accX += comp.x;
    accY += comp.y;
  }
  const idMap = new Map<string, string>();
  for (const comp of selected) idMap.set(comp.id, uid('c'));
  const innerComps = selected.map((comp) => cloneComp(comp, idMap.get(comp.id)!, 40 - minX, 40 - minY));
  const innerWires: Wire[] = [];
  const bundleMap = new Map<string, string>();
  const external: { inner: PinRef; outer: PinRef }[] = [];
  for (const wire of circuit.wires) {
    const aIn = selectedIds.has(wire.a.compId);
    const bIn = selectedIds.has(wire.b.compId);
    if (aIn && bIn) {
      const cloned: Wire = {
        id: uid('w'),
        a: { compId: idMap.get(wire.a.compId)!, pinId: wire.a.pinId },
        b: { compId: idMap.get(wire.b.compId)!, pinId: wire.b.pinId },
      };
      if (wire.bundle) {
        let mapped = bundleMap.get(wire.bundle);
        if (!mapped) {
          mapped = uid('rb');
          bundleMap.set(wire.bundle, mapped);
        }
        cloned.bundle = mapped;
      }
      innerWires.push(cloned);
    } else if (aIn !== bIn) {
      const inner = aIn ? wire.a : wire.b;
      const outer = aIn ? wire.b : wire.a;
      external.push({ inner, outer });
    }
  }
  const included = orderedIncluded(drafts);
  const pins = pinsFromDrafts(drafts).map((pin) => ({
    ...pin,
    binding: {
      compId: idMap.get(pin.binding.compId) ?? pin.binding.compId,
      pinId: pin.binding.pinId,
    },
  }));
  let inner: Circuit = { components: innerComps, wires: innerWires };
  const byBinding = new Map<string, string>();
  for (let i = 0; i < pins.length; i += 1) {
    const pin = pins[i];
    const draft = included[i];
    if (!pin || !draft) continue;
    byBinding.set(`${pin.binding.compId}:${pin.binding.pinId}`, pin.id);
    for (const extra of draft.also ?? []) {
      const mapped = idMap.get(extra.compId);
      if (!mapped) continue;
      byBinding.set(`${mapped}:${extra.pinId}`, pin.id);
      inner = addWire(inner, pin.binding, { compId: mapped, pinId: extra.pinId });
    }
  }
  const chip: CustomIc = {
    id: uid('ic'),
    name: name.trim() || 'Custom IC',
    pins,
    circuit: inner,
  };
  const instanceId = uid('u');
  const instance: Comp = {
    id: instanceId,
    kind: 'ic',
    icId: chip.id,
    x: snap(accX / selected.length),
    y: snap(accY / selected.length),
  };
  const wires = circuit.wires.filter(
    (wire) => !selectedIds.has(wire.a.compId) && !selectedIds.has(wire.b.compId),
  );
  const seen = new Set<string>();
  for (const link of external) {
    const mapped = idMap.get(link.inner.compId);
    if (!mapped) continue;
    const pinId = byBinding.get(`${mapped}:${link.inner.pinId}`);
    if (!pinId) continue;
    const key = `${pinId}:${link.outer.compId}:${link.outer.pinId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    wires.push({
      id: uid('w'),
      a: { compId: instanceId, pinId },
      b: link.outer,
    });
  }
  const next: Circuit = {
    components: [...circuit.components.filter((comp) => !selectedIds.has(comp.id)), instance],
    wires,
  };
  return mapCircuit({ ...doc, library: [...doc.library, chip] }, () => next);
}

function allCircuits(doc: Doc): Circuit[] {
  return [doc.circuit, ...doc.library.map((chip) => chip.circuit)];
}

export function chipInUse(doc: Doc, chipId: string): boolean {
  return allCircuits(doc).some((circuit) => circuit.components.some((comp) => comp.kind === 'ic' && comp.icId === chipId));
}

function replaceChipPins(doc: Doc, chipId: string, pins: readonly IcPin[]): Doc {
  const valid = new Set(pins.map((pin) => pin.id));
  const scrub = (circuit: Circuit): Circuit => ({
    ...circuit,
    wires: circuit.wires.filter((wire) => {
      for (const end of [wire.a, wire.b]) {
        const comp = circuit.components.find((item) => item.id === end.compId);
        if (comp?.kind === 'ic' && comp.icId === chipId && !valid.has(end.pinId)) return false;
      }
      return true;
    }),
  });
  return {
    ...doc,
    circuit: scrub(doc.circuit),
    library: doc.library.map((chip) =>
      chip.id === chipId ? { ...chip, pins: [...pins], circuit: scrub(chip.circuit) } : { ...chip, circuit: scrub(chip.circuit) },
    ),
  };
}

export function updateChipPins(doc: Doc, chipId: string, drafts: readonly DialogPin[]): Doc {
  return replaceChipPins(doc, chipId, pinsFromDrafts(drafts));
}

function freshName(base: string, used: Set<string>): string {
  const clean = base.trim() || 'Out';
  if (!used.has(clean)) {
    used.add(clean);
    return clean;
  }
  let n = 2;
  while (used.has(`${clean} ${n}`)) n += 1;
  const name = `${clean} ${n}`;
  used.add(name);
  return name;
}

interface ExposedPin {
  pinId: string;
  name: string;
  dir: 'in' | 'out';
  side: 'left' | 'right';
}

/** Pins a part should expose when it is placed inside an open chip. */
function exposedPins(comp: Comp): ExposedPin[] {
  if (comp.kind === 'bulb') {
    return [{ pinId: 'A', name: comp.label?.trim() || 'Bulb', dir: 'out', side: 'right' }];
  }
  if (comp.kind === 'hex') {
    const label = comp.label?.trim();
    return [1, 2, 4, 8].map((bit) => ({
      pinId: String(bit),
      name: label ? `${label} ${bit}` : String(bit),
      dir: 'out',
      side: 'right',
    }));
  }
  if (comp.kind === 'toggle') {
    return [{ pinId: 'Q', name: comp.label?.trim() || 'Switch', dir: 'in', side: 'left' }];
  }
  return [];
}

/** Place a note behind the other parts. Notes have no pins, on the board or inside a chip. */
export function placeNote(doc: Doc, comp: Comp): Doc {
  return mapCircuit(doc, (board) => ({
    ...board,
    components: [comp, ...board.components.filter((item) => item.id !== comp.id)],
  }));
}

/** Place a part on the open circuit. Inside a chip, a bulb, hex digit, or toggle grows pins. */
export function placePart(doc: Doc, comp: Comp): Doc {
  const placed = mapCircuit(doc, (board) => ({
    ...board,
    components: [...board.components, comp],
  }));
  const top = placed.view[placed.view.length - 1];
  const bits = exposedPins(comp);
  if (!top || top.kind !== 'chip' || bits.length === 0) return placed;
  return {
    ...placed,
    library: placed.library.map((chip) => {
      if (chip.id !== top.icId) return chip;
      if (!chip.circuit.components.some((item) => item.id === comp.id)) return chip;
      const names = new Set(chip.pins.map((pin) => pin.name));
      const ids = new Set(chip.pins.map((pin) => pin.id));
      const bound = new Set(chip.pins.filter((pin) => pin.binding.compId === comp.id).map((pin) => pin.binding.pinId));
      const order = {
        left: chip.pins.filter((pin) => pin.side === 'left').reduce((max, pin) => Math.max(max, pin.order), -1),
        right: chip.pins.filter((pin) => pin.side === 'right').reduce((max, pin) => Math.max(max, pin.order), -1),
      };
      const added: IcPin[] = [];
      for (const bit of bits) {
        if (bound.has(bit.pinId)) continue;
        order[bit.side] += 1;
        added.push({
          id: uniqueId(`${bit.dir === 'in' ? 'in' : 'out'}${comp.id}${bit.pinId}`, ids),
          name: freshName(bit.name, names),
          dir: bit.dir,
          side: bit.side,
          order: order[bit.side],
          binding: { compId: comp.id, pinId: bit.pinId },
        });
      }
      return added.length === 0 ? chip : { ...chip, pins: [...chip.pins, ...added] };
    }),
  };
}

/** Delete parts on the open circuit. A probe or a new toggle input also drops the pin it added. */
export function deleteFromView(doc: Doc, compIds: readonly string[], wireIds: readonly string[]): Doc {
  const top = doc.view[doc.view.length - 1];
  const removed = new Set(compIds);
  const open = currentCircuit(doc).components.filter((comp) => removed.has(comp.id));
  const probes = new Set(open.filter((comp) => comp.kind === 'bulb' || comp.kind === 'hex').map((comp) => comp.id));
  const switches = new Set(open.filter((comp) => comp.kind === 'toggle').map((comp) => comp.id));
  const next = mapCircuit(doc, (board) => deleteParts(board, compIds, wireIds));
  if (!top || top.kind !== 'chip' || (probes.size === 0 && switches.size === 0)) return next;
  const chip = next.library.find((item) => item.id === top.icId);
  if (!chip) return next;
  const kept = chip.pins.filter((pin) => {
    if (probes.has(pin.binding.compId)) return false;
    return !(switches.has(pin.binding.compId) && pin.dir === 'in' && pin.binding.pinId === 'Q');
  });
  return kept.length === chip.pins.length ? next : replaceChipPins(next, chip.id, kept);
}

export function renameChipPin(doc: Doc, chipId: string, pinId: string, name: string): Doc {
  const trimmed = name.trim();
  if (!trimmed) return doc;
  return {
    ...doc,
    library: doc.library.map((chip) => {
      if (chip.id !== chipId) return chip;
      if (!chip.pins.some((pin) => pin.id === pinId && pin.name !== trimmed)) return chip;
      return {
        ...chip,
        pins: chip.pins.map((pin) => (pin.id === pinId ? { ...pin, name: trimmed } : pin)),
      };
    }),
  };
}

export function renameChip(doc: Doc, chipId: string, name: string): Doc {
  const trimmed = name.trim();
  if (!trimmed) return doc;
  return {
    ...doc,
    library: doc.library.map((chip) => (chip.id === chipId ? { ...chip, name: trimmed } : chip)),
  };
}

export function deleteChip(doc: Doc, chipId: string): { doc: Doc; error?: string } {
  if (chipInUse(doc, chipId)) {
    return { doc, error: 'That chip is still used on a board. Delete the instances first.' };
  }
  const next = ensureView({
    ...doc,
    library: doc.library.filter((chip) => chip.id !== chipId),
  });
  return { doc: next };
}

export function placementFor(kind: Comp['kind'], icId: string | undefined, library: readonly CustomIc[]): { w: number; h: number } {
  const ghost: Comp = { id: '_', kind, x: 0, y: 0, icId };
  const geom = geometry(ghost, library);
  return { w: geom.w, h: geom.h };
}

export function gateCountLabel(comp: Comp): string {
  if (comp.kind === 'not') return '1';
  return String(gateInputCount(comp));
}
