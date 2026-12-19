import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_IDS } from '../model/demo.ts';
import { CHIP } from '../model/library.ts';
import { geometry, pinSpecs } from '../model/geom.ts';
import { setScreenSize } from '../state/doc.ts';
import { loadInitial, parseWorkspace, restoreWorkspace, workspaceFile } from '../state/persist.ts';
import { STORAGE_KEY, type Circuit, type Comp, type Wire } from '../types.ts';
import { evaluate } from './engine.ts';
import { bytesToBase64, clearScreenBuffers, screenPinSpecs, type ScreenMap } from './screen.ts';

function level(id: string, bit: 0 | 1): Comp {
  return { id, kind: bit ? 'high' : 'low', x: 0, y: 0 };
}

function tie(screenId: string, pin: string, bit: 0 | 1): { comp: Comp; wire: Wire } {
  const id = `src_${pin}`;
  return {
    comp: level(id, bit),
    wire: { id: `wire_${pin}`, a: { compId: id, pinId: 'Y' }, b: { compId: screenId, pinId: pin } },
  };
}

/** 8×8 screen plus constant drivers. Missing pins stay unknown. */
function screenCircuit(pins: Record<string, 0 | 1>, resolution = 8, doubleBuffer = false): Circuit {
  const screen: Comp = { id: 's', kind: 'screen', x: 0, y: 0, resolution };
  if (doubleBuffer) screen.doubleBuffer = true;
  const components: Comp[] = [screen];
  const wires: Wire[] = [];
  for (const [pin, bit] of Object.entries(pins)) {
    const tied = tie('s', pin, bit);
    components.push(tied.comp);
    wires.push(tied.wire);
  }
  return { components, wires };
}

const ZERO: Record<string, 0 | 1> = {
  X1: 0,
  X2: 0,
  X4: 0,
  Y1: 0,
  Y2: 0,
  Y4: 0,
  R: 0,
  G: 0,
  B: 0,
  I: 0,
  Wr: 0,
  Clr: 0,
};

describe('keyboard key', () => {
  it('drives a bulb only while that key is held', () => {
    const circuit: Circuit = {
      components: [
        { id: 'k', kind: 'key', x: 0, y: 0, keyCode: 'KeyW' },
        { id: 'b', kind: 'bulb', x: 40, y: 0 },
      ],
      wires: [{ id: 'w', a: { compId: 'k', pinId: 'Q' }, b: { compId: 'b', pinId: 'A' } }],
    };
    expect(evaluate(circuit, [], {}).values['b:A']).toBe(0);
    expect(evaluate(circuit, [], {}, new Set(['k'])).values['b:A']).toBe(1);
    expect(evaluate(circuit, [], {}, new Set(['other'])).values['k:Q']).toBe(0);
  });
});

describe('color pixel screen', () => {
  it('writes on a rising Wr edge and holds the pixel after Wr stays high', () => {
    const screens: ScreenMap = {};
    const memory = {};
    evaluate(screenCircuit({ ...ZERO, R: 1, Wr: 0 }), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(0);
    expect(screens['root/s']?.prevWr).toBe(0);

    const wrote = evaluate(screenCircuit({ ...ZERO, R: 1, Wr: 1 }), [], memory, new Set(), 'root', screens);
    expect(wrote.screenChanged).toBe(true);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);

    evaluate(screenCircuit({ ...ZERO, G: 1, Wr: 1 }), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);
  });

  it('treats a missing previous Wr as 0, so the first high writes', () => {
    const screens: ScreenMap = {};
    const wrote = evaluate(screenCircuit({ ...ZERO, R: 1, Wr: 1 }), [], {}, new Set(), 'root', screens);
    expect(wrote.screenChanged).toBe(true);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);
    expect(screens['root/s']?.prevWr).toBe(1);
    const held = evaluate(screenCircuit({ ...ZERO, G: 1, Wr: 1 }), [], {}, new Set(), 'root', screens);
    expect(held.screenChanged).toBe(false);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);
  });

  it('ignores a write when a color pin is unknown', () => {
    const screens: ScreenMap = {};
    const memory = {};
    const pins = { ...ZERO, R: 1 as const, Wr: 0 as const };
    delete (pins as { I?: 0 | 1 }).I;
    evaluate(screenCircuit(pins), [], memory, new Set(), 'root', screens);
    const rising = { ...pins, Wr: 1 as const };
    evaluate(screenCircuit(rising), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(0);
    expect(screens['root/s']?.prevWr).toBe(1);
  });

  it('clears every pixel while Clr is high and leaves an unknown Clr alone', () => {
    const screens: ScreenMap = {};
    const memory = {};
    evaluate(screenCircuit({ ...ZERO, R: 1, G: 1, Wr: 0 }), [], memory, new Set(), 'root', screens);
    evaluate(screenCircuit({ ...ZERO, R: 1, G: 1, Wr: 1 }), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(6);

    evaluate(screenCircuit({ ...ZERO, R: 1, G: 1, Wr: 1, Clr: 1 }), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(0);

    evaluate(screenCircuit({ ...ZERO, B: 1, I: 1, Wr: 0, Clr: 0 }), [], memory, new Set(), 'root', screens);
    evaluate(screenCircuit({ ...ZERO, B: 1, I: 1, Wr: 1, Clr: 0 }), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(9);

    const floating = screenCircuit({ ...ZERO, Wr: 0, Clr: 0 });
    floating.components.push({ id: 'nx', kind: 'not', x: 0, y: 0 });
    floating.wires.push({ id: 'clrX', a: { compId: 'nx', pinId: 'Y' }, b: { compId: 's', pinId: 'Clr' } });
    evaluate(floating, [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(9);
  });

  it('treats Y = 0 as the top row', () => {
    const screens: ScreenMap = {};
    const memory = {};
    evaluate(screenCircuit({ ...ZERO, I: 1, R: 1, G: 1, B: 1, Wr: 0 }), [], memory, new Set(), 'root', screens);
    evaluate(screenCircuit({ ...ZERO, I: 1, R: 1, G: 1, B: 1, Wr: 1 }), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(15);
    expect(screens['root/s']?.frontBuffer[8]).toBe(0);

    evaluate(screenCircuit({ ...ZERO, Y1: 1, I: 1, R: 1, G: 1, B: 1, Wr: 0 }), [], memory, new Set(), 'root', screens);
    evaluate(screenCircuit({ ...ZERO, Y1: 1, I: 1, R: 1, G: 1, B: 1, Wr: 1 }), [], memory, new Set(), 'root', screens);
    expect(screens['root/s']?.frontBuffer[0]).toBe(15);
    expect(screens['root/s']?.frontBuffer[8]).toBe(15);
  });

  it('grows the address pins with the resolution and drops wires to pins that disappear', () => {
    expect(screenPinSpecs(8).map((pin) => pin.id)).toEqual([
      'X1', 'X2', 'X4', 'Y1', 'Y2', 'Y4', 'R', 'G', 'B', 'I', 'Wr', 'Clr',
    ]);
    expect(screenPinSpecs(16).some((pin) => pin.id === 'X8')).toBe(true);
    expect(screenPinSpecs(16).some((pin) => pin.id === 'X16')).toBe(false);
    expect(screenPinSpecs(256).some((pin) => pin.id === 'X128')).toBe(true);
    const placed = pinSpecs({ id: 's', kind: 'screen', x: 0, y: 0, resolution: 64 }, []);
    expect(placed.some((pin) => pin.id === 'X32')).toBe(true);
    expect(placed.some((pin) => pin.id === 'X64')).toBe(false);

    const circuit: Circuit = {
      components: [
        { id: 's', kind: 'screen', x: 0, y: 0, resolution: 32 },
        { id: 'h', kind: 'high', x: 0, y: 0 },
      ],
      wires: [
        { id: 'wide', a: { compId: 'h', pinId: 'Y' }, b: { compId: 's', pinId: 'X16' } },
        { id: 'write', a: { compId: 'h', pinId: 'Y' }, b: { compId: 's', pinId: 'Wr' } },
      ],
    };
    const next = setScreenSize(circuit, 's', 16);
    expect(next.components[0]?.resolution).toBe(16);
    expect(next.wires.map((wire) => wire.id)).toEqual(['write']);
    const geom = geometry({ id: 's', kind: 'screen', x: 0, y: 0, resolution: 16 }, []);
    expect(geom.w).toBeGreaterThan(240);
    expect(geom.h).toBeGreaterThan(240);
  });

  it('draws into the back buffer and presents it on a rising Clr', () => {
    const screens: ScreenMap = {};
    const memory = {};
    const hidden = evaluate(
      screenCircuit({ ...ZERO, R: 1, Wr: 1 }, 8, true),
      [],
      memory,
      new Set(),
      'root',
      screens,
    );
    expect(hidden.screenChanged).toBe(false);
    expect(screens['root/s']?.frontBuffer[0]).toBe(0);
    expect(screens['root/s']?.backBuffer[0]).toBe(4);
    expect(screens['root/s']?.prevWr).toBe(1);

    const held = evaluate(
      screenCircuit({ ...ZERO, G: 1, Wr: 1 }, 8, true),
      [],
      memory,
      new Set(),
      'root',
      screens,
    );
    expect(held.screenChanged).toBe(false);
    expect(screens['root/s']?.backBuffer[0]).toBe(4);

    const presented = evaluate(
      screenCircuit({ ...ZERO, R: 1, Wr: 1, Clr: 1 }, 8, true),
      [],
      memory,
      new Set(),
      'root',
      screens,
    );
    expect(presented.screenChanged).toBe(true);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);
    expect(screens['root/s']?.backBuffer[0]).toBe(0);
    expect(screens['root/s']?.prevClr).toBe(1);

    const stillHeld = evaluate(
      screenCircuit({ ...ZERO, G: 1, Wr: 0, Clr: 1 }, 8, true),
      [],
      memory,
      new Set(),
      'root',
      screens,
    );
    expect(stillHeld.screenChanged).toBe(false);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);
    expect(screens['root/s']?.backBuffer[0]).toBe(0);

    evaluate(screenCircuit({ ...ZERO, G: 1, Wr: 0, Clr: 0 }, 8, true), [], memory, new Set(), 'root', screens);
    const nextFrame = evaluate(
      screenCircuit({ ...ZERO, G: 1, Wr: 1, Clr: 0 }, 8, true),
      [],
      memory,
      new Set(),
      'root',
      screens,
    );
    expect(nextFrame.screenChanged).toBe(false);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);
    expect(screens['root/s']?.backBuffer[0]).toBe(2);

    const shown = evaluate(
      screenCircuit({ ...ZERO, G: 1, Wr: 1, Clr: 1 }, 8, true),
      [],
      memory,
      new Set(),
      'root',
      screens,
    );
    expect(shown.screenChanged).toBe(true);
    expect(screens['root/s']?.frontBuffer[0]).toBe(2);
    expect(screens['root/s']?.backBuffer[0]).toBe(0);
  });

  it('ignores a back-buffer write while Clr is already high', () => {
    const back = new Uint8Array(64);
    back[0] = 4;
    const screens: ScreenMap = {
      'root/s': { frontBuffer: new Uint8Array(64), backBuffer: back, prevWr: 0, prevClr: 1, size: 8 },
    };
    const wrote = evaluate(
      screenCircuit({ ...ZERO, G: 1, Wr: 1, Clr: 1 }, 8, true),
      [],
      {},
      new Set(),
      'root',
      screens,
    );
    expect(wrote.screenChanged).toBe(false);
    expect(screens['root/s']?.frontBuffer[0]).toBe(0);
    expect(screens['root/s']?.backBuffer[0]).toBe(4);
  });

  it('presents a preloaded back buffer when the first Clr sample is high', () => {
    const back = new Uint8Array(64);
    back[0] = 4;
    const screens: ScreenMap = {
      'root/s': { frontBuffer: new Uint8Array(64), backBuffer: back, prevWr: 0, prevClr: 0, size: 8 },
    };
    const presented = evaluate(screenCircuit({ ...ZERO, Clr: 1 }, 8, true), [], {}, new Set(), 'root', screens);
    expect(presented.screenChanged).toBe(true);
    expect(screens['root/s']?.frontBuffer[0]).toBe(4);
    expect(screens['root/s']?.backBuffer[0]).toBe(0);
  });

  it('clears both buffers together', () => {
    const front = new Uint8Array(64);
    const back = new Uint8Array(64);
    front[0] = 4;
    back[1] = 9;
    const mem = { frontBuffer: front, backBuffer: back, prevWr: 1 as const, prevClr: 1 as const, size: 8 };
    clearScreenBuffers(mem);
    expect(front[0]).toBe(0);
    expect(back[1]).toBe(0);
    expect(mem.prevWr).toBe(1);
    expect(mem.prevClr).toBe(1);
  });
});

describe('workspace file', () => {
  it('round-trips the bound key, the resolution, and the framebuffer', () => {
    const doc = {
      library: [],
      circuit: {
        components: [
          { id: 'k', kind: 'key' as const, x: 20, y: 40, keyCode: 'KeyW' },
          { id: 's', kind: 'screen' as const, x: 80, y: 40, resolution: 32, doubleBuffer: true },
        ],
        wires: [],
      },
      view: [{ kind: 'board' as const }],
    };
    const front = new Uint8Array(32 * 32);
    const back = new Uint8Array(32 * 32);
    front[3] = 14;
    back[1] = 9;
    const screens: ScreenMap = {
      'root/s': { frontBuffer: front, backBuffer: back, prevWr: 1, prevClr: 1, size: 32 },
    };
    const file = workspaceFile(doc, {}, screens);
    const parsed = parseWorkspace(JSON.parse(JSON.stringify(file)));
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 'k')?.keyCode).toBe('KeyW');
    const screen = parsed?.doc.circuit.components.find((comp) => comp.id === 's');
    expect(screen?.resolution).toBe(32);
    expect(screen?.doubleBuffer).toBe(true);
    expect(parsed?.screens['root/s']?.frontBuffer[3]).toBe(14);
    expect(parsed?.screens['root/s']?.backBuffer[1]).toBe(9);
    expect(parsed?.screens['root/s']?.prevWr).toBe(1);
    expect(parsed?.screens['root/s']?.prevClr).toBe(1);
    expect(file.screens?.['root/s']?.prevClr).toBe(1);
    expect(file.screens?.['root/s']?.back).toEqual(expect.any(String));

    const fresh = workspaceFile(doc, {}, {
      'root/s': {
        frontBuffer: new Uint8Array(32 * 32),
        backBuffer: new Uint8Array(32 * 32),
        prevWr: null,
        prevClr: 0,
        size: 32,
      },
    });
    expect(fresh.screens).toBeUndefined();

    const legacyFront = new Uint8Array(64);
    legacyFront[0] = 4;
    const legacy = parseWorkspace({
      kind: 'logicsim-workspace',
      version: 1,
      doc: {
        library: [],
        circuit: {
          components: [{ id: 's', kind: 'screen', x: 0, y: 0, resolution: 8 }],
          wires: [],
        },
        view: [{ kind: 'board' }],
      },
      memory: {},
      screens: { 'root/s': { pixels: bytesToBase64(legacyFront), prevWr: 1, size: 8 } },
    });
    expect(legacy?.screens['root/s']?.frontBuffer[0]).toBe(4);
    expect(legacy?.screens['root/s']?.backBuffer[0]).toBe(0);
    expect(legacy?.screens['root/s']?.prevClr).toBe(0);
    expect(legacy?.doc.circuit.components[0]?.doubleBuffer).toBe(false);
  });

  it('fills missing fields and keeps the same storage key', () => {
    expect(STORAGE_KEY).toBe('logicsim.workspace.v1');
    const parsed = parseWorkspace({
      version: 2,
      doc: {
        library: [{ id: 'mine', name: 'Mine' }, { name: 'dropped' }, { id: 'blank' }],
        circuit: {
          components: [
            { id: 'k', kind: 'key', x: 1, y: 2 },
            { id: 's', kind: 'screen', x: 3, y: 4 },
            { id: 'c', kind: 'clock', x: 5, y: 6, hz: Number.NaN },
            { id: 't', kind: 'toggle', x: 7, y: 8, on: true },
            { id: 'toff', kind: 'toggle', x: 9, y: 10 },
            { id: 'n', kind: 'not' },
            { id: 'ghost', kind: 'widget', x: 0, y: 0 },
            { kind: 'and', id: '', x: 0, y: 0 },
          ],
          wires: [
            { id: 'w', a: { compId: 'k', pinId: 'Q' }, b: { compId: 's', pinId: 'Wr' } },
            { id: 'dead', a: { compId: 'ghost', pinId: 'Y' }, b: { compId: 's', pinId: 'Clr' } },
          ],
        },
      },
      memory: { 'root/ff': { q: 1 } },
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.doc.library.map((chip) => chip.id)).toEqual(['mine', 'blank']);
    expect(parsed?.doc.library[1]?.name).toBe('Custom IC');
    expect(parsed?.doc.library[1]?.circuit).toEqual({ components: [], wires: [] });
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 'k')).toMatchObject({ keyCode: 'Space' });
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 's')).toMatchObject({
      resolution: 16,
      doubleBuffer: false,
    });
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 'c')?.hz).toBe(1);
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 't')?.on).toBe(true);
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 'toff')?.on).toBe(false);
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 'n')).toMatchObject({ x: 0, y: 0 });
    expect(parsed?.doc.circuit.components.some((comp) => comp.id === 'ghost')).toBe(false);
    expect(parsed?.doc.circuit.wires.map((wire) => wire.id)).toEqual(['w']);
    expect(parsed?.memory['root/ff']).toMatchObject({ q: 1, prevClk: null, phase: 0, acc: 0 });
    const unknown = parseWorkspace({
      kind: 'logicsim-workspace',
      doc: {
        library: [{ id: 'mine', name: 'Mine', pins: [], circuit: { components: [], wires: [] } }],
        circuit: {
          components: [{ id: 'n', kind: 'not', x: 4, y: 8 }],
          wires: [{ id: 'w', a: { compId: 'n', pinId: 'Y' }, b: { compId: 'n', pinId: 'A' } }],
        },
        view: [{ kind: 'board' }],
      },
      memory: { 'root/chip/ff1': { q: 'X', prevClk: 1, phase: 1, acc: 3 } },
    });
    expect(unknown?.memory['root/chip/ff1']).toMatchObject({ q: 0, prevClk: 1, phase: 1, acc: 3 });
    expect(unknown?.doc.library[0]?.name).toBe('Mine');
    expect(unknown?.doc.circuit.wires.map((wire) => wire.id)).toEqual(['w']);
    expect(workspaceFile(parsed!.doc, parsed!.memory, parsed!.screens).version).toBe(1);
    expect(parseWorkspace({ kind: 'logicsim-library', chips: [], doc: parsed?.doc })).toBeNull();
    expect(parsed?.doc.library.some((chip) => chip.id === CHIP.ud4)).toBe(false);

    const restored = restoreWorkspace(parsed!);
    expect(restored.doc.circuit.wires.map((wire) => wire.id)).toEqual(['w']);
    expect(restored.doc.library[0]?.id).toBe('mine');
    expect(restored.doc.library.some((chip) => chip.id === CHIP.ud4)).toBe(true);
    expect(restored.doc.library.some((chip) => chip.id === CHIP.cpu)).toBe(true);
    expect(restored.memory['root/ff']?.q).toBe(1);
  });

  it('opens the paddle on an empty board and keeps custom chips', () => {
    const parsed = parseWorkspace({
      kind: 'logicsim-workspace',
      doc: {
        library: [{ id: 'mine', name: 'Mine', pins: [], circuit: { components: [], wires: [] } }],
        circuit: { components: [], wires: [] },
        view: [{ kind: 'board' }],
      },
    });
    const restored = restoreWorkspace(parsed!);
    const screen = restored.doc.circuit.components.find((comp) => comp.id === 'padScreen');
    expect(screen?.doubleBuffer).toBe(true);
    expect(screen?.resolution).toBe(16);
    expect(restored.doc.circuit.components.some((comp) => comp.kind === 'key' && comp.keyCode === 'ArrowUp')).toBe(
      true,
    );
    expect(restored.doc.library.some((chip) => chip.id === 'mine')).toBe(true);
    expect(restored.doc.library.some((chip) => chip.name === '4-Bit Up-And-Down')).toBe(true);
    expect(restored.memory).toEqual({});
    expect(restored.screens).toEqual({});
  });
});

describe('stored workspace', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function mockStorage(initial?: string, failGet = false) {
    const store = new Map<string, string>();
    if (initial !== undefined) store.set(STORAGE_KEY, initial);
    vi.stubGlobal('localStorage', {
      getItem: () => {
        if (failGet) throw new Error('blocked');
        return store.get(STORAGE_KEY) ?? null;
      },
      setItem: (key: string, value: string) => {
        store.set(key, value);
      },
    });
    return store;
  }

  it('does not replace an unreadable save with the demo', () => {
    const store = mockStorage('{not json');
    const loaded = loadInitial();
    expect(loaded.keepStored).toBe(true);
    expect(loaded.fresh).toBe(true);
    expect(loaded.openedPaddle).toBe(false);
    expect(loaded.doc.circuit.components.some((comp) => comp.id === DEMO_IDS.hexLo)).toBe(true);
    expect(store.get(STORAGE_KEY)).toBe('{not json');
  });

  it('keeps a readable save and migrates it', () => {
    const raw = JSON.stringify({
      kind: 'logicsim-workspace',
      version: 1,
      doc: {
        library: [{ id: 'mine', name: 'Mine', pins: [], circuit: { components: [], wires: [] } }],
        circuit: {
          components: [{ id: 's', kind: 'screen', x: 8, y: 9, resolution: 16 }],
          wires: [],
        },
        view: [{ kind: 'board' }],
      },
      memory: {},
    });
    mockStorage(raw);
    const loaded = loadInitial();
    expect(loaded.keepStored).toBe(false);
    expect(loaded.fresh).toBe(false);
    expect(loaded.openedPaddle).toBe(false);
    expect(loaded.doc.circuit.components.find((comp) => comp.id === 's')?.doubleBuffer).toBe(false);
    expect(loaded.doc.library.some((chip) => chip.id === 'mine')).toBe(true);
    expect(loaded.doc.library.some((chip) => chip.id === CHIP.ud4)).toBe(true);
  });

  it('loads the paddle when the saved board is empty', () => {
    mockStorage(
      JSON.stringify({
        kind: 'logicsim-workspace',
        doc: {
          library: [{ id: 'mine', name: 'Mine', pins: [], circuit: { components: [], wires: [] } }],
          circuit: { components: [], wires: [] },
          view: [{ kind: 'board' }],
        },
      }),
    );
    const loaded = loadInitial();
    expect(loaded.openedPaddle).toBe(true);
    expect(loaded.keepStored).toBe(false);
    expect(loaded.doc.circuit.components.find((comp) => comp.id === 'padScreen')?.doubleBuffer).toBe(true);
    expect(loaded.doc.library.some((chip) => chip.id === 'mine')).toBe(true);
  });

  it('starts the demo when nothing is stored', () => {
    mockStorage();
    const loaded = loadInitial();
    expect(loaded.fresh).toBe(true);
    expect(loaded.keepStored).toBe(false);
    expect(loaded.doc.circuit.components.some((comp) => comp.id === DEMO_IDS.hexLo)).toBe(true);
  });

  it('leaves storage alone when the browser blocks the read', () => {
    mockStorage('secret', true);
    const loaded = loadInitial();
    expect(loaded.keepStored).toBe(true);
    expect(loaded.fresh).toBe(true);
  });
});
