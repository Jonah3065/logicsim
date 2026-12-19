import { describe, expect, it } from 'vitest';
import { expandNoteDrag } from './geom.ts';
import { hitBody } from '../ui/draw.ts';
import { evaluate } from '../sim/engine.ts';
import { parseWorkspace, workspaceFile } from '../state/persist.ts';
import { placeNote, suggestPins } from '../state/doc.ts';
import type { Circuit, Doc } from '../types.ts';

function board(circuit: Circuit): Doc {
  return { library: [], circuit, view: [{ kind: 'board' }] };
}

describe('notes', () => {
  it('round-trips a note and ignores fields that are not part of a note', () => {
    const doc = board({
      components: [
        {
          id: 'n',
          kind: 'note',
          x: 20,
          y: 40,
          w: 300,
          h: 180,
          label: 'GPU',
          description: '  Draws the screen  ',
          color: 'teal',
        },
        { id: 'g', kind: 'not', x: 80, y: 80, w: 999, description: 'nope', color: 'red' },
      ],
      wires: [],
    });
    const parsed = parseWorkspace(workspaceFile(doc, {}));
    const note = parsed?.doc.circuit.components.find((comp) => comp.id === 'n');
    const gate = parsed?.doc.circuit.components.find((comp) => comp.id === 'g');
    expect(note).toMatchObject({
      kind: 'note',
      x: 20,
      y: 40,
      w: 300,
      h: 180,
      label: 'GPU',
      description: 'Draws the screen',
      color: 'teal',
    });
    expect(gate).toEqual({ id: 'g', kind: 'not', x: 80, y: 80 });
  });

  it('drops an unknown note color and keeps an older board unchanged', () => {
    const parsed = parseWorkspace({
      kind: 'logicsim-workspace',
      version: 1,
      doc: {
        library: [],
        circuit: {
          components: [
            { id: 'n', kind: 'note', x: 0, y: 0, color: 'pink' },
            { id: 'h', kind: 'high', x: 10, y: 10 },
          ],
          wires: [],
        },
        view: [{ kind: 'board' }],
      },
      memory: {},
    });
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 'n')?.color).toBe('amber');
    expect(parsed?.doc.circuit.components.find((comp) => comp.id === 'h')).toEqual({
      id: 'h',
      kind: 'high',
      x: 10,
      y: 10,
    });
  });

  it('moves the parts inside a note, including a nested note, and leaves the rest', () => {
    const circuit: Circuit = {
      components: [
        { id: 'outer', kind: 'note', x: 0, y: 0, w: 500, h: 400, label: 'Outer' },
        { id: 'inner', kind: 'note', x: 40, y: 40, w: 200, h: 160, label: 'Inner' },
        { id: 'in', kind: 'not', x: 80, y: 80 },
        { id: 'out', kind: 'and', x: 700, y: 80, inputCount: 2 },
      ],
      wires: [],
    };
    expect(expandNoteDrag(circuit, [], ['outer']).sort()).toEqual(['in', 'inner', 'outer']);
    expect(expandNoteDrag(circuit, [], ['inner']).sort()).toEqual(['in', 'inner']);
    expect(expandNoteDrag(circuit, [], ['out'])).toEqual(['out']);
  });

  it('clicks the gate on top of a note', () => {
    const circuit: Circuit = {
      components: [
        { id: 'n', kind: 'note', x: 0, y: 0, w: 400, h: 300, label: 'Box' },
        { id: 'g', kind: 'not', x: 40, y: 40 },
      ],
      wires: [],
    };
    expect(hitBody(circuit, [], 50, 50)?.id).toBe('g');
    expect(hitBody(circuit, [], 300, 220)?.id).toBe('n');
  });

  it('does not change a wire when a note is added', () => {
    const circuit: Circuit = {
      components: [
        { id: 'h', kind: 'high', x: 0, y: 0 },
        { id: 'b', kind: 'bulb', x: 160, y: 0 },
      ],
      wires: [{ id: 'w', a: { compId: 'h', pinId: 'Y' }, b: { compId: 'b', pinId: 'A' } }],
    };
    const before = evaluate(circuit, [], {}).values['b:A'];
    const withNote = placeNote(board(circuit), {
      id: 'n',
      kind: 'note',
      x: 0,
      y: 0,
      w: 400,
      h: 200,
      label: 'Power',
    });
    expect(withNote.circuit.components[0]?.kind).toBe('note');
    expect(withNote.circuit.wires).toEqual(circuit.wires);
    expect(evaluate(withNote.circuit, [], {}).values['b:A']).toBe(before);
    expect(before).toBe(1);
    const inside = {
      ...board(circuit),
      view: [{ kind: 'board' as const }, { kind: 'chip' as const, icId: 'chip' }],
      library: [
        {
          id: 'chip',
          name: 'Box',
          pins: [],
          circuit,
        },
      ],
    };
    const edited = placeNote(inside, {
      id: 'n2',
      kind: 'note',
      x: 0,
      y: 0,
      w: 240,
      h: 120,
      label: 'Inside',
    });
    expect(edited.library[0]?.pins).toEqual([]);
    expect(suggestPins(edited.library[0]!.circuit, ['n2', 'h'], []).map((pin) => pin.binding.compId)).toEqual(['h']);
  });
});
