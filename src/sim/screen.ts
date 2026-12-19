import type { PinSpec } from '../types.ts';

/** Square resolutions the Color Pixel Screen can be set to. */
export const SCREEN_SIZES = [8, 16, 32, 64, 128, 256] as const;

export type ScreenSize = (typeof SCREEN_SIZES)[number];

/**
 * Classic CGA RGBI palette. Index bits are I RGB, with B as the least
 * significant bit: R alone is dark red, I alone is dark gray, all bits are white.
 */
export const CGA_RGB: readonly (readonly [number, number, number])[] = [
  [0x00, 0x00, 0x00],
  [0x00, 0x00, 0xaa],
  [0x00, 0xaa, 0x00],
  [0x00, 0xaa, 0xaa],
  [0xaa, 0x00, 0x00],
  [0xaa, 0x00, 0xaa],
  [0xaa, 0x55, 0x00],
  [0xaa, 0xaa, 0xaa],
  [0x55, 0x55, 0x55],
  [0x55, 0x55, 0xff],
  [0x55, 0xff, 0x55],
  [0x55, 0xff, 0xff],
  [0xff, 0x55, 0x55],
  [0xff, 0x55, 0xff],
  [0xff, 0xff, 0x55],
  [0xff, 0xff, 0xff],
];

export function isScreenSize(value: number): value is ScreenSize {
  return (SCREEN_SIZES as readonly number[]).includes(value);
}

export function screenSize(comp: { resolution?: number }): ScreenSize {
  const value = comp.resolution ?? 16;
  return isScreenSize(value) ? value : 16;
}

export function screenBits(size: number): number {
  return Math.round(Math.log2(size));
}

/** 4-bit RGBI index. Bit 0 is B, bit 1 is G, bit 2 is R, bit 3 is I. */
export function rgbiIndex(r: 0 | 1, g: 0 | 1, b: 0 | 1, i: 0 | 1): number {
  return (i << 3) | (r << 2) | (g << 1) | b;
}

export function screenPinSpecs(size: number): PinSpec[] {
  const bits = screenBits(size);
  const bus = (prefix: 'X' | 'Y'): PinSpec[] =>
    Array.from({ length: bits }, (_, bit) => {
      const weight = 1 << bit;
      return { id: `${prefix}${weight}`, name: `${prefix}${weight}`, dir: 'in', side: 'left' };
    });
  return [
    ...bus('X'),
    ...bus('Y'),
    { id: 'R', name: 'R', dir: 'in', side: 'left' },
    { id: 'G', name: 'G', dir: 'in', side: 'left' },
    { id: 'B', name: 'B', dir: 'in', side: 'left' },
    { id: 'I', name: 'I', dir: 'in', side: 'left' },
    { id: 'Wr', name: 'Wr', dir: 'in', side: 'left' },
    { id: 'Clr', name: 'Clr', dir: 'in', side: 'left' },
  ];
}

export interface ScreenMem {
  /** Pixels the canvas draws. */
  frontBuffer: Uint8Array;
  /** Hidden frame used while Double Buffer is on. */
  backBuffer: Uint8Array;
  /** Wr from the previous simulation tick. Missing means 0, so the first high is an edge. */
  prevWr: 0 | 1 | null;
  /** Clr from the previous simulation tick. Missing means 0, so the first high is an edge. */
  prevClr: 0 | 1;
  size: number;
}

export type ScreenMap = Record<string, ScreenMem>;

export interface ScreenFile {
  /** Front buffer. The name stays `pixels` so older workspace files still load. */
  pixels: string;
  back?: string;
  prevWr: 0 | 1 | null;
  prevClr?: 0 | 1;
  size: number;
}

export function blankScreen(size: number): ScreenMem {
  const cells = size * size;
  return {
    frontBuffer: new Uint8Array(cells),
    backBuffer: new Uint8Array(cells),
    prevWr: 0,
    prevClr: 0,
    size,
  };
}

/** Zero both frames. Edge memory stays so a held Wr or Clr does not fire again. */
export function clearScreenBuffers(mem: ScreenMem): void {
  mem.frontBuffer.fill(0);
  mem.backBuffer.fill(0);
}

/** Keep the edge memory across a resolution change. Both new buffers start black. */
export function ensureScreen(map: ScreenMap, path: string, size: number): ScreenMem {
  const entry = map[path];
  const cells = size * size;
  if (
    entry &&
    entry.size === size &&
    entry.frontBuffer.length === cells &&
    entry.backBuffer.length === cells
  ) {
    return entry;
  }
  const next = blankScreen(size);
  next.prevWr = entry?.prevWr ?? 0;
  next.prevClr = entry?.prevClr === 1 ? 1 : 0;
  map[path] = next;
  return next;
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x4000) {
    const chunk = bytes.subarray(i, Math.min(i + 0x4000, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export function base64ToBytes(text: string): Uint8Array | null {
  try {
    const binary = atob(text);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function pixelsAreBlank(pixels: Uint8Array): boolean {
  for (let i = 0; i < pixels.length; i++) {
    if (pixels[i] !== 0) return false;
  }
  return true;
}

/** Drop fresh black screens so an empty board still exports a small file. */
export function encodeScreens(screens: ScreenMap): Record<string, ScreenFile> {
  const out: Record<string, ScreenFile> = {};
  for (const [key, mem] of Object.entries(screens)) {
    const frontBlank = pixelsAreBlank(mem.frontBuffer);
    const backBlank = pixelsAreBlank(mem.backBuffer);
    if (mem.prevWr !== 1 && mem.prevClr !== 1 && frontBlank && backBlank) continue;
    const file: ScreenFile = {
      pixels: bytesToBase64(mem.frontBuffer),
      prevWr: mem.prevWr,
      size: mem.size,
    };
    if (!backBlank) file.back = bytesToBase64(mem.backBuffer);
    if (mem.prevClr === 1) file.prevClr = 1;
    out[key] = file;
  }
  return out;
}
