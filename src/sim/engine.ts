import { pinSpecs } from '../model/geom.ts';
import type { Bit, Circuit, Comp, CustomIc, Kind, Memory, MemEntry } from '../types.ts';
import { gateInputCount, isFlipFlop, isGate, isSource } from '../types.ts';
import { bitNot, foldAnd, foldOr, foldXor, jkNext, resolveDrivers } from './bits.ts';
import { ensureScreen, pixelsAreBlank, rgbiIndex, screenBits, screenSize, type ScreenMap } from './screen.ts';
import {
  ensureSound,
  sampleSound,
  soundModeOf,
  type SoundMap,
  type SoundMode,
  type SoundSample,
  type Voice,
} from './sound.ts';

const MAX_PASSES = 64;
/** Edges one clock may take in a single frame. Leftover time is trimmed only after this fills up. */
const MAX_CLOCK_TOGGLES = 16;
export const CLOCK_MAX_HZ = 200;

interface FlatComp {
  path: string;
  viewId?: string;
  kind: Kind;
  inputCount: number;
  hz: number;
  on: boolean;
  screenSize: number;
  doubleBuffer: boolean;
  soundMode: SoundMode | null;
  pins: { id: string; dir: 'in' | 'out' }[];
}

interface Link {
  a: string;
  b: string;
}

export interface FlatNetlist {
  comps: FlatComp[];
  links: Link[];
  viewPin: Map<string, string>;
  pinDir: Map<string, 'in' | 'out'>;
  /** Toggle outputs borrowed as chip inputs. An empty net that contains one reads 0. */
  pullDown: Set<string>;
  dangling: string[];
}

export interface SimResult {
  values: Record<string, Bit>;
  oscillating: boolean;
  screenChanged: boolean;
  voices: Voice[];
  samples: SoundSample[];
}

function blankMem(): MemEntry {
  return { q: 0, prevClk: null, phase: 0, acc: 0 };
}

/** Put every flip-flop, register, and counter back at 0. Clock generators keep their phase. */
export function clearFlipFlopState(memory: Memory): void {
  for (const entry of Object.values(memory)) {
    entry.q = 0;
    entry.prevClk = null;
  }
}

function memOf(memory: Memory, path: string): MemEntry {
  let entry = memory[path];
  if (!entry) {
    entry = blankMem();
    memory[path] = entry;
  }
  return entry;
}

function pinKey(path: string, pinId: string): string {
  return `${path}::${pinId}`;
}

function libMap(library: readonly CustomIc[]): Map<string, CustomIc> {
  return new Map(library.map((chip) => [chip.id, chip]));
}

/** Walk a pin through custom-IC bindings until a primitive pin. */
export function tracePin(
  comp: Comp,
  pinId: string,
  scope: string,
  library: readonly CustomIc[],
  byId: ReadonlyMap<string, CustomIc>,
  stack: string[],
): string | null {
  if (comp.kind !== 'ic') {
    const specs = pinSpecs(comp, library);
    if (!specs.some((p) => p.id === pinId)) return null;
    return pinKey(`${scope}/${comp.id}`, pinId);
  }
  if (!comp.icId || stack.includes(comp.icId)) return null;
  const chip = byId.get(comp.icId);
  if (!chip) return null;
  const pin = chip.pins.find((p) => p.id === pinId);
  if (!pin) return null;
  const inner = chip.circuit.components.find((c) => c.id === pin.binding.compId);
  if (!inner) return null;
  return tracePin(inner, pin.binding.pinId, `${scope}/${comp.id}`, library, byId, [...stack, comp.icId]);
}

export function buildFlat(circuit: Circuit, library: readonly CustomIc[], scope: string): FlatNetlist {
  const byId = libMap(library);
  const comps: FlatComp[] = [];
  const links: Link[] = [];
  const viewPin = new Map<string, string>();
  const pinDir = new Map<string, 'in' | 'out'>();
  const pullDown = new Set<string>();
  const dangling: string[] = [];

  const visit = (current: Circuit, currentScope: string, direct: boolean, stack: string[]) => {
    const hostId = stack[stack.length - 1];
    const host = hostId ? byId.get(hostId) : undefined;
    for (const comp of current.components) {
      // A note is a frame and a caption. It is not a part of the netlist.
      if (comp.kind === 'note') continue;
      const path = `${currentScope}/${comp.id}`;
      if (comp.kind === 'ic') {
        if (comp.icId && !stack.includes(comp.icId)) {
          const chip = byId.get(comp.icId);
          if (chip) visit(chip.circuit, path, false, [...stack, comp.icId]);
        }
      } else {
        const specs = pinSpecs(comp, library);
        // Inside an instance, a toggle bound as a chip input is a pin, not a driver.
        // The chip editor (direct) still lets that switch drive so it can be tested.
        const portInput =
          !direct &&
          comp.kind === 'toggle' &&
          !!host?.pins.some(
            (pin) => pin.dir === 'in' && pin.binding.compId === comp.id && pin.binding.pinId === 'Q',
          );
        const pins = specs.map((spec) => ({
          id: spec.id,
          dir: portInput && spec.id === 'Q' ? ('in' as const) : spec.dir,
        }));
        comps.push({
          path,
          viewId: direct ? comp.id : undefined,
          kind: comp.kind,
          inputCount: gateInputCount(comp),
          hz: comp.hz ?? 1,
          on: !!comp.on,
          screenSize: comp.kind === 'screen' ? screenSize(comp) : 0,
          doubleBuffer: comp.kind === 'screen' && comp.doubleBuffer === true,
          soundMode: comp.kind === 'sound' ? soundModeOf(comp) : null,
          pins,
        });
        for (const spec of pins) pinDir.set(pinKey(path, spec.id), spec.dir);
        if (portInput) pullDown.add(pinKey(path, 'Q'));
      }
      if (direct) {
        for (const spec of pinSpecs(comp, library)) {
          const key = tracePin(comp, spec.id, currentScope, library, byId, stack);
          if (key) viewPin.set(`${comp.id}:${spec.id}`, key);
        }
      }
    }
    const local = new Map(current.components.map((c) => [c.id, c]));
    for (const wire of current.wires) {
      const a = local.get(wire.a.compId);
      const b = local.get(wire.b.compId);
      if (!a || !b) {
        dangling.push(wire.id);
        continue;
      }
      const ka = tracePin(a, wire.a.pinId, currentScope, library, byId, stack);
      const kb = tracePin(b, wire.b.pinId, currentScope, library, byId, stack);
      if (!ka || !kb) {
        dangling.push(wire.id);
        continue;
      }
      if (ka !== kb) links.push({ a: ka, b: kb });
    }
  };

  visit(circuit, scope, true, []);
  return { comps, links, viewPin, pinDir, pullDown, dangling };
}

class UnionFind {
  private parent = new Map<string, string>();

  add(id: string) {
    if (!this.parent.has(id)) this.parent.set(id, id);
  }

  find(id: string): string {
    this.add(id);
    let root = id;
    while (this.parent.get(root) !== root) root = this.parent.get(root)!;
    let cur = id;
    while (cur !== root) {
      const next = this.parent.get(cur)!;
      this.parent.set(cur, root);
      cur = next;
    }
    return root;
  }

  union(a: string, b: string) {
    const ra = this.find(a);
    const rb = this.find(b);
    if (ra !== rb) this.parent.set(ra, rb);
  }
}

interface PinIn {
  v: Bit;
  driven: boolean;
}

function buildNets(flat: FlatNetlist): string[][] {
  const uf = new UnionFind();
  for (const comp of flat.comps) {
    for (const pin of comp.pins) uf.add(pinKey(comp.path, pin.id));
  }
  const known = new Set(flat.pinDir.keys());
  for (const link of flat.links) {
    if (known.has(link.a) && known.has(link.b)) uf.union(link.a, link.b);
  }
  const groups = new Map<string, string[]>();
  for (const key of known) {
    const root = uf.find(key);
    let group = groups.get(root);
    if (!group) {
      group = [];
      groups.set(root, group);
    }
    group.push(key);
  }
  return [...groups.values()];
}

function inputLetters(comp: FlatComp): string[] {
  if (comp.kind === 'not') return ['A'];
  return 'ABCDEFGH'.slice(0, comp.inputCount).split('');
}

function evalGate(comp: FlatComp, read: (pin: string) => Bit): Bit {
  const xs = inputLetters(comp).map((id) => read(id));
  switch (comp.kind) {
    case 'not':
      return bitNot(xs[0] ?? 'X');
    case 'and':
      return foldAnd(xs);
    case 'or':
      return foldOr(xs);
    case 'xor':
      return foldXor(xs);
    case 'nand':
      return bitNot(foldAnd(xs));
    case 'nor':
      return bitNot(foldOr(xs));
    default:
      return bitNot(foldXor(xs));
  }
}

function nextState(comp: FlatComp, q: Bit, read: (pin: string) => Bit): Bit {
  if (comp.kind === 'dff') return read('D');
  if (comp.kind === 'tff') {
    const t = read('T');
    if (t === 0) return q;
    if (t === 1) return bitNot(q);
    return 'X';
  }
  return jkNext(q, read('J'), read('K'));
}

/**
 * Level-sensitive preset/clear. Unconnected PRE' and CLR' act as pull-ups
 * (inactive). A driven 0 asserts. Both asserted is illegal and yields X.
 */
function applyAsync(q: Bit, pre: PinIn, clr: PinIn): Bit {
  const preLevel = pre.driven ? pre.v : 1;
  const clrLevel = clr.driven ? clr.v : 1;
  if (preLevel === 0 && clrLevel === 0) return 'X';
  if (preLevel === 0) return 1;
  if (clrLevel === 0) return 0;
  return q;
}

function sourceBit(comp: FlatComp, memory: Memory, buttonHigh: ReadonlySet<string>): Bit {
  switch (comp.kind) {
    case 'high':
      return 1;
    case 'low':
      return 0;
    case 'toggle':
      return comp.on ? 1 : 0;
    case 'button':
    case 'key':
      return comp.viewId && buttonHigh.has(comp.viewId) ? 1 : 0;
    case 'clock':
      return memOf(memory, comp.path).phase;
    default:
      return 'X';
  }
}

function pinLevel(inState: ReadonlyMap<string, PinIn>, path: string, pin: string): Bit {
  const state = inState.get(pinKey(path, pin));
  if (!state?.driven) return 'X';
  return state.v;
}

/** Store one RGBI pixel. Returns false when a coordinate or color pin is not 0 or 1. */
function paintPixel(buffer: Uint8Array, size: number, level: (pin: string) => Bit): boolean {
  const bits = screenBits(size);
  const coord = (prefix: 'X' | 'Y'): number | null => {
    let value = 0;
    for (let bit = 0; bit < bits; bit++) {
      const sample = level(`${prefix}${1 << bit}`);
      if (sample !== 0 && sample !== 1) return null;
      if (sample === 1) value |= 1 << bit;
    }
    return value;
  };
  const x = coord('X');
  const y = coord('Y');
  if (x === null || y === null) return false;
  const r = level('R');
  const g = level('G');
  const b = level('B');
  const iBit = level('I');
  if (r !== 0 && r !== 1) return false;
  if (g !== 0 && g !== 1) return false;
  if (b !== 0 && b !== 1) return false;
  if (iBit !== 0 && iBit !== 1) return false;
  const index = y * size + x;
  if (index < 0 || index >= buffer.length) return false;
  buffer[index] = rgbiIndex(r, g, b, iBit);
  return true;
}

/**
 * Sample the screen after the settle, so Wr sees post-edge flip-flop outputs.
 * A rising Wr (previous tick 0, including a missing previous, then 1) writes one pixel.
 * Double Buffer off: that write lands on the front buffer, and Clr held high clears it.
 * Double Buffer on: the write lands on the back buffer while Clr is 0. A rising Clr
 * copies the back buffer onto the front buffer, then clears the back buffer.
 * The Wr edge is consumed either way.
 */
function updateScreens(flat: FlatNetlist, screens: ScreenMap, inState: ReadonlyMap<string, PinIn>): boolean {
  let changed = false;
  for (const comp of flat.comps) {
    if (comp.kind !== 'screen' || comp.screenSize <= 0) continue;
    const size = comp.screenSize;
    const mem = ensureScreen(screens, comp.path, size);
    const level = (pin: string) => pinLevel(inState, comp.path, pin);

    const wrBit = level('Wr');
    const wr: 0 | 1 | null = wrBit === 0 || wrBit === 1 ? wrBit : null;
    const prevWr: 0 | 1 = mem.prevWr === 1 ? 1 : 0;
    const wrRising = prevWr === 0 && wr === 1;
    if (wr !== null) mem.prevWr = wr;

    const clrBit = level('Clr');
    const clr: 0 | 1 | null = clrBit === 0 || clrBit === 1 ? clrBit : null;
    const prevClr: 0 | 1 = mem.prevClr === 1 ? 1 : 0;
    const clrRising = prevClr === 0 && clr === 1;
    if (clr !== null) mem.prevClr = clr;

    if (comp.doubleBuffer) {
      if (wrRising && clr === 0) paintPixel(mem.backBuffer, size, level);
      if (clrRising) {
        mem.frontBuffer.set(mem.backBuffer);
        mem.backBuffer.fill(0);
        changed = true;
      }
      continue;
    }

    if (clr === 1 && !pixelsAreBlank(mem.frontBuffer)) {
      mem.frontBuffer.fill(0);
      changed = true;
    }
    if (wrRising && clr !== 1 && paintPixel(mem.frontBuffer, size, level)) changed = true;
  }
  return changed;
}

function updateSounds(
  flat: FlatNetlist,
  sounds: SoundMap,
  inState: ReadonlyMap<string, PinIn>,
): { voices: Voice[]; samples: SoundSample[] } {
  const voices: Voice[] = [];
  const samples: SoundSample[] = [];
  for (const comp of flat.comps) {
    if (comp.kind !== 'sound' || !comp.soundMode) continue;
    const mem = ensureSound(sounds, comp.path);
    const sampled = sampleSound(
      { path: comp.path, soundMode: comp.soundMode },
      mem,
      (pin) => pinLevel(inState, comp.path, pin),
    );
    voices.push(...sampled.voices);
    if (sampled.sample) samples.push(sampled.sample);
  }
  return { voices, samples };
}

function settle(
  flat: FlatNetlist,
  memory: Memory,
  buttonHigh: ReadonlySet<string>,
  screens: ScreenMap,
  sounds: SoundMap,
): {
  oscillating: boolean;
  netValue: Map<string, Bit>;
  screenChanged: boolean;
  voices: Voice[];
  samples: SoundSample[];
} {
  const nets = buildNets(flat);
  const outVal = new Map<string, Bit>();
  const inState = new Map<string, PinIn>();
  const netValue = new Map<string, Bit>();
  const gates = flat.comps.filter((c) => isGate(c.kind));
  const flops = flat.comps.filter((c) => isFlipFlop(c.kind));
  const sources = flat.comps.filter((c) => isSource(c.kind));

  const read = (comp: FlatComp, pin: string): Bit => inState.get(pinKey(comp.path, pin))?.v ?? 'X';
  const readIn = (comp: FlatComp, pin: string): PinIn =>
    inState.get(pinKey(comp.path, pin)) ?? { v: 'X', driven: false };

  const writeQ = (comp: FlatComp, q: Bit) => {
    outVal.set(pinKey(comp.path, 'Q'), q);
    outVal.set(pinKey(comp.path, 'QN'), bitNot(q));
  };

  for (const comp of sources) {
    const out = comp.pins.find((p) => p.dir === 'out');
    if (out) outVal.set(pinKey(comp.path, out.id), sourceBit(comp, memory, buttonHigh));
  }
  for (const comp of gates) outVal.set(pinKey(comp.path, 'Y'), 'X');
  for (const comp of flops) writeQ(comp, memOf(memory, comp.path).q);

  const applyNets = () => {
    for (const net of nets) {
      const drivers: Bit[] = [];
      let pulled = false;
      for (const key of net) {
        if (flat.pinDir.get(key) === 'out') drivers.push(outVal.get(key) ?? 'X');
        else if (flat.pullDown.has(key)) pulled = true;
      }
      // No driver on a toggle input pin reads 0, so boards made before the pin existed stay Low.
      const value = drivers.length === 0 && pulled ? 0 : resolveDrivers(drivers);
      const driven = drivers.length > 0 || pulled;
      for (const key of net) {
        netValue.set(key, value);
        if (flat.pinDir.get(key) === 'in') inState.set(key, { v: value, driven });
      }
    }
  };

  const evalGates = (): boolean => {
    let changed = false;
    for (const comp of gates) {
      const y = evalGate(comp, (pin) => read(comp, pin));
      const key = pinKey(comp.path, 'Y');
      if (outVal.get(key) !== y) {
        outVal.set(key, y);
        changed = true;
      }
    }
    return changed;
  };

  const evalAsync = (): boolean => {
    let changed = false;
    for (const comp of flops) {
      const entry = memOf(memory, comp.path);
      const q = applyAsync(entry.q, readIn(comp, 'PRE'), readIn(comp, 'CLR'));
      if (q !== entry.q) {
        entry.q = q;
        changed = true;
      }
      if (outVal.get(pinKey(comp.path, 'Q')) !== q || outVal.get(pinKey(comp.path, 'QN')) !== bitNot(q)) {
        writeQ(comp, q);
        changed = true;
      }
    }
    return changed;
  };

  let stable = false;
  for (let pass = 0; pass < MAX_PASSES; pass++) {
    applyNets();
    const gatesChanged = evalGates();
    const asyncChanged = evalAsync();
    if (!gatesChanged && !asyncChanged) {
      stable = true;
      break;
    }
  }

  let oscillating = false;
  if (!stable) {
    for (const comp of gates) outVal.set(pinKey(comp.path, 'Y'), 'X');
    let settled = false;
    for (let pass = 0; pass < MAX_PASSES; pass++) {
      applyNets();
      if (!evalGates() && !evalAsync()) {
        settled = true;
        break;
      }
    }
    oscillating = !settled;
    if (!settled) {
      for (const comp of gates) outVal.set(pinKey(comp.path, 'Y'), 'X');
      applyNets();
    }
  }

  const localPrev = new Map<string, 0 | 1 | null>();
  for (const comp of flops) localPrev.set(comp.path, memOf(memory, comp.path).prevClk);
  const fired = new Set<string>();

  for (let pass = 0; pass < MAX_PASSES; pass++) {
    applyNets();
    let changed = false;
    for (const comp of flops) {
      const entry = memOf(memory, comp.path);
      const clkIn = readIn(comp, 'CLK');
      const clk = clkIn.driven ? clkIn.v : 'X';
      const prev = localPrev.get(comp.path) ?? null;
      let q = entry.q;
      if (prev === null) {
        if (clk === 0 || clk === 1) localPrev.set(comp.path, clk);
      } else if (!fired.has(comp.path) && prev === 0 && clk === 1) {
        q = nextState(comp, q, (pin) => read(comp, pin));
        fired.add(comp.path);
        localPrev.set(comp.path, 1);
      } else if (clk === 0 || clk === 1) {
        localPrev.set(comp.path, clk);
      }
      q = applyAsync(q, readIn(comp, 'PRE'), readIn(comp, 'CLR'));
      if (q !== entry.q) {
        entry.q = q;
        changed = true;
      }
      const qn = bitNot(q);
      if (outVal.get(pinKey(comp.path, 'Q')) !== q || outVal.get(pinKey(comp.path, 'QN')) !== qn) {
        writeQ(comp, q);
        changed = true;
      }
    }
    if (evalGates()) changed = true;
    if (!changed) break;
  }

  for (const comp of flops) {
    const prev = localPrev.get(comp.path);
    if (prev === 0 || prev === 1) memOf(memory, comp.path).prevClk = prev;
  }
  applyNets();
  const screenChanged = updateScreens(flat, screens, inState);
  const heard = updateSounds(flat, sounds, inState);
  return { oscillating, netValue, screenChanged, voices: heard.voices, samples: heard.samples };
}

function project(flat: FlatNetlist, netValue: ReadonlyMap<string, Bit>): Record<string, Bit> {
  const values: Record<string, Bit> = {};
  for (const [viewKey, primKey] of flat.viewPin) values[viewKey] = netValue.get(primKey) ?? 'X';
  return values;
}

function addTime(flat: FlatNetlist, memory: Memory, dtMs: number) {
  const dt = Math.max(0, Math.min(100, dtMs));
  if (dt === 0) return;
  for (const comp of flat.comps) {
    if (comp.kind !== 'clock') continue;
    memOf(memory, comp.path).acc += dt;
  }
}

function clockHz(hz: number): number {
  return Math.min(CLOCK_MAX_HZ, Math.max(0.1, hz || 1));
}

function halfPeriod(hz: number): number {
  return 500 / clockHz(hz);
}

function toggleReady(flat: FlatNetlist, memory: Memory): boolean {
  let any = false;
  for (const comp of flat.comps) {
    if (comp.kind !== 'clock') continue;
    const entry = memOf(memory, comp.path);
    const half = halfPeriod(comp.hz);
    if (entry.acc >= half) {
      entry.acc -= half;
      entry.phase = entry.phase === 1 ? 0 : 1;
      any = true;
    }
  }
  return any;
}

/** After the per-frame edge budget is spent, keep at most one more edge of leftover time. */
function capClockBacklog(flat: FlatNetlist, memory: Memory) {
  for (const comp of flat.comps) {
    if (comp.kind !== 'clock') continue;
    const entry = memOf(memory, comp.path);
    const half = halfPeriod(comp.hz);
    if (entry.acc > half) entry.acc = half;
  }
}

export function runFrame(
  circuit: Circuit,
  library: readonly CustomIc[],
  memory: Memory,
  buttonHigh: ReadonlySet<string>,
  dtMs: number,
  scope: string,
  frozen = false,
  screens: ScreenMap = {},
  sounds: SoundMap = new Map(),
): SimResult {
  const flat = buildFlat(circuit, library, scope);
  if (!frozen) addTime(flat, memory, dtMs);
  let tick = settle(flat, memory, buttonHigh, screens, sounds);
  if (!frozen) {
    let guard = 0;
    while (guard < MAX_CLOCK_TOGGLES && toggleReady(flat, memory)) {
      guard += 1;
      const next = settle(flat, memory, buttonHigh, screens, sounds);
      tick = {
        oscillating: tick.oscillating || next.oscillating,
        netValue: next.netValue,
        screenChanged: tick.screenChanged || next.screenChanged,
        voices: next.voices,
        samples: [...tick.samples, ...next.samples],
      };
    }
    if (guard >= MAX_CLOCK_TOGGLES) capClockBacklog(flat, memory);
  }
  return {
    values: project(flat, tick.netValue),
    oscillating: tick.oscillating,
    screenChanged: tick.screenChanged,
    voices: tick.voices,
    samples: tick.samples,
  };
}

export function evaluate(
  circuit: Circuit,
  library: readonly CustomIc[],
  memory: Memory,
  buttonHigh: ReadonlySet<string> = new Set(),
  scope = 'root',
  screens: ScreenMap = {},
  sounds: SoundMap = new Map(),
): SimResult {
  return runFrame(circuit, library, memory, buttonHigh, 0, scope, true, screens, sounds);
}

export function validateLibrary(library: readonly CustomIc[]): string[] {
  const errors: string[] = [];
  const byId = libMap(library);
  for (const chip of library) {
    const flat = buildFlat(chip.circuit, library, 'chk');
    if (flat.dangling.length > 0) {
      errors.push(`${chip.name} has ${flat.dangling.length} dangling wire(s)`);
    }
    const host: Comp = { id: 'host', kind: 'ic', icId: chip.id, x: 0, y: 0 };
    for (const pin of chip.pins) {
      const key = tracePin(host, pin.id, 'wrap', library, byId, []);
      if (!key) {
        errors.push(`${chip.name} pin ${pin.name} does not resolve`);
        continue;
      }
      const resolved = flat.pinDir.get(key.replace(/^wrap\/host/, 'chk'));
      const inner = chip.circuit.components.find((comp) => comp.id === pin.binding.compId);
      const portToggle =
        pin.dir === 'in' && resolved === 'out' && inner?.kind === 'toggle' && pin.binding.pinId === 'Q';
      if (!resolved) {
        errors.push(`${chip.name} pin ${pin.name} is not a primitive pin`);
      } else if (resolved !== pin.dir && !portToggle) {
        errors.push(`${chip.name} pin ${pin.name} binds a ${resolved} but is marked ${pin.dir}`);
      }
    }
  }
  return errors;
}
