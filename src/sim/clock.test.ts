import { describe, expect, it } from 'vitest';
import { buildPack, CHIP } from '../model/library.ts';
import type { Circuit, Memory } from '../types.ts';
import { evaluate, runFrame } from './engine.ts';

function count(values: Record<string, 0 | 1 | 'X'>): number {
  let n = 0;
  [1, 2, 4, 8].forEach((weight, index) => {
    if (values[`u:Q${weight}`] === 1) n |= 1 << index;
  });
  return n;
}

describe('fast clocks', () => {
  const library = buildPack();

  function board(hz: number): Circuit {
    return {
      components: [
        { id: 'clk', kind: 'clock', x: 0, y: 0, hz },
        { id: 'u', kind: 'ic', x: 40, y: 0, icId: CHIP.cnt4 },
      ],
      wires: [{ id: 'w', a: { compId: 'clk', pinId: 'Q' }, b: { compId: 'u', pinId: 'Clk' } }],
    };
  }

  it('toggles a 100 Hz clock four times in 20 ms', () => {
    const circuit = board(100);
    const memory: Memory = {};
    runFrame(circuit, library, memory, new Set(), 20, 'root');
    const values = evaluate(circuit, library, memory).values;
    expect(count(values)).toBe(2);
    expect(memory['root/clk']?.phase).toBe(0);
    expect(memory['root/clk']?.acc).toBe(0);
    expect(circuit.components[0]?.hz).toBe(100);
  });

  it('accepts 200 Hz and trims a long frame to 16 edges', () => {
    const quick: Memory = {};
    runFrame(board(200), library, quick, new Set(), 5, 'root');
    expect(count(evaluate(board(200), library, quick).values)).toBe(1);
    expect(quick['root/clk']?.phase).toBe(0);
    expect(quick['root/clk']?.acc).toBe(0);

    const hitch: Memory = {};
    const circuit = board(200);
    runFrame(circuit, library, hitch, new Set(), 100, 'root');
    expect(count(evaluate(circuit, library, hitch).values)).toBe(8);
    expect(hitch['root/clk']?.phase).toBe(0);
    expect(hitch['root/clk']?.acc).toBeCloseTo(2.5);
    expect(circuit.components[0]?.hz).toBe(200);
  });

  it('keeps ticking when the clock is packaged inside a custom IC', () => {
    const cart = 'cart';
    const nested: Circuit = {
      components: [{ id: 'u', kind: 'ic', icId: cart, x: 0, y: 0 }],
      wires: [],
    };
    const chips = [
      ...library,
      {
        id: cart,
        name: 'Cart',
        pins: [
          { id: 'Q1', name: 'Q1', dir: 'out' as const, side: 'right' as const, order: 0, binding: { compId: 'cnt', pinId: 'Q1' } },
          { id: 'Q2', name: 'Q2', dir: 'out' as const, side: 'right' as const, order: 1, binding: { compId: 'cnt', pinId: 'Q2' } },
          { id: 'Q4', name: 'Q4', dir: 'out' as const, side: 'right' as const, order: 2, binding: { compId: 'cnt', pinId: 'Q4' } },
          { id: 'Q8', name: 'Q8', dir: 'out' as const, side: 'right' as const, order: 3, binding: { compId: 'cnt', pinId: 'Q8' } },
        ],
        circuit: {
          components: [
            { id: 'clk', kind: 'clock' as const, x: 0, y: 0, hz: 100 },
            { id: 'cnt', kind: 'ic' as const, icId: CHIP.cnt4, x: 80, y: 0 },
          ],
          wires: [{ id: 'w', a: { compId: 'clk', pinId: 'Q' }, b: { compId: 'cnt', pinId: 'Clk' } }],
        },
      },
    ];
    const memory: Memory = {};
    runFrame(nested, chips, memory, new Set(), 20, 'root');
    expect(count(evaluate(nested, chips, memory).values)).toBe(2);
    expect(memory['root/u/clk']?.phase).toBe(0);
    expect(memory['root/u/clk']?.acc).toBe(0);
    expect(chips.at(-1)?.circuit.components[0]?.hz).toBe(100);
  });
});
