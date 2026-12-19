import type { Circuit, CustomIc, Memory } from '../types.ts';
import { evaluate } from '../sim/engine.ts';
import { BIT_WEIGHTS, CHIP, cpuIn, cpuOut } from './library.ts';

export const DEMO_IDS = {
  sub: 'swSub',
  la: 'swLA',
  lb: 'swLB',
  sel: 'swSel',
  clk: 'btnClk',
  cpu: 'cpu',
  hexLo: 'hexLo',
  hexHi: 'hexHi',
  ov: 'ov',
} as const;

export function dataSwitchId(weight: number): string {
  return `d${weight}`;
}

/** Board wired to the 8-bit CPU. Registers start at 0 until primeDemo runs. */
export function buildDemo(library: readonly CustomIc[]): Circuit {
  const cpu = library.find((chip) => chip.id === CHIP.cpu);
  if (!cpu) throw new Error('8-Bit CPU Core is missing from the library');
  const circuit: Circuit = { components: [], wires: [] };
  let wireNum = 0;
  const wire = (a: string, ap: string, b: string, bp: string) => {
    wireNum += 1;
    circuit.wires.push({
      id: `dw${wireNum}`,
      a: { compId: a, pinId: ap },
      b: { compId: b, pinId: bp },
    });
  };
  const controls: { id: string; label: string }[] = [
    { id: DEMO_IDS.sub, label: 'Sub' },
    { id: DEMO_IDS.la, label: 'LA' },
    { id: DEMO_IDS.lb, label: 'LB' },
    { id: DEMO_IDS.sel, label: 'Sel' },
  ];
  controls.forEach((item, index) => {
    circuit.components.push({
      id: item.id,
      kind: 'toggle',
      x: 40,
      y: 40 + index * 100,
      label: item.label,
      on: false,
    });
  });
  circuit.components.push({
    id: DEMO_IDS.clk,
    kind: 'button',
    x: 40,
    y: 440,
    label: 'Clk',
  });
  BIT_WEIGHTS.forEach((weight, index) => {
    circuit.components.push({
      id: dataSwitchId(weight),
      kind: 'toggle',
      x: 220,
      y: 40 + index * 88,
      label: String(weight),
      on: false,
    });
  });
  circuit.components.push({
    id: DEMO_IDS.cpu,
    kind: 'ic',
    icId: CHIP.cpu,
    x: 480,
    y: 80,
    label: 'CPU',
  });
  circuit.components.push({
    id: DEMO_IDS.ov,
    kind: 'bulb',
    x: 860,
    y: 40,
    label: 'Ov',
  });
  circuit.components.push({
    id: DEMO_IDS.hexLo,
    kind: 'hex',
    x: 860,
    y: 180,
    label: 'Low',
  });
  circuit.components.push({
    id: DEMO_IDS.hexHi,
    kind: 'hex',
    x: 860,
    y: 380,
    label: 'High',
  });

  wire(DEMO_IDS.sub, 'Q', DEMO_IDS.cpu, 'Sub');
  wire(DEMO_IDS.la, 'Q', DEMO_IDS.cpu, 'LA');
  wire(DEMO_IDS.lb, 'Q', DEMO_IDS.cpu, 'LB');
  wire(DEMO_IDS.sel, 'Q', DEMO_IDS.cpu, 'Sel');
  wire(DEMO_IDS.clk, 'Q', DEMO_IDS.cpu, 'Clk');
  for (const weight of BIT_WEIGHTS) {
    wire(dataSwitchId(weight), 'Q', DEMO_IDS.cpu, cpuIn(weight));
  }
  const low: [number, string][] = [
    [1, '1'],
    [2, '2'],
    [4, '4'],
    [8, '8'],
  ];
  const high: [number, string][] = [
    [16, '1'],
    [32, '2'],
    [64, '4'],
    [128, '8'],
  ];
  for (const [weight, pin] of low) wire(DEMO_IDS.cpu, cpuOut(weight), DEMO_IDS.hexLo, pin);
  for (const [weight, pin] of high) wire(DEMO_IDS.cpu, cpuOut(weight), DEMO_IDS.hexHi, pin);
  wire(DEMO_IDS.cpu, 'Ov', DEMO_IDS.ov, 'A');
  return circuit;
}

function findComp(circuit: Circuit, id: string) {
  const comp = circuit.components.find((item) => item.id === id);
  if (!comp) throw new Error(`Missing demo component ${id}`);
  return comp;
}

/**
 * Load A with 20 and B with 10, then leave every switch off.
 * The hex displays then read 1E (30) with overflow low.
 */
export function primeDemo(circuit: Circuit, library: readonly CustomIc[]): Memory {
  const memory: Memory = {};
  const setOn = (id: string, on: boolean) => {
    findComp(circuit, id).on = on;
  };
  const setBits = (value: number) => {
    for (const weight of BIT_WEIGHTS) setOn(dataSwitchId(weight), (value & weight) !== 0);
  };
  const pulse = () => {
    evaluate(circuit, library, memory, new Set());
    evaluate(circuit, library, memory, new Set([DEMO_IDS.clk]));
    evaluate(circuit, library, memory, new Set());
  };

  setOn(DEMO_IDS.sub, false);
  setOn(DEMO_IDS.la, false);
  setOn(DEMO_IDS.lb, false);
  setOn(DEMO_IDS.sel, false);
  setBits(20);
  setOn(DEMO_IDS.la, true);
  pulse();
  setOn(DEMO_IDS.la, false);
  setBits(10);
  setOn(DEMO_IDS.lb, true);
  setOn(DEMO_IDS.sel, false);
  pulse();
  setOn(DEMO_IDS.lb, false);
  setBits(0);
  setOn(DEMO_IDS.sub, false);
  setOn(DEMO_IDS.sel, false);
  evaluate(circuit, library, memory, new Set());
  return memory;
}
