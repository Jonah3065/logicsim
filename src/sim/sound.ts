import type { Bit, PinSpec, SoundMode } from '../types.ts';

export type { SoundMode };

export function soundModeOf(comp: { soundMode?: string }): SoundMode {
  if (comp.soundMode === 'chiptune' || comp.soundMode === 'dac') return comp.soundMode;
  return 'synth';
}

function input(id: string, name = id): PinSpec {
  return { id, name, dir: 'in', side: 'left' };
}

/** Pins for one Sound chip mode. Changing mode is what adds or removes them. */
export function soundPinSpecs(mode: SoundMode): PinSpec[] {
  if (mode === 'dac') {
    return [input('Wr'), ...[1, 2, 4, 8, 16, 32, 64, 128].map((weight) => input(`D${weight}`))];
  }
  const synth = [
    input('En'),
    input('P1'),
    input('P2'),
    input('P4'),
    input('P8'),
    input('W1'),
    input('W2'),
  ];
  if (mode === 'synth') return synth;
  return [...synth, input('V1'), input('V2'), input('Ch1'), input('Ch2'), input('Wr')];
}

/** Chromatic notes from C4. Pitch 0 is C4 and pitch 12 is C5. */
export function noteHz(pitch: number): number {
  const note = Math.max(0, Math.min(15, pitch | 0));
  return 261.63 * 2 ** (note / 12);
}

export interface Voice {
  path: string;
  channel: number;
  en: boolean;
  hz: number;
  /** 0 square, 1 triangle, 2 sawtooth, 3 noise. */
  wave: 0 | 1 | 2 | 3;
  /** 0..3. The speaker maps these onto loudness. */
  volume: number;
}

export interface SoundSample {
  path: string;
  /** Unsigned byte. 128 is silence for the 8-bit DAC. */
  value: number;
}

interface ChannelLatch {
  en: boolean;
  pitch: number;
  wave: 0 | 1 | 2 | 3;
  volume: number;
}

export interface SoundMem {
  /** Wr from the previous settle. Missing means the next high is an edge. */
  prevWr: 0 | 1 | null;
  mode: SoundMode | null;
  channels: [ChannelLatch, ChannelLatch, ChannelLatch, ChannelLatch];
}

export type SoundMap = Map<string, SoundMem>;

function blankChannel(): ChannelLatch {
  return { en: false, pitch: 0, wave: 0, volume: 0 };
}

export function blankSound(): SoundMem {
  return { prevWr: null, mode: null, channels: [blankChannel(), blankChannel(), blankChannel(), blankChannel()] };
}

export function ensureSound(map: SoundMap, path: string): SoundMem {
  let mem = map.get(path);
  if (!mem) {
    mem = blankSound();
    map.set(path, mem);
  }
  return mem;
}

function levelBit(level: Bit): 0 | 1 {
  return level === 1 ? 1 : 0;
}

function bitsOf(level: (pin: string) => Bit, pins: readonly string[]): number {
  let value = 0;
  for (let i = 0; i < pins.length; i += 1) {
    if (level(pins[i] ?? '') === 1) value |= 1 << i;
  }
  return value;
}

function risingWr(mem: SoundMem, level: (pin: string) => Bit): boolean {
  const wr = level('Wr');
  const bit: 0 | 1 | null = wr === 0 || wr === 1 ? wr : null;
  const rising = mem.prevWr !== 1 && bit === 1;
  if (bit !== null) mem.prevWr = bit;
  return rising;
}

/**
 * Read one sound chip after the nets have settled.
 * Anything that is not a solid 1 counts as 0, so an unknown pin stays quiet.
 * Simple Synth follows the pins live. Chiptune and the DAC act on a rising Wr.
 */
export function sampleSound(
  comp: { path: string; soundMode: SoundMode },
  mem: SoundMem,
  level: (pin: string) => Bit,
): { voices: Voice[]; sample: SoundSample | null } {
  if (mem.mode !== comp.soundMode) {
    mem.mode = comp.soundMode;
    mem.prevWr = null;
    mem.channels = [blankChannel(), blankChannel(), blankChannel(), blankChannel()];
  }

  if (comp.soundMode === 'dac') {
    if (!risingWr(mem, level)) return { voices: [], sample: null };
    const value = bitsOf(level, ['D1', 'D2', 'D4', 'D8', 'D16', 'D32', 'D64', 'D128']);
    return { voices: [], sample: { path: comp.path, value } };
  }

  const pitch = bitsOf(level, ['P1', 'P2', 'P4', 'P8']);
  const wave = bitsOf(level, ['W1', 'W2']) as 0 | 1 | 2 | 3;
  const en = levelBit(level('En')) === 1;

  if (comp.soundMode === 'synth') {
    if (!en) return { voices: [], sample: null };
    return {
      voices: [{ path: comp.path, channel: 0, en: true, hz: noteHz(pitch), wave, volume: 3 }],
      sample: null,
    };
  }

  if (risingWr(mem, level)) {
    const channel = bitsOf(level, ['Ch1', 'Ch2']) & 3;
    mem.channels[channel] = { en, pitch, wave, volume: bitsOf(level, ['V1', 'V2']) & 3 };
  }
  const voices: Voice[] = [];
  mem.channels.forEach((channel, index) => {
    if (!channel.en) return;
    voices.push({
      path: comp.path,
      channel: index,
      en: true,
      hz: noteHz(channel.pitch),
      wave: channel.wave,
      volume: channel.volume,
    });
  });
  return { voices, sample: null };
}
