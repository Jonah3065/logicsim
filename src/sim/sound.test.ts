import { describe, expect, it } from 'vitest';
import { setSoundMode } from '../state/doc.ts';
import type { Bit, Circuit } from '../types.ts';
import { evaluate, runFrame } from './engine.ts';
import { icContainsSound } from '../model/geom.ts';
import { blankSound, noteHz, sampleSound, soundPinSpecs } from './sound.ts';

describe('sound chip', () => {
  it('lists the pins for each mode', () => {
    expect(soundPinSpecs('synth').map((pin) => pin.id)).toEqual(['En', 'P1', 'P2', 'P4', 'P8', 'W1', 'W2']);
    expect(soundPinSpecs('chiptune').map((pin) => pin.id)).toEqual([
      'En', 'P1', 'P2', 'P4', 'P8', 'W1', 'W2', 'V1', 'V2', 'Ch1', 'Ch2', 'Wr',
    ]);
    expect(soundPinSpecs('dac').map((pin) => pin.id)).toEqual(['Wr', 'D1', 'D2', 'D4', 'D8', 'D16', 'D32', 'D64', 'D128']);
    expect(noteHz(0)).toBeCloseTo(261.63);
    expect(noteHz(12)).toBeCloseTo(523.26);
  });

  it('drops only the pins the new mode does not have', () => {
    const circuit: Circuit = {
      components: [
        { id: 's', kind: 'sound', x: 0, y: 0, soundMode: 'synth' },
        { id: 'a', kind: 'high', x: 0, y: 0 },
        { id: 'b', kind: 'high', x: 20, y: 0 },
      ],
      wires: [
        { id: 'keep', a: { compId: 'a', pinId: 'Y' }, b: { compId: 's', pinId: 'En' } },
        { id: 'wave', a: { compId: 'b', pinId: 'Y' }, b: { compId: 's', pinId: 'W1' } },
        { id: 'other', a: { compId: 'a', pinId: 'Y' }, b: { compId: 'b', pinId: 'Y' } },
      ],
    };
    const chiptune = setSoundMode(circuit, 's', 'chiptune');
    expect(chiptune.components.find((comp) => comp.id === 's')?.soundMode).toBe('chiptune');
    expect(chiptune.wires.map((wire) => wire.id)).toEqual(['keep', 'wave', 'other']);
    expect(chiptune.components[1]).toBe(circuit.components[1]);
    const dac = setSoundMode(circuit, 's', 'dac');
    expect(dac.wires.map((wire) => wire.id)).toEqual(['other']);
    expect(dac.components.find((comp) => comp.id === 'a')).toBe(circuit.components[1]);
    expect(setSoundMode(dac, 's', 'dac')).toBe(dac);
  });

  it('stays quiet on unknown and latches chiptune or a DAC byte on a rising Wr', () => {
    const quiet = sampleSound({ path: 'root/s', soundMode: 'synth' }, blankSound(), () => 'X');
    expect(quiet.voices).toEqual([]);

    const mem = blankSound();
    const pins: Record<string, Bit> = {
      En: 1, P1: 1, P2: 0, P4: 0, P8: 0, W1: 0, W2: 0, V1: 1, V2: 0, Ch1: 1, Ch2: 0, Wr: 0,
    };
    const level = (name: string): Bit => pins[name] ?? 'X';
    expect(sampleSound({ path: 'root/s', soundMode: 'chiptune' }, mem, level).voices).toEqual([]);
    pins.Wr = 1;
    const latched = sampleSound({ path: 'root/s', soundMode: 'chiptune' }, mem, level);
    expect(latched.voices).toEqual([
      { path: 'root/s', channel: 1, en: true, hz: noteHz(1), wave: 0, volume: 1 },
    ]);
    pins.En = 0;
    pins.P1 = 0;
    const held = sampleSound({ path: 'root/s', soundMode: 'chiptune' }, mem, level);
    expect(held.voices[0]?.hz).toBe(noteHz(1));

    const dacMem = blankSound();
    const data: Record<string, Bit> = { Wr: 0, D1: 1, D4: 1 };
    const dacLevel = (name: string): Bit => data[name] ?? 0;
    expect(sampleSound({ path: 'root/dac', soundMode: 'dac' }, dacMem, dacLevel).sample).toBeNull();
    data.Wr = 1;
    expect(sampleSound({ path: 'root/dac', soundMode: 'dac' }, dacMem, dacLevel).sample).toEqual({ path: 'root/dac', value: 5 });
    expect(sampleSound({ path: 'root/dac', soundMode: 'dac' }, dacMem, dacLevel).sample).toBeNull();
  });

  it('plays a live synth voice and clocks DAC bytes from the net', () => {
    const synth: Circuit = {
      components: [
        { id: 'h', kind: 'high', x: 0, y: 0 },
        { id: 's', kind: 'sound', x: 40, y: 0, soundMode: 'synth' },
      ],
      wires: [{ id: 'w', a: { compId: 'h', pinId: 'Y' }, b: { compId: 's', pinId: 'En' } }],
    };
    const heard = evaluate(synth, [], {});
    expect(heard.voices).toEqual([
      { path: 'root/s', channel: 0, en: true, hz: noteHz(0), wave: 0, volume: 3 },
    ]);
    const bare: Circuit = { components: [{ id: 's', kind: 'sound', x: 0, y: 0 }], wires: [] };
    expect(evaluate(bare, [], {}).voices).toEqual([]);

    const dac: Circuit = {
      components: [
        { id: 'h', kind: 'high', x: 0, y: 0 },
        { id: 's', kind: 'sound', x: 40, y: 0, soundMode: 'dac' },
      ],
      wires: [
        { id: 'wr', a: { compId: 'h', pinId: 'Y' }, b: { compId: 's', pinId: 'Wr' } },
        { id: 'd1', a: { compId: 'h', pinId: 'Y' }, b: { compId: 's', pinId: 'D1' } },
        { id: 'd4', a: { compId: 'h', pinId: 'Y' }, b: { compId: 's', pinId: 'D4' } },
      ],
    };
    const sounds = new Map();
    const first = runFrame(dac, [], {}, new Set(), 0, 'root', true, {}, sounds);
    const second = runFrame(dac, [], {}, new Set(), 0, 'root', true, {}, sounds);
    expect(first.samples).toEqual([{ path: 'root/s', value: 5 }]);
    expect(second.samples).toEqual([]);
  });

  it('plays a sound chip nested inside a custom IC', () => {
    const library = [
      {
        id: 'cart',
        name: 'Cart',
        pins: [],
        circuit: {
          components: [
            { id: 'h', kind: 'high' as const, x: 0, y: 0 },
            { id: 's', kind: 'sound' as const, x: 40, y: 0, soundMode: 'synth' as const },
            { id: 'inner', kind: 'ic' as const, icId: 'silent', x: 80, y: 0 },
          ],
          wires: [{ id: 'w', a: { compId: 'h', pinId: 'Y' }, b: { compId: 's', pinId: 'En' } }],
        },
      },
      {
        id: 'silent',
        name: 'Silent',
        pins: [],
        circuit: { components: [{ id: 'n', kind: 'not' as const, x: 0, y: 0 }], wires: [] },
      },
      {
        id: 'wrap',
        name: 'Wrap',
        pins: [],
        circuit: {
          components: [{ id: 'box', kind: 'ic' as const, icId: 'cart', x: 0, y: 0 }],
          wires: [],
        },
      },
    ];
    const board: Circuit = {
      components: [{ id: 'u', kind: 'ic', icId: 'cart', x: 0, y: 0 }],
      wires: [],
    };
    expect(evaluate(board, library, {}).voices).toEqual([
      { path: 'root/u/s', channel: 0, en: true, hz: noteHz(0), wave: 0, volume: 3 },
    ]);
    expect(icContainsSound('cart', library)).toBe(true);
    expect(icContainsSound('wrap', library)).toBe(true);
    expect(icContainsSound('silent', library)).toBe(false);
    expect(icContainsSound('cart', library, ['cart'])).toBe(false);
  });
});
