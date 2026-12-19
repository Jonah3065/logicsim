import { describe, expect, it } from 'vitest';
import exampleCartridge from '../../examples/pong-cartridge.json' with { type: 'json' };
import publicCartridge from '../../public/pong-cartridge.json' with { type: 'json' };
import { runFrame } from '../sim/engine.ts';
import type { ScreenMap } from '../sim/screen.ts';
import type { SoundMap } from '../sim/sound.ts';
import { parseWorkspace } from '../state/persist.ts';
import type { CustomIc, Memory } from '../types.ts';

function nibble(memory: Memory, prefix: string): number {
  return [1, 2, 4, 8].reduce((sum, weight) => sum + (memory[`${prefix}/ff${weight}`]?.q === 1 ? weight : 0), 0);
}

function chip(library: readonly CustomIc[], id: string): CustomIc {
  const found = library.find((item) => item.id === id);
  if (!found) throw new Error(`missing ${id}`);
  return found;
}

describe('packaged Pong', () => {
  it('ships the same cartridge the site can download', () => {
    expect(exampleCartridge).toEqual(publicCartridge);
  });

  it('keeps the saved wires and adds notes around each section', () => {
    const parsed = parseWorkspace(exampleCartridge);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    const { doc } = parsed;
    expect(doc.circuit.wires).toHaveLength(25);
    expect(doc.circuit.wires.some((wire) => wire.a.compId === 'u481a68' && wire.a.pinId === 'Q' && wire.b.compId === 'u1j2rzye')).toBe(true);
    expect(chip(doc.library, 'ic83bbh7d').circuit.wires).toHaveLength(141);
    expect(chip(doc.library, 'ic-updown4').circuit.components.some((comp) => comp.id === 'u3jqll9' && comp.kind === 'ic')).toBe(true);

    const titles = doc.library
      .flatMap((item) => item.circuit.components)
      .concat(doc.circuit.components)
      .filter((comp) => comp.kind === 'note')
      .map((comp) => comp.label);
    for (const title of [
      'GPU: Screen Drawing Counter',
      'Player Paddle',
      'AI Paddle',
      'Ball X (Paddle Bounce)',
      'Ball Y (1-Axis Bounce)',
      'Hit Detection',
      'Scoring',
      'Serve Button',
      'Sound Effects',
    ]) {
      expect(titles).toContain(title);
    }

    const pin = (id: string, pinId: string) => chip(doc.library, id).pins.find((item) => item.id === pinId)?.name;
    expect(pin('ic2ji3gsw', 'A')).toBe('Up');
    expect(pin('ic2ji3gsw', 'B')).toBe('Down');
    expect(pin('ic5a0zug9', 'Clk2')).toBe('Turn');
    expect(pin('ic30t9b8p', 'inupi1wmeQ')).toBe('Serve');
    expect(pin('ic30t9b8p', 'outui0ylz9A')).toBe('Hit');
    expect(pin('ic83bbh7d', 'inuymaujlQ')).toBe('Serve');
    expect(pin('ic83bbh7d', 'outu2dcyb81')).toBe('Player 1');
    expect(pin('ic83bbh7d', 'outu5i0xyo1')).toBe('AI 1');
    expect(pin('ic83bbh7d', 'Screen G / Screen I')).toBe('Screen G+I');
    expect(pin('ic1igju02', 'inu2uz7cxQ')).toBe('Serve');
  });

  it('plays a rally: paddles, bounce, score, serve, and sound', () => {
    const parsed = parseWorkspace(exampleCartridge);
    expect(parsed).not.toBeNull();
    if (!parsed) return;
    const memory = parsed.memory;
    const screens: ScreenMap = parsed.screens;
    const sounds: SoundMap = new Map();
    const base = 'root/u1j2rzye/cvzz4ti';
    const player = `${base}/c3y8b1pg/c1x37cy4/reg`;
    const ai = `${base}/c3zcogxc/c1x37cy4/reg`;
    const ballX = `${base}/c4rsyzqo/c1micuax/reg`;
    const ballY = `${base}/c3wzdz1i/c4fsruwn/reg`;
    const aiScore = `${base}/u3y8slt`;
    const down = new Set(['u6g59zmh']);
    const up = new Set(['u6esxtbg']);
    const serve = new Set(['u481a68']);
    const none = new Set<string>();
    let heard = false;
    let rose = false;
    let fell = false;
    let previousX = 0;
    const ys = new Set<number>();
    const ais = new Set<number>();

    const play = (frames: number, keys: Set<string>) => {
      for (let i = 0; i < frames; i += 1) {
        const result = runFrame(parsed.doc.circuit, parsed.doc.library, memory, keys, 100, 'root', false, screens, sounds);
        if (result.voices.some((voice) => voice.en)) heard = true;
        const x = nibble(memory, ballX);
        if (x > previousX) rose = true;
        if (rose && x < previousX) fell = true;
        previousX = x;
        ys.add(nibble(memory, ballY));
        ais.add(nibble(memory, ai));
      }
    };

    play(8, none);
    expect(nibble(memory, ballX)).toBe(8);
    expect(nibble(memory, player)).toBe(0);
    play(20, down);
    const lowered = nibble(memory, player);
    expect(lowered).toBeGreaterThan(8);
    play(20, up);
    expect(nibble(memory, player)).toBeLessThan(lowered);
    play(40, serve);
    expect(rose).toBe(true);
    expect(fell).toBe(true);
    expect(nibble(memory, aiScore)).toBeGreaterThan(0);
    expect(ais.size).toBeGreaterThan(1);
    expect(ys.size).toBeGreaterThan(1);
    expect(heard).toBe(true);
    const screen = screens['root/u2y97ba'];
    const painted = screen ? [...screen.frontBuffer, ...screen.backBuffer].some((pixel) => pixel !== 0) : false;
    expect(painted).toBe(true);
  }, 60_000);
});
