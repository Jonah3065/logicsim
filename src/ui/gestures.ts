export interface PinchStart {
  dist: number;
  midX: number;
  midY: number;
  panX: number;
  panY: number;
  zoom: number;
}

export function pointerDistance(a: { x: number; y: number }, b: { x: number; y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** One finger on empty space pans after it moves. Two fingers zoom. A short touch stays a tap. */
export function touchGesture(touches: number, moved: number): 'zoom' | 'pan' | 'tap' {
  if (touches >= 2) return 'zoom';
  if (touches === 1 && moved >= 8) return 'pan';
  return 'tap';
}

/** Zoom around the two-finger midpoint, then follow that midpoint as it moves. */
export function pinchTransform(start: PinchStart, midX: number, midY: number, dist: number): { panX: number; panY: number; zoom: number } {
  const safe = start.dist < 1 ? 1 : start.dist;
  const zoom = Math.min(2.6, Math.max(0.25, start.zoom * (dist / safe)));
  const worldX = (start.midX - start.panX) / start.zoom;
  const worldY = (start.midY - start.panY) / start.zoom;
  return { zoom, panX: midX - worldX * zoom, panY: midY - worldY * zoom };
}
