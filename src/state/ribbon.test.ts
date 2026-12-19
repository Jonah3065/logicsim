import { describe, expect, it } from 'vitest';
import { screenPinSpecs } from '../sim/screen.ts';
import type { Circuit, Doc } from '../types.ts';
import { createIntegratedCircuit } from './doc.ts';
import { parseWorkspace } from './persist.ts';
import { addRibbon, byTop, chooseInputs, layoutRibbons, pinGesture, togglePin, wireSelection, type RibbonPin } from './ribbon.ts';

function pin(compId: string, pinId: string, y: number): RibbonPin {
  return { compId, pinId, y };
}

describe('ribbon cables', () => {
  it('groups pins on one part and sorts them top to bottom', () => {
    const first = togglePin([], pin('chip', 'Y', 40));
    const second = togglePin(first, pin('chip', 'Q', 10));
    const removed = togglePin(second, pin('chip', 'Y', 40));
    expect(byTop(second).map((item) => item.pinId)).toEqual(['Q', 'Y']);
    expect(removed.map((item) => item.pinId)).toEqual(['Q']);
    expect(togglePin(second, pin('other', 'A', 0)).map((item) => item.compId)).toEqual(['other']);
  });

  it('connects every default screen pin from the top pin downward', () => {
    const specs = screenPinSpecs(16);
    expect(specs.map((spec) => spec.id)).toEqual(['X1', 'X2', 'X4', 'X8', 'Y1', 'Y2', 'Y4', 'Y8', 'R', 'G', 'B', 'I', 'Wr', 'Clr']);
    const inputs = specs.map((spec, index) => pin('screen', spec.id, index * 24));
    const choice = chooseInputs(specs.length, 'X1', null, [...inputs].reverse());
    expect('pins' in choice && choice.pins.map((item) => item.pinId)).toEqual(specs.map((spec) => spec.id));
    expect(chooseInputs(specs.length, 'Wr', null, inputs)).toEqual({
      message: 'Need 14 input pins from there downward.',
    });
    const picked = [pin('screen', 'R', 80), pin('screen', 'B', 120), pin('screen', 'G', 100)];
    const grouped = chooseInputs(3, 'B', picked, inputs);
    expect('pins' in grouped && grouped.pins.map((item) => item.pinId)).toEqual(['R', 'G', 'B']);
  });

  it('drags a ribbon from any selected output and a single wire from any other pin', () => {
    const outputs = [pin('chip', 'Q', 0), pin('chip', 'Y', 20)];
    expect(pinGesture('chip', 'Y', outputs)).toBe('ribbon');
    expect(pinGesture('chip', 'Q', outputs)).toBe('ribbon');
    expect(pinGesture('chip', 'Z', outputs)).toBe('wire');
    expect(pinGesture('chip', 'Q', outputs.slice(0, 1))).toBe('wire');
  });

  it('refuses a grouped input list of the wrong length and a short downward run', () => {
    const inputs = [0, 1, 2, 3, 4].map((index) => pin('screen', `p${index}`, index));
    expect(chooseInputs(3, 'p0', inputs.slice(0, 2), inputs)).toEqual({
      message: 'That group has 2 inputs. The ribbon has 3 outputs.',
    });
    expect(chooseInputs(3, 'p4', null, inputs)).toEqual({ message: 'Need 3 input pins from there downward.' });
    const downward = chooseInputs(3, 'p1', null, inputs);
    expect('pins' in downward && downward.pins.map((item) => item.pinId)).toEqual(['p1', 'p2', 'p3']);
  });

  it('does not rewrite a wire that is already there', () => {
    const existing = { id: 'old', a: { compId: 'o', pinId: 'Q' }, b: { compId: 'i', pinId: 'A' } };
    const circuit: Circuit = { components: [], wires: [existing] };
    const sources = [
      { compId: 'o', pinId: 'Q' },
      { compId: 'o', pinId: 'Y' },
    ];
    const targets = [
      { compId: 'i', pinId: 'A' },
      { compId: 'i', pinId: 'B' },
    ];
    const result = addRibbon(circuit, sources, targets);
    expect(result.added).toBe(1);
    expect(result.circuit.wires[0]).toBe(existing);
    expect(existing).not.toHaveProperty('bundle');
    expect(result.circuit.wires[1]?.bundle).toEqual(expect.any(String));
    expect(circuit.wires).toEqual([existing]);
    expect(addRibbon(result.circuit, sources, targets)).toEqual({ circuit: result.circuit, added: 0 });
  });

  it('selects every strand of a cable', () => {
    const wires = [
      { id: 'a', a: { compId: 'o', pinId: 'Q' }, b: { compId: 'i', pinId: 'A' }, bundle: 'rb' },
      { id: 'b', a: { compId: 'o', pinId: 'Y' }, b: { compId: 'i', pinId: 'B' }, bundle: 'rb' },
      { id: 'c', a: { compId: 'o', pinId: 'Z' }, b: { compId: 'i', pinId: 'C' } },
    ];
    expect(wireSelection(wires, 'a', false, [])).toEqual(['a', 'b']);
    expect(wireSelection(wires, 'c', false, [])).toEqual(['c']);
    expect(wireSelection(wires, 'b', true, ['a', 'b', 'c'])).toEqual(['c']);
  });

  it('draws one trunk between the two parts', () => {
    const wires = [
      { id: 'a', a: { compId: 'o', pinId: 'Q' }, b: { compId: 'i', pinId: 'A' }, bundle: 'rb' },
      { id: 'b', a: { compId: 'o', pinId: 'Y' }, b: { compId: 'i', pinId: 'B' }, bundle: 'rb' },
      { id: 'loose', a: { compId: 'o', pinId: 'Z' }, b: { compId: 'i', pinId: 'C' } },
    ];
    const at: Record<string, { x: number; y: number }> = {
      'o:Q': { x: 0, y: 0 },
      'o:Y': { x: 0, y: 20 },
      'o:Z': { x: 0, y: 40 },
      'i:A': { x: 100, y: 0 },
      'i:B': { x: 100, y: 20 },
      'i:C': { x: 100, y: 40 },
    };
    const laid = layoutRibbons(wires, (ref) => at[`${ref.compId}:${ref.pinId}`] ?? null);
    expect(laid.loose.map((wire) => wire.id)).toEqual(['loose']);
    expect(laid.ribbons).toHaveLength(1);
    expect(laid.ribbons[0]?.trunk).toEqual({ x1: 0, y1: 10, x2: 100, y2: 10 });
    expect(laid.ribbons[0]?.legs).toHaveLength(4);
  });

  it('keeps an inner ribbon together and leaves an ordinary wire alone', () => {
    const doc: Doc = {
      library: [],
      view: [{ kind: 'board' }],
      circuit: {
        components: [
          { id: 'a', kind: 'high', x: 0, y: 0 },
          { id: 'b', kind: 'bulb', x: 80, y: 0 },
          { id: 'c', kind: 'low', x: 0, y: 40 },
          { id: 'd', kind: 'bulb', x: 80, y: 40 },
        ],
        wires: [
          { id: 'w1', a: { compId: 'a', pinId: 'Y' }, b: { compId: 'b', pinId: 'A' }, bundle: 'old' },
          { id: 'w2', a: { compId: 'c', pinId: 'Y' }, b: { compId: 'd', pinId: 'A' }, bundle: 'old' },
        ],
      },
    };
    const bundled = createIntegratedCircuit(doc, ['a', 'b', 'c', 'd'], 'Box', []);
    const inner = bundled.library[0]?.circuit.wires ?? [];
    expect(inner).toHaveLength(2);
    expect(inner[0]?.bundle).toBeTruthy();
    expect(inner[0]?.bundle).toBe(inner[1]?.bundle);
    expect(inner[0]?.bundle).not.toBe('old');

    const plain = createIntegratedCircuit(
      {
        ...doc,
        circuit: {
          ...doc.circuit,
          wires: [{ id: 'w1', a: { compId: 'a', pinId: 'Y' }, b: { compId: 'b', pinId: 'A' } }],
        },
      },
      ['a', 'b'],
      'Pair',
      [],
    );
    const cloned = plain.library[0]?.circuit.wires[0];
    expect(cloned && 'bundle' in cloned).toBe(false);
  });

  it('keeps old wires bare and keeps a saved clock rate', () => {
    const parsed = parseWorkspace({
      kind: 'logicsim-workspace',
      version: 1,
      doc: {
        library: [],
        view: [{ kind: 'board' }],
        circuit: {
          components: [
            { id: 'c', kind: 'clock', x: 0, y: 0, hz: 6.5 },
            { id: 's', kind: 'sound', x: 10, y: 10, soundMode: 'dac' },
            { id: 't', kind: 'toggle', x: 0, y: 20, on: true },
          ],
          wires: [
            { id: 'old', a: { compId: 'c', pinId: 'Q' }, b: { compId: 't', pinId: 'Q' } },
            { id: 'rib', a: { compId: 'c', pinId: 'Q' }, b: { compId: 's', pinId: 'Wr' }, bundle: 'rb1' },
            { id: 'blank', a: { compId: 'c', pinId: 'Q' }, b: { compId: 's', pinId: 'D1' }, bundle: '' },
          ],
        },
      },
      memory: {},
    });
    const clock = parsed?.doc.circuit.components.find((comp) => comp.id === 'c');
    const sound = parsed?.doc.circuit.components.find((comp) => comp.id === 's');
    const toggle = parsed?.doc.circuit.components.find((comp) => comp.id === 't');
    expect(clock).toEqual({ id: 'c', kind: 'clock', x: 0, y: 0, hz: 6.5 });
    expect(sound?.soundMode).toBe('dac');
    expect(toggle).toEqual({ id: 't', kind: 'toggle', x: 0, y: 20, on: true });
    const old = parsed?.doc.circuit.wires.find((wire) => wire.id === 'old');
    expect(old).toEqual({ id: 'old', a: { compId: 'c', pinId: 'Q' }, b: { compId: 't', pinId: 'Q' } });
    expect(old && 'bundle' in old).toBe(false);
    expect(parsed?.doc.circuit.wires.find((wire) => wire.id === 'rib')?.bundle).toBe('rb1');
    expect(parsed?.doc.circuit.wires.find((wire) => wire.id === 'blank')).not.toHaveProperty('bundle');
  });
});
