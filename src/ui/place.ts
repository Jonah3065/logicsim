import type { Kind } from '../types.ts';

export interface PartRequest {
  kind: Kind;
  icId?: string;
}

let placeHandler: ((part: PartRequest) => void) | null = null;

export function placeAtCenter(kind: Kind, icId?: string) {
  placeHandler?.({ kind, icId });
}

export function setPlaceHandler(handler: ((part: PartRequest) => void) | null) {
  placeHandler = handler;
}

let noteArmed = false;
const noteListeners = new Set<() => void>();

export function isNoteToolArmed(): boolean {
  return noteArmed;
}

export function setNoteToolArmed(next: boolean) {
  if (noteArmed === next) return;
  noteArmed = next;
  for (const listener of noteListeners) listener();
}

export function toggleNoteTool() {
  setNoteToolArmed(!noteArmed);
}

export function subscribeNoteTool(listener: () => void): () => void {
  noteListeners.add(listener);
  return () => {
    noteListeners.delete(listener);
  };
}
