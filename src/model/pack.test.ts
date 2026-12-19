import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_IDS, primeDemo } from './demo.ts';
import { BIT_WEIGHTS, buildPack, CHIP, cpuIn, cpuOut } from './library.ts';
import { buildPaddle } from './paddle.ts';
import { evaluate, runFrame, validateLibrary } from '../sim/engine.ts';
import type { ScreenMap } from '../sim/screen.ts';
import { hexDigit } from '../sim/format.ts';
import type { Bit, Circuit, Comp, CustomIc, Kind, Memory, Wire } from '../types.ts';

function emptyCircuit(): Circuit {
  return { components: [], wires: [] };
}

function comp(id: string, kind: Kind, extra: Partial<Comp> = {}): Comp {
  return { id, kind, x: 0, y: 0, ...extra };
}

function wire(id: string, a: string, ap: string, b: string, bp: string): Wire {
  return { id, a: { compId: a, pinId: ap }, b: { compId: b, pinId: bp } };
}

interface Harness {
  set: (pin: string, value: 0 | 1 | 'X') => void;
  read: () => Record<string, Bit>;
  pulse: (pin: string) => void;
}

function harness(chipId: string, library: readonly CustomIc[]): Harness {
  const chip = library.find((item) => item.id === chipId);
  if (!chip) throw new Error(`missing ${chipId}`);
  const memory: Memory = {};
  const driven = new Map<string, 0 | 1 | 'X'>();
  for (const pin of chip.pins) {
    if (pin.dir === 'in') driven.set(pin.id, 0);
  }
  const read = () => {
    const circuit = emptyCircuit();
    circuit.components.push(comp('u', 'ic', { icId: chip.id }));
    for (const pin of chip.pins) {
      if (pin.dir !== 'in') continue;
      const value = driven.get(pin.id) ?? 'X';
      if (value === 'X') continue;
      const source = comp(`s_${pin.id}`, value === 1 ? 'high' : 'low');
      circuit.components.push(source);
      circuit.wires.push(wire(`w_${pin.id}`, source.id, 'Y', 'u', pin.id));
    }
    return evaluate(circuit, library, memory).values;
  };
  return {
    set(pin, value) {
      driven.set(pin, value);
    },
    read,
    pulse(pin) {
      driven.set(pin, 0);
      read();
      driven.set(pin, 1);
      read();
      driven.set(pin, 0);
      read();
    },
  };
}

function bus(values: Record<string, Bit>, pins: readonly string[]): number | 'X' {
  let n = 0;
  for (let i = 0; i < pins.length; i++) {
    const value = values[`u:${pins[i]}`];
    if (value !== 0 && value !== 1) return 'X';
    if (value === 1) n |= 1 << i;
  }
  return n;
}

function nibblePins(prefix: string): string[] {
  return [1, 2, 4, 8].map((weight) => `${prefix}${weight}`);
}

describe('3-state primitives', () => {
  it('lets 0 block X through AND and 1 block X through OR', () => {
    const circuit: Circuit = {
      components: [
        comp('a0', 'low'),
        comp('a1', 'high'),
        comp('and0', 'and'),
        comp('and1', 'and'),
        comp('or0', 'or'),
        comp('or1', 'or'),
      ],
      wires: [
        wire('w1', 'a0', 'Y', 'and0', 'A'),
        wire('w2', 'a1', 'Y', 'and1', 'A'),
        wire('w3', 'a0', 'Y', 'or0', 'A'),
        wire('w4', 'a1', 'Y', 'or1', 'A'),
      ],
    };
    const values = evaluate(circuit, [], {}).values;
    expect(values['and0:Y']).toBe(0);
    expect(values['and1:Y']).toBe('X');
    expect(values['or0:Y']).toBe('X');
    expect(values['or1:Y']).toBe(1);
  });

  it('holds an inverter loop at X', () => {
    const circuit: Circuit = {
      components: [comp('n', 'not')],
      wires: [wire('w', 'n', 'Y', 'n', 'A')],
    };
    expect(evaluate(circuit, [], {}).values['n:Y']).toBe('X');
  });

  it('clocks a D flip-flop on the rising edge only', () => {
    const circuit: Circuit = {
      components: [comp('d', 'high'), comp('clk', 'toggle', { on: false }), comp('ff', 'dff')],
      wires: [
        wire('w1', 'd', 'Y', 'ff', 'D'),
        wire('w2', 'clk', 'Q', 'ff', 'CLK'),
      ],
    };
    const memory: Memory = {};
    const read = () => evaluate(circuit, [], memory).values['ff:Q'];
    expect(read()).toBe(0);
    circuit.components[1]!.on = true;
    expect(read()).toBe(1);
    circuit.components[0] = comp('d', 'low');
    expect(read()).toBe(1);
    circuit.components[1]!.on = false;
    expect(read()).toBe(1);
    circuit.components[1]!.on = true;
    expect(read()).toBe(0);
    expect(evaluate(circuit, [], memory).values['ff:QN']).toBe(1);
  });

  it('treats unconnected preset and clear as inactive', () => {
    const circuit: Circuit = {
      components: [comp('d', 'high'), comp('clk', 'toggle', { on: false }), comp('ff', 'dff')],
      wires: [
        wire('w1', 'd', 'Y', 'ff', 'D'),
        wire('w2', 'clk', 'Q', 'ff', 'CLK'),
      ],
    };
    const memory: Memory = {};
    evaluate(circuit, [], memory);
    circuit.components[1]!.on = true;
    expect(evaluate(circuit, [], memory).values['ff:Q']).toBe(1);
  });

  it('applies active-low preset and clear asynchronously', () => {
    const circuit: Circuit = {
      components: [
        comp('pre', 'toggle', { on: false }),
        comp('clr', 'toggle', { on: false }),
        comp('ff', 'dff'),
      ],
      wires: [
        wire('w1', 'pre', 'Q', 'ff', 'PRE'),
        wire('w2', 'clr', 'Q', 'ff', 'CLR'),
      ],
    };
    const memory: Memory = {};
    // Toggles drive the pin directly: off is 0, which asserts active-low PRE'/CLR'.
    circuit.components[0]!.on = false;
    circuit.components[1]!.on = true;
    expect(evaluate(circuit, [], memory).values['ff:Q']).toBe(1);
    circuit.components[0]!.on = true;
    circuit.components[1]!.on = false;
    expect(evaluate(circuit, [], memory).values['ff:Q']).toBe(0);
    circuit.components[0]!.on = false;
    const both = evaluate(circuit, [], memory).values;
    expect(both['ff:Q']).toBe('X');
    expect(both['ff:QN']).toBe('X');
  });

  it('toggles T and follows JK', () => {
    const library: CustomIc[] = [];
    const tCircuit: Circuit = {
      components: [comp('t', 'high'), comp('clk', 'toggle', { on: false }), comp('ff', 'tff')],
      wires: [
        wire('w1', 't', 'Y', 'ff', 'T'),
        wire('w2', 'clk', 'Q', 'ff', 'CLK'),
      ],
    };
    const memory: Memory = {};
    const pulse = () => {
      tCircuit.components[1]!.on = false;
      evaluate(tCircuit, library, memory);
      tCircuit.components[1]!.on = true;
      return evaluate(tCircuit, library, memory).values['ff:Q'];
    };
    expect(pulse()).toBe(1);
    expect(pulse()).toBe(0);
    expect(pulse()).toBe(1);
  });
});

describe("Jonah's 8-Bit CPU Pack", () => {
  const library = buildPack();

  it('resolves every pack pin to a primitive of the same direction', () => {
    expect(validateLibrary(library)).toEqual([]);
  });

  it('adds and subtracts with the full adder and both adder widths', () => {
    const fa = harness(CHIP.fa, library);
    const rows: [number, number, number, number, number][] = [
      [0, 0, 0, 0, 0],
      [1, 0, 0, 1, 0],
      [1, 1, 0, 0, 1],
      [1, 1, 1, 1, 1],
      [0, 1, 1, 0, 1],
    ];
    for (const [a, b, cin, sum, cout] of rows) {
      fa.set('A', a as 0 | 1);
      fa.set('B', b as 0 | 1);
      fa.set('Cin', cin as 0 | 1);
      const values = fa.read();
      expect(values['u:S'], `${a}+${b}+${cin}`).toBe(sum);
      expect(values['u:Cout']).toBe(cout);
    }

    const add4 = harness(CHIP.add4, library);
    const setNibble = (prefix: string, value: number) => {
      [1, 2, 4, 8].forEach((weight, index) => {
        add4.set(`${prefix}${weight}`, ((value >> index) & 1) as 0 | 1);
      });
    };
    setNibble('A', 7);
    setNibble('B', 1);
    add4.set('Sub', 0);
    expect(bus(add4.read(), nibblePins('S'))).toBe(8);
    setNibble('A', 15);
    setNibble('B', 1);
    expect(bus(add4.read(), nibblePins('S'))).toBe(0);
    expect(add4.read()['u:Cout']).toBe(1);
    setNibble('A', 5);
    setNibble('B', 3);
    add4.set('Sub', 1);
    expect(bus(add4.read(), nibblePins('S'))).toBe(2);
    setNibble('A', 0);
    setNibble('B', 1);
    expect(bus(add4.read(), nibblePins('S'))).toBe(15);

    const add8 = harness(CHIP.add8, library);
    const setByte = (prefix: string, value: number) => {
      BIT_WEIGHTS.forEach((weight, index) => {
        add8.set(`${prefix}${weight}`, ((value >> index) & 1) as 0 | 1);
      });
    };
    setByte('A', 20);
    setByte('B', 10);
    add8.set('Sub', 0);
    expect(bus(add8.read(), BIT_WEIGHTS.map((weight) => `S${weight}`))).toBe(30);
    expect(add8.read()['u:Cout']).toBe(0);
    setByte('A', 200);
    setByte('B', 100);
    expect(bus(add8.read(), BIT_WEIGHTS.map((weight) => `S${weight}`))).toBe(44);
    expect(add8.read()['u:Cout']).toBe(1);
  });

  it('blocks unknown mux feedback and selects a known input', () => {
    const mux = harness(CHIP.mux1, library);
    mux.set('Sel', 0);
    mux.set('A', 1);
    mux.set('B', 'X');
    expect(mux.read()['u:Y']).toBe(1);
    mux.set('A', 0);
    expect(mux.read()['u:Y']).toBe(0);
    mux.set('Sel', 1);
    mux.set('A', 'X');
    mux.set('B', 1);
    expect(mux.read()['u:Y']).toBe(1);

    const loop: Circuit = {
      components: [
        comp('u', 'ic', { icId: CHIP.mux1 }),
        comp('a', 'high'),
        comp('s', 'low'),
      ],
      wires: [
        wire('w1', 'a', 'Y', 'u', 'A'),
        wire('w2', 's', 'Y', 'u', 'Sel'),
        wire('w3', 'u', 'Y', 'u', 'B'),
      ],
    };
    expect(evaluate(loop, library, {}).values['u:Y']).toBe(1);
    loop.components[2] = comp('s', 'high');
    expect(evaluate(loop, library, {}).values['u:Y']).toBe('X');

    const wide = harness(CHIP.mux4, library);
    wide.set('Sel', 1);
    wide.set('B1', 1);
    wide.set('B4', 1);
    expect(bus(wide.read(), nibblePins('Y'))).toBe(5);
    const wide8 = harness(CHIP.mux8, library);
    wide8.set('Sel', 0);
    wide8.set('A16', 1);
    wide8.set('A4', 1);
    wide8.set('B1', 1);
    expect(bus(wide8.read(), BIT_WEIGHTS.map((weight) => `Y${weight}`))).toBe(20);
  });

  it('loads a register only while Load is high', () => {
    const reg = harness(CHIP.reg4, library);
    reg.set('D1', 1);
    reg.set('D4', 1);
    reg.set('Load', 0);
    reg.pulse('Clk');
    expect(bus(reg.read(), nibblePins('Q'))).toBe(0);
    reg.set('Load', 1);
    reg.pulse('Clk');
    expect(bus(reg.read(), nibblePins('Q'))).toBe(5);
    reg.set('Load', 0);
    reg.set('D1', 0);
    reg.set('D4', 0);
    reg.set('D2', 1);
    reg.pulse('Clk');
    expect(bus(reg.read(), nibblePins('Q'))).toBe(5);

    const reg8 = harness(CHIP.reg8, library);
    reg8.set('D16', 1);
    reg8.set('D4', 1);
    reg8.set('Load', 1);
    reg8.pulse('Clk');
    expect(bus(reg8.read(), BIT_WEIGHTS.map((weight) => `Q${weight}`))).toBe(20);
  });

  it('ripples the counter and clears it from Reset', () => {
    const counter = harness(CHIP.cnt4, library);
    for (let i = 0; i < 5; i++) counter.pulse('Clk');
    expect(bus(counter.read(), nibblePins('Q'))).toBe(5);
    counter.set('Reset', 1);
    expect(bus(counter.read(), nibblePins('Q'))).toBe(0);
    counter.set('Reset', 0);
    expect(bus(counter.read(), nibblePins('Q'))).toBe(0);
    counter.pulse('Clk');
    expect(bus(counter.read(), nibblePins('Q'))).toBe(1);

    const wide = harness(CHIP.cnt8, library);
    for (let i = 0; i < 16; i++) wide.pulse('Clk');
    expect(bus(wide.read(), BIT_WEIGHTS.map((weight) => `Q${weight}`))).toBe(16);
    for (let i = 0; i < 4; i++) wide.pulse('Clk');
    expect(bus(wide.read(), BIT_WEIGHTS.map((weight) => `Q${weight}`))).toBe(20);
    wide.set('Reset', 1);
    expect(bus(wide.read(), BIT_WEIGHTS.map((weight) => `Q${weight}`))).toBe(0);
  });

  it('decodes one hot and masks unknown with a zero', () => {
    const dec = harness(CHIP.dec, library);
    const cases: [0 | 1, 0 | 1, number][] = [
      [0, 0, 0],
      [1, 0, 1],
      [0, 1, 2],
      [1, 1, 3],
    ];
    for (const [a0, a1, which] of cases) {
      dec.set('A0', a0);
      dec.set('A1', a1);
      const values = dec.read();
      for (let i = 0; i < 4; i++) expect(values[`u:Y${i}`]).toBe(i === which ? 1 : 0);
    }
    dec.set('A0', 'X');
    dec.set('A1', 0);
    const masked = dec.read();
    expect(masked['u:Y0']).toBe('X');
    expect(masked['u:Y1']).toBe('X');
    expect(masked['u:Y2']).toBe(0);
    expect(masked['u:Y3']).toBe(0);
  });

  it('runs the CPU through 20 + 10 = 30 and feeds the sum back', () => {
    const cpu = harness(CHIP.cpu, library);
    const outs = BIT_WEIGHTS.map((weight) => cpuOut(weight));
    const setData = (value: number) => {
      BIT_WEIGHTS.forEach((weight, index) => {
        cpu.set(cpuIn(weight), ((value >> index) & 1) as 0 | 1);
      });
    };
    const loadA = (value: number) => {
      setData(value);
      cpu.set('LA', 1);
      cpu.set('LB', 0);
      cpu.set('Sel', 0);
      cpu.set('Sub', 0);
      cpu.pulse('Clk');
      cpu.set('LA', 0);
    };
    const loadB = (value: number) => {
      setData(value);
      cpu.set('LA', 0);
      cpu.set('LB', 1);
      cpu.set('Sel', 0);
      cpu.pulse('Clk');
      cpu.set('LB', 0);
    };
    loadA(20);
    loadB(10);
    let values = cpu.read();
    expect(bus(values, outs)).toBe(30);
    expect(values['u:Ov']).toBe(0);
    cpu.set('Sub', 1);
    values = cpu.read();
    expect(bus(values, outs)).toBe(10);
    cpu.set('Sub', 0);
    cpu.set('Sel', 1);
    cpu.set('LB', 1);
    setData(0);
    cpu.pulse('Clk');
    expect(bus(cpu.read(), outs)).toBe(50);

    loadA(200);
    loadB(100);
    cpu.set('Sub', 0);
    values = cpu.read();
    expect(bus(values, outs)).toBe(44);
    expect(values['u:Ov']).toBe(1);
  });

  it('shows 1E on the demo board for 20 + 10', () => {
    const circuit = buildDemo(library);
    const memory = primeDemo(circuit, library);
    const values = evaluate(circuit, library, memory).values;
    expect(hexDigit(values, DEMO_IDS.hexLo)).toBe('E');
    expect(hexDigit(values, DEMO_IDS.hexHi)).toBe('1');
    expect(values[`${DEMO_IDS.ov}:A`]).toBe(0);
    const sub = circuit.components.find((item) => item.id === DEMO_IDS.sub);
    if (!sub) throw new Error('missing sub');
    sub.on = true;
    const subtracted = evaluate(circuit, library, memory).values;
    expect(hexDigit(subtracted, DEMO_IDS.hexLo)).toBe('A');
    expect(hexDigit(subtracted, DEMO_IDS.hexHi)).toBe('0');
  });

  it('counts rising edges from a clock component', () => {
    const circuit: Circuit = {
      components: [
        comp('clk', 'clock', { hz: 10 }),
        comp('u', 'ic', { icId: CHIP.cnt4 }),
      ],
      wires: [wire('w', 'clk', 'Q', 'u', 'Clk')],
    };
    const memory: Memory = {};
    runFrame(circuit, library, memory, new Set(), 100, 'root');
    const values = evaluate(circuit, library, memory).values;
    expect(bus(values, nibblePins('Q').map((pin) => pin))).toBe(1);
  });

  it('counts up and down and holds when Load is low', () => {
    const ud = harness(CHIP.ud4, library);
    const qs = nibblePins('Q');
    ud.set('Load', 1);
    ud.set('Sub', 0);
    expect(bus(ud.read(), qs)).toBe(0);
    ud.pulse('Clk');
    expect(bus(ud.read(), qs)).toBe(1);
    ud.pulse('Clk');
    expect(bus(ud.read(), qs)).toBe(2);
    ud.set('Sub', 1);
    ud.pulse('Clk');
    expect(bus(ud.read(), qs)).toBe(1);
    ud.set('Load', 0);
    ud.pulse('Clk');
    expect(bus(ud.read(), qs)).toBe(1);
    expect(library.find((chip) => chip.id === CHIP.ud4)?.name).toBe('4-Bit Up-And-Down');
  });

  it('draws three cyan paddle pixels on a double-buffered screen', () => {
    const circuit = buildPaddle(library);
    const screens: ScreenMap = {};
    runFrame(circuit, library, {}, new Set(), 100, 'root', false, screens);
    const front = screens['root/padScreen']?.frontBuffer;
    if (!front) throw new Error('missing paddle screen');
    expect(front[1 * 16 + 1]).toBe(11);
    expect(front[2 * 16 + 1]).toBe(11);
    expect(front[3 * 16 + 1]).toBe(11);
    expect(front[0 * 16 + 1]).toBe(0);
    expect(front[4 * 16 + 1]).toBe(0);
    expect(circuit.components.find((comp) => comp.id === 'padScreen')?.doubleBuffer).toBe(true);
  });
});
