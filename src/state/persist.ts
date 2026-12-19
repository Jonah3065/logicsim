import { buildDemo, primeDemo } from '../model/demo.ts';
import { buildPack, mergePack } from '../model/library.ts';
import { isNoteColor } from '../model/notes.ts';
import { buildPaddle } from '../model/paddle.ts';
import {
  base64ToBytes,
  blankScreen,
  encodeScreens,
  isScreenSize,
  type ScreenMap,
} from '../sim/screen.ts';
import type { Bit, Circuit, Comp, CustomIc, Doc, IcPin, Kind, Memory, MemEntry, ViewFrame, Wire } from '../types.ts';
import { KINDS, STORAGE_KEY } from '../types.ts';
import { ensureView } from './doc.ts';

export interface WorkspaceFile {
  kind: 'logicsim-workspace';
  version: 1;
  doc: Doc;
  memory: Memory;
  screens?: ReturnType<typeof encodeScreens>;
}

export interface LibraryFile {
  kind: 'logicsim-library';
  version: 1;
  chips: CustomIc[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

function isKind(value: unknown): value is Kind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value);
}

function sanitizePin(value: unknown): IcPin | null {
  if (!isRecord(value)) return null;
  const binding = value.binding;
  if (!isRecord(binding) || typeof binding.compId !== 'string' || typeof binding.pinId !== 'string') return null;
  if (typeof value.id !== 'string' || typeof value.name !== 'string') return null;
  if (value.dir !== 'in' && value.dir !== 'out') return null;
  if (value.side !== 'left' && value.side !== 'right') return null;
  return {
    id: value.id,
    name: value.name,
    dir: value.dir,
    side: value.side,
    order: typeof value.order === 'number' ? value.order : 0,
    binding: { compId: binding.compId, pinId: binding.pinId },
  };
}

function finite(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function sanitizeComp(value: unknown): Comp | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0 || !isKind(value.kind)) return null;
  const comp: Comp = {
    id: value.id,
    kind: value.kind,
    x: finite(value.x) ?? 0,
    y: finite(value.y) ?? 0,
  };
  if (typeof value.inputCount === 'number') comp.inputCount = value.inputCount;
  if (typeof value.icId === 'string') comp.icId = value.icId;
  if (typeof value.label === 'string') comp.label = value.label;
  if (value.kind === 'clock') comp.hz = finite(value.hz) ?? 1;
  if (value.kind === 'toggle') comp.on = value.on === true;
  if (value.kind === 'key') {
    comp.keyCode =
      typeof value.keyCode === 'string' && /^[A-Za-z0-9]{1,32}$/.test(value.keyCode) ? value.keyCode : 'Space';
  }
  if (value.kind === 'screen') {
    const resolution = finite(value.resolution);
    comp.resolution = resolution !== null && isScreenSize(resolution) ? resolution : 16;
    comp.doubleBuffer = value.doubleBuffer === true;
  }
  if (value.kind === 'sound') {
    comp.soundMode = value.soundMode === 'chiptune' || value.soundMode === 'dac' ? value.soundMode : 'synth';
  }
  if (value.kind === 'note') {
    const w = finite(value.w);
    const h = finite(value.h);
    comp.w = w === null ? 220 : Math.min(20000, Math.max(80, w));
    comp.h = h === null ? 140 : Math.min(20000, Math.max(64, h));
    comp.color = typeof value.color === 'string' && isNoteColor(value.color) ? value.color : 'amber';
    if (typeof value.description === 'string') {
      const text = value.description.trim().slice(0, 240);
      if (text) comp.description = text;
    }
  }
  return comp;
}

function sanitizeCircuit(value: unknown): Circuit {
  if (!isRecord(value)) return { components: [], wires: [] };
  const components = Array.isArray(value.components)
    ? value.components.map(sanitizeComp).filter((comp): comp is Comp => !!comp)
    : [];
  const ids = new Set(components.map((comp) => comp.id));
  const wires = Array.isArray(value.wires)
    ? value.wires.flatMap((wire) => {
        if (!isRecord(wire) || typeof wire.id !== 'string') return [];
        const a = wire.a;
        const b = wire.b;
        if (!isRecord(a) || !isRecord(b)) return [];
        if (typeof a.compId !== 'string' || typeof a.pinId !== 'string') return [];
        if (typeof b.compId !== 'string' || typeof b.pinId !== 'string') return [];
        if (!ids.has(a.compId) || !ids.has(b.compId)) return [];
        const next: Wire = {
          id: wire.id,
          a: { compId: a.compId, pinId: a.pinId },
          b: { compId: b.compId, pinId: b.pinId },
        };
        if (typeof wire.bundle === 'string' && wire.bundle.length > 0) next.bundle = wire.bundle;
        return [next];
      })
    : [];
  return { components, wires };
}

function sanitizeChip(value: unknown): CustomIc | null {
  if (!isRecord(value) || typeof value.id !== 'string' || value.id.length === 0) return null;
  const pins = Array.isArray(value.pins) ? value.pins.map(sanitizePin).filter((pin): pin is IcPin => !!pin) : [];
  const chip: CustomIc = {
    id: value.id,
    name: typeof value.name === 'string' && value.name.length > 0 ? value.name : 'Custom IC',
    pins,
    circuit: sanitizeCircuit(value.circuit),
  };
  if (typeof value.pack === 'string') chip.pack = value.pack;
  return chip;
}

export function sanitizeMemory(value: unknown): Memory {
  if (!isRecord(value)) return {};
  const memory: Memory = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!isRecord(raw)) continue;
    // Unknown is not restored. A flip-flop that was saved as X comes back at 0.
    const q: Bit = raw.q === 0 || raw.q === 1 ? raw.q : 0;
    const prevClk = raw.prevClk === 0 || raw.prevClk === 1 ? raw.prevClk : null;
    const entry: MemEntry = {
      q,
      prevClk,
      phase: raw.phase === 1 ? 1 : 0,
      acc: typeof raw.acc === 'number' && Number.isFinite(raw.acc) ? raw.acc : 0,
    };
    memory[key] = entry;
  }
  return memory;
}

function sanitizeDoc(value: unknown): Doc | null {
  if (!isRecord(value)) return null;
  const library = Array.isArray(value.library)
    ? value.library.map(sanitizeChip).filter((chip): chip is CustomIc => !!chip)
    : [];
  const circuit = sanitizeCircuit(value.circuit);
  const view: ViewFrame[] = Array.isArray(value.view)
    ? value.view.flatMap((frame): ViewFrame[] => {
        if (!isRecord(frame)) return [];
        if (frame.kind === 'board') return [{ kind: 'board' }];
        if (frame.kind === 'chip' && typeof frame.icId === 'string') return [{ kind: 'chip', icId: frame.icId }];
        return [];
      })
    : [{ kind: 'board' }];
  return ensureView({ library, circuit, view: view.length > 0 ? view : [{ kind: 'board' }] });
}

export function sanitizeScreens(value: unknown): ScreenMap {
  if (!isRecord(value)) return {};
  const screens: ScreenMap = {};
  for (const [key, raw] of Object.entries(value)) {
    if (!isRecord(raw) || typeof raw.size !== 'number' || !isScreenSize(raw.size)) continue;
    const prevWr = raw.prevWr === 0 || raw.prevWr === 1 ? raw.prevWr : null;
    const entry = blankScreen(raw.size);
    entry.prevWr = prevWr;
    entry.prevClr = raw.prevClr === 1 ? 1 : 0;
    const copy = (text: unknown, dest: Uint8Array) => {
      const bytes = typeof text === 'string' ? base64ToBytes(text) : null;
      if (!bytes || bytes.length !== dest.length) return;
      for (let i = 0; i < dest.length; i++) dest[i] = (bytes[i] ?? 0) & 15;
    };
    copy(raw.pixels, entry.frontBuffer);
    copy(raw.back, entry.backBuffer);
    screens[key] = entry;
  }
  return screens;
}

export function parseWorkspace(value: unknown): { doc: Doc; memory: Memory; screens: ScreenMap } | null {
  if (!isRecord(value)) return null;
  // A library file must fall through to parseLibrary. Any other file version is migrated in place.
  if (value.kind === 'logicsim-library') return null;
  if (value.kind !== undefined && value.kind !== 'logicsim-workspace') return null;
  const doc = sanitizeDoc(value.doc);
  if (!doc) return null;
  return { doc, memory: sanitizeMemory(value.memory), screens: sanitizeScreens(value.screens) };
}

export function parseLibrary(value: unknown): CustomIc[] | null {
  if (!isRecord(value)) return null;
  const chips = Array.isArray(value.chips) ? value.chips : Array.isArray(value.library) ? value.library : null;
  if (!chips) return null;
  const parsed = chips.map(sanitizeChip).filter((chip): chip is CustomIc => !!chip);
  return parsed.length > 0 ? parsed : null;
}

export function workspaceFile(doc: Doc, memory: Memory, screens: ScreenMap = {}): WorkspaceFile {
  const encoded = encodeScreens(screens);
  const file: WorkspaceFile = { kind: 'logicsim-workspace', version: 1, doc, memory };
  if (Object.keys(encoded).length > 0) file.screens = encoded;
  return file;
}

export function libraryFile(chips: readonly CustomIc[]): LibraryFile {
  return { kind: 'logicsim-library', version: 1, chips: [...chips] };
}

export interface LoadedWorkspace {
  doc: Doc;
  memory: Memory;
  screens: ScreenMap;
  fresh: boolean;
  /** A saved string is present but unreadable. Leave that string alone until the user edits. */
  keepStored: boolean;
  /** An empty saved board was opened as the paddle. */
  openedPaddle: boolean;
}

/** Adds pack chips this version introduced. An empty board opens the paddle. Custom chips stay. */
export function restoreWorkspace(parsed: { doc: Doc; memory: Memory; screens: ScreenMap }): {
  doc: Doc;
  memory: Memory;
  screens: ScreenMap;
} {
  const library = mergePack(parsed.doc.library);
  if (parsed.doc.circuit.components.length === 0) {
    return {
      doc: ensureView({ library, circuit: buildPaddle(library), view: [{ kind: 'board' }] }),
      memory: {},
      screens: {},
    };
  }
  return {
    doc: ensureView({ ...parsed.doc, library }),
    memory: parsed.memory,
    screens: parsed.screens,
  };
}

/** Cloud copy of a board. An empty circuit stays empty instead of becoming the paddle. */
export function adoptWorkspace(parsed: { doc: Doc; memory: Memory; screens: ScreenMap }): {
  doc: Doc;
  memory: Memory;
  screens: ScreenMap;
} {
  return {
    doc: ensureView({ ...parsed.doc, library: mergePack(parsed.doc.library) }),
    memory: parsed.memory,
    screens: parsed.screens,
  };
}

function starterDemo(): { doc: Doc; memory: Memory; screens: ScreenMap } {
  const library = buildPack();
  const circuit = buildDemo(library);
  return {
    doc: ensureView({ library, circuit, view: [{ kind: 'board' }] }),
    memory: primeDemo(circuit, library),
    screens: {},
  };
}

export function loadInitial(): LoadedWorkspace {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return { ...starterDemo(), fresh: true, keepStored: true, openedPaddle: false };
  }
  if (!raw) return { ...starterDemo(), fresh: true, keepStored: false, openedPaddle: false };
  try {
    const parsed = parseWorkspace(JSON.parse(raw));
    if (parsed) {
      const empty = parsed.doc.circuit.components.length === 0;
      return { ...restoreWorkspace(parsed), fresh: false, keepStored: false, openedPaddle: empty };
    }
  } catch {
    // The saved text stays until the user edits.
  }
  return { ...starterDemo(), fresh: true, keepStored: true, openedPaddle: false };
}

export function downloadJson(filename: string, data: unknown) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export { STORAGE_KEY };
