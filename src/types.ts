export type Bit = 0 | 1 | 'X';

export type Kind =
  | 'toggle'
  | 'button'
  | 'clock'
  | 'high'
  | 'low'
  | 'bulb'
  | 'hex'
  | 'not'
  | 'and'
  | 'or'
  | 'xor'
  | 'nand'
  | 'nor'
  | 'xnor'
  | 'dff'
  | 'tff'
  | 'jkff'
  | 'key'
  | 'screen'
  | 'sound'
  | 'note'
  | 'ic';

export const KINDS: readonly Kind[] = [
  'toggle',
  'button',
  'clock',
  'high',
  'low',
  'bulb',
  'hex',
  'not',
  'and',
  'or',
  'xor',
  'nand',
  'nor',
  'xnor',
  'dff',
  'tff',
  'jkff',
  'key',
  'screen',
  'sound',
  'note',
  'ic',
];

export type SoundMode = 'synth' | 'chiptune' | 'dac';

export interface PinRef {
  compId: string;
  pinId: string;
}

export interface Wire {
  id: string;
  a: PinRef;
  b: PinRef;
  /** Shared by every strand of one ribbon cable. Omitted on a normal wire. */
  bundle?: string;
}

export interface Comp {
  id: string;
  kind: Kind;
  x: number;
  y: number;
  inputCount?: number;
  hz?: number;
  on?: boolean;
  icId?: string;
  label?: string;
  /** KeyboardEvent.code for a Keyboard Key. Defaults to Space. */
  keyCode?: string;
  /** Pixel width and height of a Color Pixel Screen. Defaults to 16. */
  resolution?: number;
  /**
   * Color Pixel Screen only. When true, Wr draws into a hidden back buffer and a
   * rising Clr copies that frame onto the canvas. False or omitted means off.
   */
  doubleBuffer?: boolean;
  /** Sound chip only. Missing means Simple Synth. */
  soundMode?: SoundMode;
  /** Note only. Width and height of the frame. */
  w?: number;
  h?: number;
  /** Note only. Short text under the title. */
  description?: string;
  /** Note only. One of the palette ids. Missing means amber. */
  color?: string;
}

export interface Circuit {
  components: Comp[];
  wires: Wire[];
}

export interface IcPin {
  id: string;
  name: string;
  dir: 'in' | 'out';
  side: 'left' | 'right';
  order: number;
  binding: PinRef;
}

export interface CustomIc {
  id: string;
  name: string;
  pins: IcPin[];
  circuit: Circuit;
  /** Set on chips that ship with Jonah's 8-Bit CPU Pack. */
  pack?: string;
}

export interface MemEntry {
  q: Bit;
  /** Last observed clock level. Null until the first settle arms it. */
  prevClk: 0 | 1 | null;
  phase: 0 | 1;
  acc: number;
}

export type Memory = Record<string, MemEntry>;

export type ViewFrame = { kind: 'board' } | { kind: 'chip'; icId: string };

export interface Doc {
  library: CustomIc[];
  circuit: Circuit;
  view: ViewFrame[];
}

export interface PinSpec {
  id: string;
  name: string;
  dir: 'in' | 'out';
  side: 'left' | 'right';
}

export const GRID = 20;
export const PACK_NAME = "Jonah's 8-Bit CPU Pack";
/** Same key across app updates. New fields are filled in on load; the key is not renamed. */
export const STORAGE_KEY = 'logicsim.workspace.v1';

let seq = 1;

export function uid(prefix = 'id'): string {
  seq += 1;
  return `${prefix}${seq.toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

export function snap(n: number, grid = GRID): number {
  return Math.round(n / GRID) * grid;
}

export function isGate(kind: Kind): boolean {
  return (
    kind === 'not' ||
    kind === 'and' ||
    kind === 'or' ||
    kind === 'xor' ||
    kind === 'nand' ||
    kind === 'nor' ||
    kind === 'xnor'
  );
}

export function isFlipFlop(kind: Kind): boolean {
  return kind === 'dff' || kind === 'tff' || kind === 'jkff';
}

export function isSource(kind: Kind): boolean {
  return kind === 'toggle' || kind === 'button' || kind === 'clock' || kind === 'key' || kind === 'high' || kind === 'low';
}

export function gateInputCount(comp: Comp): number {
  if (comp.kind === 'not') return 1;
  const n = comp.inputCount ?? 2;
  return Math.min(8, Math.max(2, Math.round(n)));
}
