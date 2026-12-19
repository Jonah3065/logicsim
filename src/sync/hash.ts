import type { WorkspaceFile } from '../state/persist.ts';

/** JSON text with object keys sorted, so a cloud round-trip hashes the same. */
export function stableString(value: unknown): string {
  if (value === null) return 'null';
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((item) => stableString(item)).join(',')}]`;
  if (typeof value === 'object') {
    const entries = Object.entries(value).filter((entry) => entry[1] !== undefined);
    entries.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    return `{${entries.map(([key, item]) => `${JSON.stringify(key)}:${stableString(item)}`).join(',')}}`;
  }
  return 'null';
}

function fnv(text: string): string {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(16);
}

/** Board and chips. Ignores which chip you are looking at, and ignores live simulation. */
export function structuralHash(file: WorkspaceFile): string {
  return fnv(stableString({ library: file.doc.library, circuit: file.doc.circuit }));
}

/**
 * Flip-flop outputs and pixel screens. Clock phase is left out so a running
 * clock does not look like an edit.
 */
export function liveHash(file: WorkspaceFile): string {
  const memory: Record<string, { q: unknown; prevClk: unknown }> = {};
  for (const key of Object.keys(file.memory).sort()) {
    const entry = file.memory[key];
    if (!entry) continue;
    memory[key] = { q: entry.q, prevClk: entry.prevClk };
  }
  return fnv(stableString({ memory, screens: file.screens ?? {} }));
}
