import type { Circuit, CustomIc } from '../types.ts';
import { CHIP } from './library.ts';

export const PADDLE_IDS = {
  up: 'padUp',
  down: 'padDown',
  or: 'padOr',
  move: 'padMove',
  pos: 'padPos',
  scan: 'padScan',
  cnt: 'padCnt',
  dec: 'padDec',
  nClk: 'padNClk',
  nY0: 'padNY0',
  wr: 'padWr',
  add: 'padAdd',
  lo: 'padLo',
  hi: 'padHi',
  screen: 'padScreen',
} as const;

/** Three-pixel paddle. ArrowUp / ArrowDown move it. The screen is double-buffered. */
export function buildPaddle(library: readonly CustomIc[]): Circuit {
  for (const id of [CHIP.ud4, CHIP.cnt4, CHIP.dec, CHIP.add4]) {
    if (!library.some((chip) => chip.id === id)) throw new Error(`${id} is missing from the library`);
  }
  const circuit: Circuit = { components: [], wires: [] };
  let wireNum = 0;
  const wire = (a: string, ap: string, b: string, bp: string) => {
    wireNum += 1;
    circuit.wires.push({
      id: `pw${wireNum}`,
      a: { compId: a, pinId: ap },
      b: { compId: b, pinId: bp },
    });
  };
  const id = PADDLE_IDS;
  circuit.components.push(
    { id: id.up, kind: 'key', x: 40, y: 40, keyCode: 'ArrowUp', label: 'Up' },
    { id: id.down, kind: 'key', x: 40, y: 180, keyCode: 'ArrowDown', label: 'Down' },
    { id: id.or, kind: 'or', x: 220, y: 80 },
    { id: id.move, kind: 'clock', x: 220, y: 280, hz: 6.5, label: 'Move' },
    { id: id.pos, kind: 'ic', icId: CHIP.ud4, x: 460, y: 40, label: 'Pos' },
    { id: id.scan, kind: 'clock', x: 460, y: 280, hz: 50, label: 'Scan' },
    { id: id.cnt, kind: 'ic', icId: CHIP.cnt4, x: 760, y: 40 },
    { id: id.dec, kind: 'ic', icId: CHIP.dec, x: 1040, y: 40 },
    { id: id.nClk, kind: 'not', x: 760, y: 280 },
    { id: id.nY0, kind: 'not', x: 1040, y: 280 },
    { id: id.wr, kind: 'and', x: 1040, y: 420 },
    { id: id.add, kind: 'ic', icId: CHIP.add4, x: 1360, y: 40 },
    { id: id.hi, kind: 'high', x: 1680, y: 40 },
    { id: id.lo, kind: 'low', x: 1360, y: 360 },
    { id: id.screen, kind: 'screen', x: 1860, y: 40, resolution: 16, doubleBuffer: true, label: 'Paddle' },
  );

  wire(id.up, 'Q', id.or, 'A');
  wire(id.down, 'Q', id.or, 'B');
  wire(id.or, 'Y', id.pos, 'Load');
  wire(id.up, 'Q', id.pos, 'Sub');
  wire(id.move, 'Q', id.pos, 'Clk');
  wire(id.scan, 'Q', id.cnt, 'Clk');
  wire(id.lo, 'Y', id.cnt, 'Reset');
  wire(id.cnt, 'Q1', id.dec, 'A0');
  wire(id.cnt, 'Q2', id.dec, 'A1');
  wire(id.cnt, 'Q1', id.add, 'B1');
  wire(id.cnt, 'Q2', id.add, 'B2');
  wire(id.pos, 'Q1', id.add, 'A1');
  wire(id.pos, 'Q2', id.add, 'A2');
  wire(id.pos, 'Q4', id.add, 'A4');
  wire(id.pos, 'Q8', id.add, 'A8');
  wire(id.lo, 'Y', id.add, 'B4');
  wire(id.lo, 'Y', id.add, 'B8');
  wire(id.lo, 'Y', id.add, 'Sub');
  wire(id.add, 'S1', id.screen, 'Y1');
  wire(id.add, 'S2', id.screen, 'Y2');
  wire(id.add, 'S4', id.screen, 'Y4');
  wire(id.add, 'S8', id.screen, 'Y8');
  wire(id.hi, 'Y', id.screen, 'X1');
  wire(id.hi, 'Y', id.screen, 'G');
  wire(id.hi, 'Y', id.screen, 'B');
  wire(id.hi, 'Y', id.screen, 'I');
  wire(id.lo, 'Y', id.screen, 'X2');
  wire(id.lo, 'Y', id.screen, 'X4');
  wire(id.lo, 'Y', id.screen, 'X8');
  wire(id.lo, 'Y', id.screen, 'R');
  wire(id.dec, 'Y0', id.screen, 'Clr');
  wire(id.scan, 'Q', id.nClk, 'A');
  wire(id.dec, 'Y0', id.nY0, 'A');
  wire(id.nClk, 'Y', id.wr, 'A');
  wire(id.nY0, 'Y', id.wr, 'B');
  wire(id.wr, 'Y', id.screen, 'Wr');
  return circuit;
}
