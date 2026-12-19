import { describe, expect, it } from 'vitest';
import { geometry, icContainsSound } from '../model/geom.ts';
import { evaluate, runFrame, validateLibrary } from '../sim/engine.ts';
import { noteHz } from '../sim/sound.ts';
import type { Circuit, Comp, Doc, Memory } from '../types.ts';
import { addWire, createIntegratedCircuit, deleteChip, deleteFromView, draftsFromChip, placePart, renameChipPin, suggestPins, updateChipPins } from './doc.ts';

function board(circuit: Circuit): Doc {
  return { library: [], circuit, view: [{ kind: 'board' }] };
}

describe('custom chips', () => {
  it('wraps a selected gate and reconnects the wires around it', () => {
    const circuit: Circuit = {
      components: [
        { id: 'sw', kind: 'toggle', x: 0, y: 0, on: false },
        { id: 'n', kind: 'not', x: 160, y: 0 },
        { id: 'bulb', kind: 'bulb', x: 320, y: 0 },
      ],
      wires: [
        { id: 'w1', a: { compId: 'sw', pinId: 'Q' }, b: { compId: 'n', pinId: 'A' } },
        { id: 'w2', a: { compId: 'n', pinId: 'Y' }, b: { compId: 'bulb', pinId: 'A' } },
      ],
    };
    const drafts = suggestPins(circuit, ['n'], []);
    expect(drafts.map((pin) => pin.name).sort()).toEqual(['Bulb', 'Switch']);
    expect(drafts.find((pin) => pin.name === 'Switch')?.binding).toEqual({ compId: 'n', pinId: 'A' });
    expect(drafts.find((pin) => pin.name === 'Bulb')?.binding).toEqual({ compId: 'n', pinId: 'Y' });
    const next = createIntegratedCircuit(board(circuit), ['n'], 'Inverter', drafts);
    const chip = next.library[0];
    expect(chip?.name).toBe('Inverter');
    expect(chip?.circuit.components).toHaveLength(1);
    expect(chip?.circuit.wires).toHaveLength(0);
    expect(next.circuit.components.map((comp) => comp.kind).sort()).toEqual(['bulb', 'ic', 'toggle']);
    const ic = next.circuit.components.find((comp) => comp.kind === 'ic');
    expect(ic?.icId).toBe(chip?.id);
    const toggle = next.circuit.components.find((comp) => comp.id === 'sw');
    if (toggle) toggle.on = true;
    const values = evaluate(next.circuit, next.library, {}).values;
    expect(values['bulb:A']).toBe(0);
    expect(values[`${ic?.id}:Bulb`]).toBe(0);
    expect(values[`${ic?.id}:Switch`]).toBe(1);
  });

  it('drops wires when an exported pin is removed', () => {
    const circuit: Circuit = {
      components: [
        { id: 'sw', kind: 'toggle', x: 0, y: 0, on: true },
        { id: 'gate', kind: 'ic', icId: 'chip', x: 160, y: 0 },
      ],
      wires: [{ id: 'w1', a: { compId: 'sw', pinId: 'Q' }, b: { compId: 'gate', pinId: 'A' } }],
    };
    const doc: Doc = {
      library: [
        {
          id: 'chip',
          name: 'Buf',
          pins: [
            { id: 'A', name: 'A', dir: 'in', side: 'left', order: 0, binding: { compId: 'inner', pinId: 'A' } },
            { id: 'Y', name: 'Y', dir: 'out', side: 'right', order: 0, binding: { compId: 'inner', pinId: 'Y' } },
          ],
          circuit: {
            components: [{ id: 'inner', kind: 'not', x: 40, y: 40 }],
            wires: [],
          },
        },
      ],
      circuit,
      view: [{ kind: 'board' }],
    };
    const kept = doc.library[0]!.pins[1]!;
    const next = updateChipPins(doc, 'chip', [
      {
        key: 'Y',
        id: kept.id,
        name: kept.name,
        dir: kept.dir,
        side: kept.side,
        binding: kept.binding,
        required: false,
        include: true,
      },
    ]);
    expect(next.library[0]?.pins.map((pin) => pin.id)).toEqual(['Y']);
    expect(next.circuit.wires).toHaveLength(0);
  });

  it('keeps renamed Create IC pins attached, including when Q\' is left out', () => {
    const circuit: Circuit = {
      components: [
        { id: 'g', kind: 'and', x: 0, y: 0, inputCount: 5 },
        { id: 'ff', kind: 'jkff', x: 200, y: 0 },
      ],
      wires: [],
    };
    const drafts = suggestPins(circuit, ['g', 'ff'], []);
    for (const pin of drafts) {
      if (pin.binding.compId === 'g' && pin.binding.pinId === 'A') pin.name = 'Clk2';
      if (pin.binding.compId === 'g' && pin.binding.pinId === 'E') pin.name = 'HitR';
      if (pin.binding.compId === 'g' && pin.binding.pinId === 'C') pin.name = 'HitL';
      if (pin.binding.pinId === 'QN') pin.include = false;
    }
    const next = createIntegratedCircuit(board(circuit), ['g', 'ff'], 'Paddle Bounce', drafts);
    const chip = next.library[0];
    if (!chip) throw new Error('missing chip');
    const and = chip.circuit.components.find((comp) => comp.kind === 'and');
    const ff = chip.circuit.components.find((comp) => comp.kind === 'jkff');
    if (!and || !ff) throw new Error('missing inner parts');
    expect(chip.pins.some((pin) => pin.binding.pinId === 'QN' || pin.name === "Q'")).toBe(false);
    expect(chip.pins.find((pin) => pin.name === 'Clk2')?.binding).toEqual({ compId: and.id, pinId: 'A' });
    expect(chip.pins.find((pin) => pin.name === 'HitR')?.binding).toEqual({ compId: and.id, pinId: 'E' });
    expect(chip.pins.find((pin) => pin.name === 'HitL')?.binding).toEqual({ compId: and.id, pinId: 'C' });
    expect(chip.pins.find((pin) => pin.name === 'Q')?.binding).toEqual({ compId: ff.id, pinId: 'Q' });

    const driven: Circuit = {
      components: [{ id: 'u', kind: 'ic', icId: chip.id, x: 0, y: 0 }],
      wires: [],
    };
    for (const pin of chip.pins) {
      if (pin.dir !== 'in' || pin.binding.compId !== and.id) continue;
      driven.components.push({ id: `s_${pin.id}`, kind: 'high', x: 0, y: 0 });
      driven.wires.push({
        id: `w_${pin.id}`,
        a: { compId: `s_${pin.id}`, pinId: 'Y' },
        b: { compId: 'u', pinId: pin.id },
      });
    }
    const values = evaluate(driven, [chip], {}).values;
    expect(values['u:Y']).toBe(1);
    expect(values['u:Q']).toBe(0);

    const renamed = draftsFromChip(chip).map((pin) => (pin.name === 'Clk2' ? { ...pin, name: 'Clock In' } : pin));
    const edited = updateChipPins(next, chip.id, renamed);
    const kept = edited.library[0]?.pins.find((pin) => pin.name === 'Clock In');
    expect(kept?.id).toBe(chip.pins.find((pin) => pin.name === 'Clk2')?.id);
    expect(kept?.binding.pinId).toBe('A');
    const again = evaluate(driven, edited.library, {}).values;
    expect(again['u:Y']).toBe(1);
  });

  it('deletes an unused custom chip and keeps one that is placed', () => {
    const doc: Doc = {
      library: [
        { id: 'spare', name: 'Spare', pins: [], circuit: { components: [], wires: [] } },
        { id: 'used', name: 'Used', pins: [], circuit: { components: [], wires: [] } },
      ],
      circuit: {
        components: [{ id: 'u', kind: 'ic', icId: 'used', x: 0, y: 0 }],
        wires: [],
      },
      view: [{ kind: 'board' }],
    };
    const blocked = deleteChip(doc, 'used');
    expect(blocked.error).toBeTruthy();
    expect(blocked.doc.library.map((chip) => chip.id)).toEqual(['spare', 'used']);
    const removed = deleteChip(doc, 'spare');
    expect(removed.error).toBeUndefined();
    expect(removed.doc.library.map((chip) => chip.id)).toEqual(['used']);
  });

  it('names pins from the outside part and merges a shared source', () => {
    const circuit: Circuit = {
      components: [
        { id: 'clk', kind: 'clock', x: 0, y: 0, hz: 5 },
        { id: 'clk2', kind: 'clock', x: 0, y: 80, hz: 5 },
        { id: 'key', kind: 'key', x: 0, y: 160, keyCode: 'ArrowUp' },
        { id: 'screen', kind: 'screen', x: 400, y: 0, resolution: 16 },
        { id: 'n1', kind: 'not', x: 200, y: 0 },
        { id: 'n2', kind: 'not', x: 200, y: 80 },
        { id: 'n3', kind: 'not', x: 200, y: 160 },
        { id: 'n4', kind: 'not', x: 200, y: 240 },
        { id: 'n5', kind: 'not', x: 200, y: 320 },
      ],
      wires: [
        { id: 'w1', a: { compId: 'clk', pinId: 'Q' }, b: { compId: 'n1', pinId: 'A' } },
        { id: 'w2', a: { compId: 'clk', pinId: 'Q' }, b: { compId: 'n2', pinId: 'A' } },
        { id: 'w3', a: { compId: 'clk2', pinId: 'Q' }, b: { compId: 'n3', pinId: 'A' } },
        { id: 'w4', a: { compId: 'key', pinId: 'Q' }, b: { compId: 'n4', pinId: 'A' } },
        { id: 'w5', a: { compId: 'n5', pinId: 'Y' }, b: { compId: 'screen', pinId: 'X1' } },
        { id: 'w6', a: { compId: 'n5', pinId: 'Y' }, b: { compId: 'screen', pinId: 'Wr' } },
      ],
    };
    const drafts = suggestPins(circuit, ['n1', 'n2', 'n3', 'n4', 'n5'], []);
    const clock = drafts.find((pin) => pin.name === '5Hz Clock');
    expect(clock?.dir).toBe('in');
    expect(clock?.required).toBe(true);
    expect(clock?.warning).toBeUndefined();
    expect(new Set([clock?.binding.compId, clock?.also?.[0]?.compId])).toEqual(new Set(['n1', 'n2']));
    expect(clock?.focus?.compIds).toEqual(['clk']);
    expect([...(clock?.focus?.wireIds ?? [])].sort()).toEqual(['w1', 'w2']);
    expect(drafts.map((pin) => pin.name).filter((name) => name.startsWith('5Hz Clock')).sort()).toEqual([
      '5Hz Clock',
      '5Hz Clock 2',
    ]);
    expect(drafts.find((pin) => pin.binding.compId === 'n4' && pin.binding.pinId === 'A')?.name).toBe('Key Up');
    expect(drafts.find((pin) => pin.name.startsWith('Screen'))?.name).toBe('Screen X1 / Screen Wr');

    const warned: Circuit = {
      components: [
        { id: 'bulb', kind: 'bulb', x: 0, y: 0 },
        { id: 'clk', kind: 'clock', x: 0, y: 80, hz: 5 },
        { id: 'key', kind: 'key', x: 0, y: 160, keyCode: 'ArrowUp' },
        { id: 'high', kind: 'high', x: 0, y: 240 },
        { id: 'n1', kind: 'not', x: 200, y: 0 },
        { id: 'n2', kind: 'not', x: 200, y: 80 },
        { id: 'n3', kind: 'not', x: 200, y: 160 },
        { id: 'n4', kind: 'not', x: 200, y: 240 },
      ],
      wires: [
        { id: 'bad-in', a: { compId: 'bulb', pinId: 'A' }, b: { compId: 'n1', pinId: 'A' } },
        { id: 'bad-out', a: { compId: 'n2', pinId: 'Y' }, b: { compId: 'clk', pinId: 'Q' } },
        { id: 'gone', a: { compId: 'n3', pinId: 'Y' }, b: { compId: 'missing', pinId: 'Q' } },
        { id: 'd1', a: { compId: 'key', pinId: 'Q' }, b: { compId: 'n4', pinId: 'A' } },
        { id: 'd2', a: { compId: 'high', pinId: 'Y' }, b: { compId: 'n4', pinId: 'A' } },
      ],
    };
    const warnings = suggestPins(warned, ['n1', 'n2', 'n3', 'n4'], []);
    expect(warnings.find((pin) => pin.binding.compId === 'n1' && pin.dir === 'in')?.warning).toBe(
      'Ends at Bulb, which does not drive this input.',
    );
    expect(warnings.find((pin) => pin.binding.compId === 'n2' && pin.dir === 'out')?.warning).toBe(
      'Tied to 5Hz Clock, which already drives this wire.',
    );
    expect(warnings.find((pin) => pin.binding.compId === 'n3' && pin.dir === 'out')?.warning).toBe(
      'This wire does not reach a part.',
    );
    expect(warnings.find((pin) => pin.binding.compId === 'n4' && pin.dir === 'in')?.warning).toBe(
      'Driven by Key Up and High.',
    );

    const merged = createIntegratedCircuit(
      board({
        components: [
          { id: 'h', kind: 'high', x: 0, y: 0 },
          { id: 'n1', kind: 'not', x: 160, y: 0 },
          { id: 'n2', kind: 'not', x: 160, y: 80 },
        ],
        wires: [
          { id: 'w1', a: { compId: 'h', pinId: 'Y' }, b: { compId: 'n1', pinId: 'A' } },
          { id: 'w2', a: { compId: 'h', pinId: 'Y' }, b: { compId: 'n2', pinId: 'A' } },
        ],
      }),
      ['n1', 'n2'],
      'Pair',
      suggestPins(
        {
          components: [
            { id: 'h', kind: 'high', x: 0, y: 0 },
            { id: 'n1', kind: 'not', x: 160, y: 0 },
            { id: 'n2', kind: 'not', x: 160, y: 80 },
          ],
          wires: [
            { id: 'w1', a: { compId: 'h', pinId: 'Y' }, b: { compId: 'n1', pinId: 'A' } },
            { id: 'w2', a: { compId: 'h', pinId: 'Y' }, b: { compId: 'n2', pinId: 'A' } },
          ],
        },
        ['n1', 'n2'],
        [],
      ),
    );
    const chip = merged.library[0];
    const ic = merged.circuit.components.find((comp) => comp.kind === 'ic');
    if (!chip || !ic) throw new Error('missing chip');
    expect(chip.pins.filter((pin) => pin.dir === 'in').map((pin) => pin.name)).toEqual(['High']);
    expect(chip.circuit.wires).toHaveLength(1);
    expect(merged.circuit.wires).toHaveLength(1);
    const values = evaluate(merged.circuit, merged.library, {}).values;
    for (const pin of chip.pins) {
      if (pin.dir === 'out') expect(values[`${ic.id}:${pin.id}`]).toBe(0);
    }
    expect(values[`${ic.id}:High`]).toBe(1);
  });

  it('keeps a labeled clock name and warns when two outputs share a pin', () => {
    const circuit: Circuit = {
      components: [
        { id: 'clk', kind: 'clock', x: 0, y: 0, hz: 5, label: 'Pixel' },
        { id: 'bulb', kind: 'bulb', x: 400, y: 0 },
        { id: 'n1', kind: 'not', x: 200, y: 0 },
        { id: 'n2', kind: 'not', x: 200, y: 80 },
      ],
      wires: [
        { id: 'w1', a: { compId: 'clk', pinId: 'Q' }, b: { compId: 'n1', pinId: 'A' } },
        { id: 'w2', a: { compId: 'n1', pinId: 'Y' }, b: { compId: 'bulb', pinId: 'A' } },
        { id: 'w3', a: { compId: 'n2', pinId: 'Y' }, b: { compId: 'bulb', pinId: 'A' } },
      ],
    };
    const drafts = suggestPins(circuit, ['n1', 'n2'], []);
    expect(drafts.find((pin) => pin.dir === 'in')?.name).toBe('Pixel');
    const shared = drafts.find((pin) => pin.dir === 'out' && pin.also);
    expect(shared?.name).toBe('Bulb');
    expect(shared?.warning).toBe('This pin ties more than one output together.');
    expect(shared?.focus?.compIds).toEqual(['bulb']);
  });

  it('adds a right-side output when a bulb is placed inside an existing chip', () => {
    const doc: Doc = {
      library: [
        {
          id: 'chip',
          name: 'Box',
          pins: [{ id: 'A', name: 'A', dir: 'in', side: 'left', order: 0, binding: { compId: 'n', pinId: 'A' } }],
          circuit: {
            components: [{ id: 'n', kind: 'not', x: 40, y: 40 }],
            wires: [],
          },
        },
      ],
      circuit: {
        components: [
          { id: 'sw', kind: 'toggle', x: 0, y: 0, on: false },
          { id: 'box', kind: 'ic', icId: 'chip', x: 200, y: 0 },
          { id: 'lamp', kind: 'bulb', x: 460, y: 0 },
        ],
        wires: [{ id: 'wIn', a: { compId: 'sw', pinId: 'Q' }, b: { compId: 'box', pinId: 'A' } }],
      },
      view: [{ kind: 'board' }, { kind: 'chip', icId: 'chip' }],
    };
    const bulb: Comp = { id: 'bulb1', kind: 'bulb', x: 200, y: 40 };
    const placed = placePart(doc, bulb);
    const wired = {
      ...placed,
      library: placed.library.map((chip) =>
        chip.id === 'chip'
          ? { ...chip, circuit: addWire(chip.circuit, { compId: 'n', pinId: 'Y' }, { compId: 'bulb1', pinId: 'A' }) }
          : chip,
      ),
    };
    const pin = wired.library[0]?.pins.find((item) => item.binding.compId === 'bulb1');
    expect(pin).toMatchObject({ name: 'Bulb', dir: 'out', side: 'right', binding: { compId: 'bulb1', pinId: 'A' } });
    expect(wired.library[0]?.pins.find((item) => item.id === 'A')?.name).toBe('A');
    expect(wired.circuit.wires.map((wire) => wire.id)).toEqual(['wIn']);
    const box = wired.circuit.components.find((comp) => comp.id === 'box');
    if (!box || !pin) throw new Error('missing pin');
    const geom = geometry(box, wired.library);
    expect(geom.pins.find((item) => item.id === pin.id)?.x).toBe(geom.w);
    const outside = addWire(wired.circuit, { compId: 'box', pinId: pin.id }, { compId: 'lamp', pinId: 'A' });
    const live = { ...wired, circuit: outside, view: [{ kind: 'board' as const }] };
    expect(evaluate(live.circuit, live.library, {}).values['lamp:A']).toBe(1);
    const named = renameChipPin(live, 'chip', pin.id, 'Lamp');
    expect(named.library[0]?.pins.find((item) => item.id === pin.id)?.name).toBe('Lamp');
    expect(named.circuit.wires).toHaveLength(2);
    const back = { ...named, view: [{ kind: 'board' as const }, { kind: 'chip' as const, icId: 'chip' }] };
    const removed = deleteFromView(back, ['bulb1'], []);
    expect(removed.library[0]?.pins.map((item) => item.id)).toEqual(['A']);
    expect(removed.library[0]?.circuit.components.map((comp) => comp.id)).toEqual(['n']);
    expect(removed.circuit.wires.map((wire) => wire.id)).toEqual(['wIn']);
  });

  it('gives a hex digit four output pins, one for each bit', () => {
    const doc: Doc = {
      library: [
        {
          id: 'chip',
          name: 'Box',
          pins: [],
          circuit: {
            components: [{ id: 'hi', kind: 'high', x: 40, y: 40 }],
            wires: [],
          },
        },
      ],
      circuit: {
        components: [{ id: 'box', kind: 'ic', icId: 'chip', x: 0, y: 0 }],
        wires: [],
      },
      view: [{ kind: 'board' }, { kind: 'chip', icId: 'chip' }],
    };
    const placed = placePart(doc, { id: 'hex1', kind: 'hex', x: 180, y: 40, label: 'Score' });
    const wired = {
      ...placed,
      library: placed.library.map((chip) =>
        chip.id === 'chip'
          ? { ...chip, circuit: addWire(chip.circuit, { compId: 'hi', pinId: 'Y' }, { compId: 'hex1', pinId: '1' }) }
          : chip,
      ),
    };
    const pins = wired.library[0]?.pins ?? [];
    expect(pins.map((pin) => pin.name)).toEqual(['Score 1', 'Score 2', 'Score 4', 'Score 8']);
    expect(pins.every((pin) => pin.dir === 'out' && pin.side === 'right' && pin.binding.compId === 'hex1')).toBe(true);
    expect(pins.map((pin) => pin.binding.pinId)).toEqual(['1', '2', '4', '8']);
    const board = { ...wired, view: [{ kind: 'board' as const }] };
    const values = evaluate(board.circuit, board.library, {}).values;
    const bit1 = pins.find((pin) => pin.binding.pinId === '1');
    const bit2 = pins.find((pin) => pin.binding.pinId === '2');
    expect(values[`box:${bit1?.id}`]).toBe(1);
    expect(values[`box:${bit2?.id}`]).toBe('X');
    const removed = deleteFromView(wired, ['hex1'], []);
    expect(removed.library[0]?.pins).toEqual([]);
    expect(removed.circuit.wires).toEqual([]);
  });

  it('does not add pins for a bulb placed on the board, or for an old bulb already inside a chip', () => {
    const doc: Doc = {
      library: [
        {
          id: 'chip',
          name: 'Box',
          pins: [{ id: 'Y', name: 'Y', dir: 'out', side: 'right', order: 0, binding: { compId: 'n', pinId: 'Y' } }],
          circuit: {
            components: [
              { id: 'n', kind: 'not', x: 40, y: 40 },
              { id: 'old', kind: 'bulb', x: 200, y: 40 },
            ],
            wires: [{ id: 'inner', a: { compId: 'n', pinId: 'Y' }, b: { compId: 'old', pinId: 'A' } }],
          },
        },
      ],
      circuit: {
        components: [{ id: 'box', kind: 'ic', icId: 'chip', x: 0, y: 0 }],
        wires: [{ id: 'keep', a: { compId: 'box', pinId: 'Y' }, b: { compId: 'box', pinId: 'Y' } }],
      },
      view: [{ kind: 'board' }],
    };
    const onBoard = placePart(doc, { id: 'loose', kind: 'bulb', x: 200, y: 0 });
    expect(onBoard.library[0]?.pins).toEqual(doc.library[0]?.pins);
    const inside = { ...doc, view: [{ kind: 'board' as const }, { kind: 'chip' as const, icId: 'chip' }] };
    const removed = deleteFromView(inside, ['old'], []);
    expect(removed.library[0]?.pins).toEqual(doc.library[0]?.pins);
    expect(removed.library[0]?.circuit.components.map((comp) => comp.id)).toEqual(['n']);
    expect(removed.library[0]?.circuit.wires).toEqual([]);
    expect(removed.circuit.wires.map((wire) => wire.id)).toEqual(['keep']);
  });

  it('adds a left-side input when a toggle is placed inside an existing chip', () => {
    const doc: Doc = {
      library: [
        {
          id: 'chip',
          name: 'Box',
          pins: [
            { id: 'A', name: 'A', dir: 'in', side: 'left', order: 0, binding: { compId: 'extra', pinId: 'A' } },
            { id: 'Y', name: 'Y', dir: 'out', side: 'right', order: 0, binding: { compId: 'n', pinId: 'Y' } },
          ],
          circuit: {
            components: [
              { id: 'n', kind: 'not', x: 160, y: 40 },
              { id: 'extra', kind: 'not', x: 160, y: 120 },
            ],
            wires: [],
          },
        },
      ],
      circuit: {
        components: [
          { id: 'box', kind: 'ic', icId: 'chip', x: 200, y: 0 },
          { id: 'lamp', kind: 'bulb', x: 460, y: 0 },
          { id: 'hi', kind: 'high', x: 0, y: 0 },
          { id: 'lo', kind: 'low', x: 0, y: 80 },
        ],
        wires: [{ id: 'wKeep', a: { compId: 'hi', pinId: 'Y' }, b: { compId: 'lamp', pinId: 'A' } }],
      },
      view: [{ kind: 'board' }, { kind: 'chip', icId: 'chip' }],
    };
    const placed = placePart(doc, { id: 'sw', kind: 'toggle', x: 0, y: 40, on: true, label: 'Go' });
    const pin = placed.library[0]?.pins.find((item) => item.binding.compId === 'sw');
    expect(pin).toMatchObject({
      name: 'Go',
      dir: 'in',
      side: 'left',
      order: 1,
      binding: { compId: 'sw', pinId: 'Q' },
    });
    expect(placed.library[0]?.pins.map((item) => item.id)).toEqual(['A', 'Y', pin?.id]);
    expect(placed.circuit.wires.map((wire) => wire.id)).toEqual(['wKeep']);
    expect(placed.circuit.components.map((comp) => comp.id)).toEqual(['box', 'lamp', 'hi', 'lo']);
    const box = placed.circuit.components.find((comp) => comp.id === 'box');
    if (!box || !pin) throw new Error('missing pin');
    expect(geometry(box, placed.library).pins.find((item) => item.id === pin.id)?.x).toBe(0);

    const beforeWire = evaluate(placed.circuit, placed.library, {}).values;
    expect(beforeWire[`box:${pin.id}`]).toBe(0);
    expect(beforeWire['box:Y']).toBe('X');
    expect(beforeWire['box:A']).toBe('X');

    const wired = {
      ...placed,
      library: placed.library.map((chip) =>
        chip.id === 'chip'
          ? { ...chip, circuit: addWire(chip.circuit, { compId: 'sw', pinId: 'Q' }, { compId: 'n', pinId: 'A' }) }
          : chip,
      ),
    };
    const again = placePart(wired, { id: 'sw', kind: 'toggle', x: 0, y: 40, on: true, label: 'Go' });
    expect(again.library[0]?.pins.filter((item) => item.binding.compId === 'sw')).toHaveLength(1);

    const editor = wired.library[0]?.circuit;
    if (!editor) throw new Error('missing chip');
    const editing = evaluate(editor, wired.library, {}).values;
    expect(editing['sw:Q']).toBe(1);
    expect(editing['n:Y']).toBe(0);
    const released = {
      ...editor,
      components: editor.components.map((comp) => (comp.id === 'sw' ? { ...comp, on: false } : comp)),
    };
    const releasedValues = evaluate(released, wired.library, {}).values;
    expect(releasedValues['sw:Q']).toBe(0);
    expect(releasedValues['n:Y']).toBe(1);

    const live = evaluate(wired.circuit, wired.library, {}).values;
    expect(live[`box:${pin.id}`]).toBe(0);
    expect(live['box:Y']).toBe(1);
    expect(live['box:A']).toBe('X');
    expect(live['lamp:A']).toBe(1);

    const withHigh = addWire(wired.circuit, { compId: 'hi', pinId: 'Y' }, { compId: 'box', pinId: pin.id });
    const highValues = evaluate(withHigh, wired.library, {}).values;
    expect(highValues[`box:${pin.id}`]).toBe(1);
    expect(highValues['box:Y']).toBe(0);
    const withLow = addWire(wired.circuit, { compId: 'lo', pinId: 'Y' }, { compId: 'box', pinId: pin.id });
    expect(evaluate(withLow, wired.library, {}).values['box:Y']).toBe(1);
    expect(validateLibrary(wired.library)).toEqual([]);

    const named = renameChipPin(wired, 'chip', pin.id, 'Enable');
    expect(named.library[0]?.pins.find((item) => item.id === pin.id)?.name).toBe('Enable');
    expect(named.circuit.wires.map((wire) => wire.id)).toEqual(['wKeep']);
    const attached = {
      ...named,
      circuit: addWire(named.circuit, { compId: 'lo', pinId: 'Y' }, { compId: 'box', pinId: pin.id }),
    };
    const removed = deleteFromView(attached, ['sw'], []);
    expect(removed.library[0]?.pins.map((item) => item.id)).toEqual(['A', 'Y']);
    expect(removed.library[0]?.circuit.components.map((comp) => comp.id).sort()).toEqual(['extra', 'n']);
    expect(removed.library[0]?.circuit.wires).toEqual([]);
    expect(removed.circuit.wires.map((wire) => wire.id)).toEqual(['wKeep']);
  });

  it('does not add a pin for a toggle on the board, and an old toggle inside a chip still drives', () => {
    const doc: Doc = {
      library: [
        {
          id: 'chip',
          name: 'Box',
          pins: [
            { id: 'Y', name: 'Y', dir: 'out', side: 'right', order: 0, binding: { compId: 'n', pinId: 'Y' } },
            { id: 'Q', name: 'Q', dir: 'out', side: 'right', order: 1, binding: { compId: 'old', pinId: 'Q' } },
          ],
          circuit: {
            components: [
              { id: 'old', kind: 'toggle', x: 0, y: 40, on: true },
              { id: 'n', kind: 'not', x: 160, y: 40 },
            ],
            wires: [{ id: 'inner', a: { compId: 'old', pinId: 'Q' }, b: { compId: 'n', pinId: 'A' } }],
          },
        },
      ],
      circuit: {
        components: [
          { id: 'box', kind: 'ic', icId: 'chip', x: 0, y: 0 },
          { id: 'lamp', kind: 'bulb', x: 400, y: 0 },
        ],
        wires: [{ id: 'keep', a: { compId: 'box', pinId: 'Y' }, b: { compId: 'lamp', pinId: 'A' } }],
      },
      view: [{ kind: 'board' }],
    };
    const onBoard = placePart(doc, { id: 'loose', kind: 'toggle', x: 200, y: 0, on: false });
    expect(onBoard.library[0]?.pins).toEqual(doc.library[0]?.pins);
    expect(onBoard.library[0]?.circuit.components.map((comp) => comp.id)).toEqual(['old', 'n']);
    const values = evaluate(doc.circuit, doc.library, {}).values;
    expect(values['box:Y']).toBe(0);
    expect(values['box:Q']).toBe(1);
    expect(values['lamp:A']).toBe(0);
    const inside = { ...doc, view: [{ kind: 'board' as const }, { kind: 'chip' as const, icId: 'chip' }] };
    const removed = deleteFromView(inside, ['old'], []);
    expect(removed.library[0]?.pins.map((pin) => pin.id)).toEqual(['Y', 'Q']);
    expect(removed.library[0]?.circuit.components.map((comp) => comp.id)).toEqual(['n']);
    expect(removed.circuit.wires.map((wire) => wire.id)).toEqual(['keep']);
  });

  it('still rejects a chip input bound to a gate output', () => {
    const errors = validateLibrary([
      {
        id: 'bad',
        name: 'Bad',
        pins: [{ id: 'A', name: 'A', dir: 'in', side: 'left', order: 0, binding: { compId: 'n', pinId: 'Y' } }],
        circuit: { components: [{ id: 'n', kind: 'not', x: 0, y: 0 }], wires: [] },
      },
    ]);
    expect(errors).toEqual(['Bad pin A binds a out but is marked in']);
  });

  it('keeps a sound chip and a clock inside a custom chip', () => {
    const circuit: Circuit = {
      components: [
        { id: 'clk', kind: 'clock', x: 0, y: 0, hz: 100 },
        { id: 'clkLoose', kind: 'clock', x: 0, y: 160, hz: 6.5 },
        { id: 'clkOut', kind: 'clock', x: 0, y: 240, hz: 5 },
        { id: 'hi', kind: 'high', x: 0, y: 80 },
        { id: 's', kind: 'sound', x: 200, y: 80, soundMode: 'synth' },
        { id: 'n', kind: 'not', x: 200, y: 0 },
        { id: 'n2', kind: 'not', x: 200, y: 240 },
        { id: 'lamp', kind: 'bulb', x: 420, y: 0 },
      ],
      wires: [
        { id: 'wclk', a: { compId: 'clk', pinId: 'Q' }, b: { compId: 'n', pinId: 'A' } },
        { id: 'wen', a: { compId: 'hi', pinId: 'Y' }, b: { compId: 's', pinId: 'En' } },
        { id: 'wout', a: { compId: 'n', pinId: 'Y' }, b: { compId: 'lamp', pinId: 'A' } },
        { id: 'wext', a: { compId: 'clkOut', pinId: 'Q' }, b: { compId: 'n2', pinId: 'A' } },
      ],
    };
    const selected = ['clk', 'clkLoose', 'hi', 's', 'n', 'n2'];
    const drafts = suggestPins(circuit, selected, []);
    expect(drafts.some((pin) => pin.binding.compId === 's' || pin.binding.compId === 'clk' || pin.binding.compId === 'clkLoose')).toBe(
      false,
    );
    expect(drafts.find((pin) => pin.binding.compId === 'n2')?.name).toBe('5Hz Clock');
    expect(drafts.find((pin) => pin.binding.compId === 'n' && pin.binding.pinId === 'Y')?.dir).toBe('out');

    const doc = createIntegratedCircuit(board(circuit), selected, 'Cart', drafts);
    const chip = doc.library[0];
    const ic = doc.circuit.components.find((comp) => comp.kind === 'ic');
    if (!chip || !ic) throw new Error('missing chip');
    const inner = new Map(chip.circuit.components.map((comp) => [comp.id, comp]));
    expect(chip.pins.every((pin) => inner.get(pin.binding.compId)?.kind !== 'sound')).toBe(true);
    expect(chip.pins.every((pin) => inner.get(pin.binding.compId)?.kind !== 'clock')).toBe(true);
    expect(chip.circuit.components.find((comp) => comp.kind === 'clock' && comp.hz === 100)).toBeTruthy();
    expect(chip.circuit.components.find((comp) => comp.kind === 'clock' && comp.hz === 6.5)).toBeTruthy();
    expect(chip.circuit.components.some((comp) => comp.kind === 'sound' && comp.soundMode === 'synth')).toBe(true);
    expect(doc.circuit.components.some((comp) => comp.kind === 'clock' && comp.hz === 5)).toBe(true);
    expect(icContainsSound(ic.icId, doc.library)).toBe(true);
    expect(validateLibrary(doc.library)).toEqual([]);

    const quiet = evaluate(doc.circuit, doc.library, {}).values;
    const out = chip.pins.find((pin) => pin.binding.pinId === 'Y');
    if (!out) throw new Error('missing output');
    expect(quiet[`${ic.id}:${out.id}`]).toBe(1);
    expect(quiet['lamp:A']).toBe(1);
    const heard = evaluate(doc.circuit, doc.library, {});
    const sound = chip.circuit.components.find((comp) => comp.kind === 'sound');
    expect(heard.voices).toEqual([
      { path: `root/${ic.id}/${sound?.id}`, channel: 0, en: true, hz: noteHz(0), wave: 0, volume: 3 },
    ]);

    const clock = chip.circuit.components.find((comp) => comp.kind === 'clock' && comp.hz === 100);
    if (!clock) throw new Error('missing clock');
    const memory: Memory = {};
    runFrame(doc.circuit, doc.library, memory, new Set(), 5, 'root');
    const ticked = evaluate(doc.circuit, doc.library, memory).values;
    expect(ticked[`${ic.id}:${out.id}`]).toBe(0);
    expect(ticked['lamp:A']).toBe(0);
    expect(memory[`root/${ic.id}/${clock.id}`]?.phase).toBe(1);
    expect(clock.hz).toBe(100);

    const sealed = createIntegratedCircuit(
      board({
        components: [
          { id: 'clk', kind: 'clock', x: 0, y: 0, hz: 50 },
          { id: 's', kind: 'sound', x: 80, y: 0, soundMode: 'dac' },
        ],
        wires: [],
      }),
      ['clk', 's'],
      'Beep',
      [],
    );
    expect(sealed.library[0]?.pins).toEqual([]);
    expect(sealed.library[0]?.circuit.components.find((comp) => comp.kind === 'clock')?.hz).toBe(50);
    expect(sealed.library[0]?.circuit.components.find((comp) => comp.kind === 'sound')?.soundMode).toBe('dac');
    expect(icContainsSound(sealed.circuit.components.find((comp) => comp.kind === 'ic')?.icId, sealed.library)).toBe(true);
  });
});
