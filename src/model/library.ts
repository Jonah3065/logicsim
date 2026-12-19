import type { Circuit, Comp, CustomIc, IcPin, Kind } from '../types.ts';
import { PACK_NAME } from '../types.ts';

export const CHIP = {
  fa: 'ic-full-adder',
  add4: 'ic-addsub4',
  reg4: 'ic-reg4',
  mux1: 'ic-mux1',
  mux4: 'ic-mux4',
  cnt4: 'ic-count4',
  ud4: 'ic-updown4',
  dec: 'ic-decode24',
  reg8: 'ic-reg8',
  mux8: 'ic-mux8',
  add8: 'ic-addsub8',
  cnt8: 'ic-count8',
  cpu: 'ic-cpu8',
} as const;

export const BIT_WEIGHTS = [1, 2, 4, 8, 16, 32, 64, 128] as const;
export const NIBBLE = [1, 2, 4, 8] as const;

export function cpuIn(weight: number): string {
  return `I${weight}`;
}

export function cpuOut(weight: number): string {
  return `O${weight}`;
}

interface Point {
  id: string;
  pin: string;
}

interface Builder {
  circuit: Circuit;
  pins: IcPin[];
  place: (id: string, kind: Kind, x: number, y: number, extra?: Partial<Comp>) => void;
  wire: (a: string, ap: string, b: string, bp: string) => void;
  tie: (points: Point[]) => void;
  pin: (
    id: string,
    name: string,
    dir: 'in' | 'out',
    side: 'left' | 'right',
    compId: string,
    pinId: string,
  ) => void;
}

function builder(): Builder {
  const circuit: Circuit = { components: [], wires: [] };
  const pins: IcPin[] = [];
  let wireNum = 0;
  const wire = (a: string, ap: string, b: string, bp: string) => {
    wireNum += 1;
    circuit.wires.push({
      id: `w${wireNum}`,
      a: { compId: a, pinId: ap },
      b: { compId: b, pinId: bp },
    });
  };
  return {
    circuit,
    pins,
    place(id, kind, x, y, extra = {}) {
      circuit.components.push({ id, kind, x, y, ...extra });
    },
    wire,
    tie(points) {
      for (let i = 1; i < points.length; i++) {
        const prev = points[i - 1];
        const next = points[i];
        if (!prev || !next) continue;
        wire(prev.id, prev.pin, next.id, next.pin);
      }
    },
    pin(id, name, dir, side, compId, pinId) {
      const order = pins.filter((p) => p.side === side).length;
      pins.push({ id, name, dir, side, order, binding: { compId, pinId } });
    },
  };
}

function finish(id: string, name: string, board: Builder): CustomIc {
  return { id, name, pins: board.pins, circuit: board.circuit, pack: PACK_NAME };
}

function fullAdder(): CustomIc {
  const b = builder();
  b.place('xor1', 'xor', 40, 40);
  b.place('and1', 'and', 40, 200);
  b.place('xor2', 'xor', 300, 40);
  b.place('and2', 'and', 300, 200);
  b.place('or1', 'or', 560, 160);
  b.wire('xor1', 'A', 'and1', 'A');
  b.wire('xor1', 'B', 'and1', 'B');
  b.wire('xor1', 'Y', 'xor2', 'A');
  b.wire('xor1', 'Y', 'and2', 'A');
  b.wire('xor2', 'B', 'and2', 'B');
  b.wire('and1', 'Y', 'or1', 'A');
  b.wire('and2', 'Y', 'or1', 'B');
  b.pin('A', 'A', 'in', 'left', 'xor1', 'A');
  b.pin('B', 'B', 'in', 'left', 'xor1', 'B');
  b.pin('Cin', 'Cin', 'in', 'left', 'xor2', 'B');
  b.pin('S', 'S', 'out', 'right', 'xor2', 'Y');
  b.pin('Cout', 'Cout', 'out', 'right', 'or1', 'Y');
  return finish(CHIP.fa, 'Full Adder', b);
}

function addSub4(): CustomIc {
  const b = builder();
  NIBBLE.forEach((weight, index) => {
    const y = 20 + index * 160;
    b.place(`xor${weight}`, 'xor', 40, y + 20);
    b.place(`fa${weight}`, 'ic', 300, y, { icId: CHIP.fa });
  });
  b.tie([
    ...NIBBLE.map((weight) => ({ id: `xor${weight}`, pin: 'B' })),
    { id: 'fa1', pin: 'Cin' },
  ]);
  NIBBLE.forEach((weight, index) => {
    b.wire(`xor${weight}`, 'Y', `fa${weight}`, 'B');
    if (index === 0) return;
    const prev = NIBBLE[index - 1];
    if (prev) b.wire(`fa${prev}`, 'Cout', `fa${weight}`, 'Cin');
  });
  for (const weight of NIBBLE) b.pin(`A${weight}`, `A${weight}`, 'in', 'left', `fa${weight}`, 'A');
  for (const weight of NIBBLE) b.pin(`B${weight}`, `B${weight}`, 'in', 'left', `xor${weight}`, 'A');
  b.pin('Sub', 'Sub', 'in', 'left', 'xor1', 'B');
  for (const weight of NIBBLE) b.pin(`S${weight}`, `S${weight}`, 'out', 'right', `fa${weight}`, 'S');
  b.pin('Cout', 'Cout', 'out', 'right', 'fa8', 'Cout');
  return finish(CHIP.add4, '4-Bit Adder/Subtracter', b);
}

function reg4(): CustomIc {
  const b = builder();
  b.place('vcc', 'high', 40, 40);
  b.place('en', 'and', 40, 180);
  NIBBLE.forEach((weight, index) => {
    b.place(`ff${weight}`, 'dff', 300, 20 + index * 180);
  });
  b.tie([
    { id: 'vcc', pin: 'Y' },
    ...NIBBLE.flatMap((weight) => [
      { id: `ff${weight}`, pin: 'PRE' },
      { id: `ff${weight}`, pin: 'CLR' },
    ]),
  ]);
  b.tie([{ id: 'en', pin: 'Y' }, ...NIBBLE.map((weight) => ({ id: `ff${weight}`, pin: 'CLK' }))]);
  for (const weight of NIBBLE) b.pin(`D${weight}`, `D${weight}`, 'in', 'left', `ff${weight}`, 'D');
  b.pin('Load', 'Load', 'in', 'left', 'en', 'A');
  b.pin('Clk', 'Clk', 'in', 'left', 'en', 'B');
  for (const weight of NIBBLE) b.pin(`Q${weight}`, `Q${weight}`, 'out', 'right', `ff${weight}`, 'Q');
  return finish(CHIP.reg4, '4-Bit Register', b);
}

/** Adds or subtracts 1 on each clock while Load is high. Sub selects the direction. */
function upDown4(): CustomIc {
  const b = builder();
  b.place('reg', 'ic', 40, 40, { icId: CHIP.reg4 });
  b.place('alu', 'ic', 380, 20, { icId: CHIP.add4 });
  b.place('one', 'high', 760, 40);
  b.place('zero', 'low', 760, 140);
  b.pin('Load', 'Load', 'in', 'left', 'reg', 'Load');
  b.pin('Clk', 'Clk', 'in', 'left', 'reg', 'Clk');
  b.pin('Sub', 'Sub', 'in', 'left', 'alu', 'Sub');
  for (const weight of NIBBLE) {
    b.wire('reg', `Q${weight}`, 'alu', `A${weight}`);
    b.wire('alu', `S${weight}`, 'reg', `D${weight}`);
    b.pin(`Q${weight}`, `Q${weight}`, 'out', 'right', 'reg', `Q${weight}`);
  }
  b.wire('one', 'Y', 'alu', 'B1');
  b.tie([
    { id: 'zero', pin: 'Y' },
    { id: 'alu', pin: 'B2' },
    { id: 'alu', pin: 'B4' },
    { id: 'alu', pin: 'B8' },
  ]);
  return finish(CHIP.ud4, '4-Bit Up-And-Down', b);
}

function mux1(): CustomIc {
  const b = builder();
  b.place('inv', 'not', 40, 180);
  b.place('andA', 'and', 260, 40);
  b.place('andB', 'and', 260, 220);
  b.place('orY', 'or', 500, 120);
  b.wire('inv', 'A', 'andB', 'B');
  b.wire('inv', 'Y', 'andA', 'B');
  b.wire('andA', 'Y', 'orY', 'A');
  b.wire('andB', 'Y', 'orY', 'B');
  b.pin('A', 'A', 'in', 'left', 'andA', 'A');
  b.pin('B', 'B', 'in', 'left', 'andB', 'A');
  b.pin('Sel', 'Sel', 'in', 'left', 'inv', 'A');
  b.pin('Y', 'Y', 'out', 'right', 'orY', 'Y');
  return finish(CHIP.mux1, '1-Bit Mux', b);
}

function mux4(): CustomIc {
  const b = builder();
  NIBBLE.forEach((weight, index) => {
    b.place(`m${weight}`, 'ic', 40, 20 + index * 150, { icId: CHIP.mux1 });
  });
  b.tie(NIBBLE.map((weight) => ({ id: `m${weight}`, pin: 'Sel' })));
  for (const weight of NIBBLE) b.pin(`A${weight}`, `A${weight}`, 'in', 'left', `m${weight}`, 'A');
  for (const weight of NIBBLE) b.pin(`B${weight}`, `B${weight}`, 'in', 'left', `m${weight}`, 'B');
  b.pin('Sel', 'Sel', 'in', 'left', 'm1', 'Sel');
  for (const weight of NIBBLE) b.pin(`Y${weight}`, `Y${weight}`, 'out', 'right', `m${weight}`, 'Y');
  return finish(CHIP.mux4, '4-Bit Mux', b);
}

function count4(): CustomIc {
  const b = builder();
  b.place('vcc', 'high', 40, 40);
  b.place('nreset', 'not', 40, 200);
  NIBBLE.forEach((weight, index) => {
    b.place(`ff${weight}`, 'tff', 320, 20 + index * 180);
  });
  b.tie([
    { id: 'vcc', pin: 'Y' },
    ...NIBBLE.flatMap((weight) => [
      { id: `ff${weight}`, pin: 'T' },
      { id: `ff${weight}`, pin: 'PRE' },
    ]),
  ]);
  b.tie([{ id: 'nreset', pin: 'Y' }, ...NIBBLE.map((weight) => ({ id: `ff${weight}`, pin: 'CLR' }))]);
  for (let index = 0; index < NIBBLE.length - 1; index++) {
    const current = NIBBLE[index];
    const next = NIBBLE[index + 1];
    if (current && next) b.wire(`ff${current}`, 'QN', `ff${next}`, 'CLK');
  }
  b.pin('Clk', 'Clk', 'in', 'left', 'ff1', 'CLK');
  b.pin('Reset', 'Reset', 'in', 'left', 'nreset', 'A');
  for (const weight of NIBBLE) b.pin(`Q${weight}`, `Q${weight}`, 'out', 'right', `ff${weight}`, 'Q');
  return finish(CHIP.cnt4, '4-Bit Counter', b);
}

function decode24(): CustomIc {
  const b = builder();
  b.place('n0', 'not', 40, 40);
  b.place('n1', 'not', 40, 180);
  b.place('y0', 'and', 280, 20);
  b.place('y1', 'and', 280, 160);
  b.place('y2', 'and', 280, 300);
  b.place('y3', 'and', 280, 440);
  b.tie([
    { id: 'n1', pin: 'Y' },
    { id: 'y0', pin: 'A' },
    { id: 'y1', pin: 'A' },
  ]);
  b.tie([
    { id: 'n0', pin: 'Y' },
    { id: 'y0', pin: 'B' },
    { id: 'y2', pin: 'B' },
  ]);
  b.tie([
    { id: 'n0', pin: 'A' },
    { id: 'y1', pin: 'B' },
    { id: 'y3', pin: 'B' },
  ]);
  b.tie([
    { id: 'n1', pin: 'A' },
    { id: 'y2', pin: 'A' },
    { id: 'y3', pin: 'A' },
  ]);
  b.pin('A0', 'A0', 'in', 'left', 'n0', 'A');
  b.pin('A1', 'A1', 'in', 'left', 'n1', 'A');
  b.pin('Y0', 'Y0', 'out', 'right', 'y0', 'Y');
  b.pin('Y1', 'Y1', 'out', 'right', 'y1', 'Y');
  b.pin('Y2', 'Y2', 'out', 'right', 'y2', 'Y');
  b.pin('Y3', 'Y3', 'out', 'right', 'y3', 'Y');
  return finish(CHIP.dec, '2-to-4 Decoder', b);
}

function reg8(): CustomIc {
  const b = builder();
  b.place('lo', 'ic', 60, 40, { icId: CHIP.reg4 });
  b.place('hi', 'ic', 60, 320, { icId: CHIP.reg4 });
  b.wire('lo', 'Load', 'hi', 'Load');
  b.wire('lo', 'Clk', 'hi', 'Clk');
  const high = [16, 32, 64, 128];
  for (const weight of NIBBLE) b.pin(`D${weight}`, `D${weight}`, 'in', 'left', 'lo', `D${weight}`);
  high.forEach((weight, index) => {
    const low = NIBBLE[index];
    if (low) b.pin(`D${weight}`, `D${weight}`, 'in', 'left', 'hi', `D${low}`);
  });
  b.pin('Load', 'Load', 'in', 'left', 'lo', 'Load');
  b.pin('Clk', 'Clk', 'in', 'left', 'lo', 'Clk');
  for (const weight of NIBBLE) b.pin(`Q${weight}`, `Q${weight}`, 'out', 'right', 'lo', `Q${weight}`);
  high.forEach((weight, index) => {
    const low = NIBBLE[index];
    if (low) b.pin(`Q${weight}`, `Q${weight}`, 'out', 'right', 'hi', `Q${low}`);
  });
  return finish(CHIP.reg8, '8-Bit Register', b);
}

function mux8(): CustomIc {
  const b = builder();
  b.place('lo', 'ic', 60, 40, { icId: CHIP.mux4 });
  b.place('hi', 'ic', 60, 380, { icId: CHIP.mux4 });
  b.wire('lo', 'Sel', 'hi', 'Sel');
  const high = [16, 32, 64, 128];
  for (const weight of NIBBLE) b.pin(`A${weight}`, `A${weight}`, 'in', 'left', 'lo', `A${weight}`);
  high.forEach((weight, index) => {
    const low = NIBBLE[index];
    if (low) b.pin(`A${weight}`, `A${weight}`, 'in', 'left', 'hi', `A${low}`);
  });
  for (const weight of NIBBLE) b.pin(`B${weight}`, `B${weight}`, 'in', 'left', 'lo', `B${weight}`);
  high.forEach((weight, index) => {
    const low = NIBBLE[index];
    if (low) b.pin(`B${weight}`, `B${weight}`, 'in', 'left', 'hi', `B${low}`);
  });
  b.pin('Sel', 'Sel', 'in', 'left', 'lo', 'Sel');
  for (const weight of NIBBLE) b.pin(`Y${weight}`, `Y${weight}`, 'out', 'right', 'lo', `Y${weight}`);
  high.forEach((weight, index) => {
    const low = NIBBLE[index];
    if (low) b.pin(`Y${weight}`, `Y${weight}`, 'out', 'right', 'hi', `Y${low}`);
  });
  return finish(CHIP.mux8, '8-Bit Mux', b);
}

function addSub8(): CustomIc {
  const b = builder();
  BIT_WEIGHTS.forEach((weight, index) => {
    const y = 20 + index * 150;
    b.place(`xor${weight}`, 'xor', 40, y + 12);
    b.place(`fa${weight}`, 'ic', 320, y, { icId: CHIP.fa });
  });
  b.tie([
    ...BIT_WEIGHTS.map((weight) => ({ id: `xor${weight}`, pin: 'B' })),
    { id: 'fa1', pin: 'Cin' },
  ]);
  BIT_WEIGHTS.forEach((weight, index) => {
    b.wire(`xor${weight}`, 'Y', `fa${weight}`, 'B');
    if (index === 0) return;
    const prev = BIT_WEIGHTS[index - 1];
    if (prev) b.wire(`fa${prev}`, 'Cout', `fa${weight}`, 'Cin');
  });
  for (const weight of BIT_WEIGHTS) b.pin(`A${weight}`, `A${weight}`, 'in', 'left', `fa${weight}`, 'A');
  for (const weight of BIT_WEIGHTS) b.pin(`B${weight}`, `B${weight}`, 'in', 'left', `xor${weight}`, 'A');
  b.pin('Sub', 'Sub', 'in', 'left', 'xor1', 'B');
  for (const weight of BIT_WEIGHTS) b.pin(`S${weight}`, `S${weight}`, 'out', 'right', `fa${weight}`, 'S');
  b.pin('Cout', 'Cout', 'out', 'right', 'fa128', 'Cout');
  return finish(CHIP.add8, '8-Bit Adder/Subtracter', b);
}

function count8(): CustomIc {
  const b = builder();
  b.place('lo', 'ic', 60, 80, { icId: CHIP.cnt4 });
  b.place('inv', 'not', 320, 140);
  b.place('hi', 'ic', 520, 80, { icId: CHIP.cnt4 });
  b.wire('lo', 'Reset', 'hi', 'Reset');
  b.wire('lo', 'Q8', 'inv', 'A');
  b.wire('inv', 'Y', 'hi', 'Clk');
  b.pin('Clk', 'Clk', 'in', 'left', 'lo', 'Clk');
  b.pin('Reset', 'Reset', 'in', 'left', 'lo', 'Reset');
  for (const weight of NIBBLE) b.pin(`Q${weight}`, `Q${weight}`, 'out', 'right', 'lo', `Q${weight}`);
  [16, 32, 64, 128].forEach((weight, index) => {
    const low = NIBBLE[index];
    if (low) b.pin(`Q${weight}`, `Q${weight}`, 'out', 'right', 'hi', `Q${low}`);
  });
  return finish(CHIP.cnt8, '8-Bit Counter', b);
}

function cpuCore(): CustomIc {
  const b = builder();
  b.place('regA', 'ic', 40, 40, { icId: CHIP.reg8 });
  b.place('mux', 'ic', 40, 440, { icId: CHIP.mux8 });
  b.place('regB', 'ic', 420, 440, { icId: CHIP.reg8 });
  b.place('alu', 'ic', 820, 60, { icId: CHIP.add8 });
  b.wire('regA', 'Clk', 'regB', 'Clk');
  for (const weight of BIT_WEIGHTS) {
    b.wire('regA', `Q${weight}`, 'alu', `A${weight}`);
    b.wire('regB', `Q${weight}`, 'alu', `B${weight}`);
    b.wire('mux', `Y${weight}`, 'regB', `D${weight}`);
    b.wire('regA', `D${weight}`, 'mux', `A${weight}`);
    b.wire('alu', `S${weight}`, 'mux', `B${weight}`);
  }
  b.pin('Sub', 'Sub', 'in', 'left', 'alu', 'Sub');
  b.pin('LA', 'LA', 'in', 'left', 'regA', 'Load');
  b.pin('LB', 'LB', 'in', 'left', 'regB', 'Load');
  b.pin('Sel', 'Sel', 'in', 'left', 'mux', 'Sel');
  b.pin('Clk', 'Clk', 'in', 'left', 'regA', 'Clk');
  for (const weight of BIT_WEIGHTS) {
    b.pin(cpuIn(weight), String(weight), 'in', 'left', 'regA', `D${weight}`);
  }
  for (const weight of BIT_WEIGHTS) {
    b.pin(cpuOut(weight), String(weight), 'out', 'right', 'alu', `S${weight}`);
  }
  b.pin('Ov', 'Ov', 'out', 'right', 'alu', 'Cout');
  return finish(CHIP.cpu, '8-Bit CPU Core', b);
}

/** Built-in chips, in palette order. */
export function buildPack(): CustomIc[] {
  return [
    fullAdder(),
    addSub4(),
    reg4(),
    mux1(),
    mux4(),
    count4(),
    upDown4(),
    decode24(),
    reg8(),
    mux8(),
    addSub8(),
    count8(),
    cpuCore(),
  ];
}

export function mergePack(library: readonly CustomIc[]): CustomIc[] {
  const have = new Set(library.map((chip) => chip.id));
  return [...library, ...buildPack().filter((chip) => !have.has(chip.id))];
}

export function resetPack(library: readonly CustomIc[]): CustomIc[] {
  const fresh = buildPack();
  const ids = new Set(fresh.map((chip) => chip.id));
  return [...library.filter((chip) => !ids.has(chip.id)), ...fresh];
}
