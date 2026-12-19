import { describe, expect, it } from 'vitest';
import { buildDemo } from '../model/demo.ts';
import { buildPack } from '../model/library.ts';
import type { Circuit } from '../types.ts';
import { evaluate } from './engine.ts';

describe('direct wires', () => {
  it('drives a bulb from a high constant', () => {
    const circuit: Circuit = {
      components: [
        { id: 'h', kind: 'high', x: 0, y: 0 },
        { id: 'b', kind: 'bulb', x: 80, y: 0 },
      ],
      wires: [{ id: 'w', a: { compId: 'h', pinId: 'Y' }, b: { compId: 'b', pinId: 'A' } }],
    };
    expect(evaluate(circuit, [], {}).values['b:A']).toBe(1);
    expect(evaluate(circuit, [], {}).values['h:Y']).toBe(1);
  });

  it('drives a bulb added onto the demo board', () => {
    const library = buildPack();
    const circuit = buildDemo(library);
    circuit.components.push({ id: 'h', kind: 'high', x: 1280, y: 340 });
    circuit.components.push({ id: 'b', kind: 'bulb', x: 1280, y: 340 });
    circuit.wires.push({ id: 'w', a: { compId: 'h', pinId: 'Y' }, b: { compId: 'b', pinId: 'A' } });
    const values = evaluate(circuit, library, {}).values;
    expect(values['h:Y']).toBe(1);
    expect(values['b:A']).toBe(1);
  });
});
