import { describe, expect, it } from 'vitest';
import { pinchTransform, touchGesture } from './gestures.ts';

describe('touchGesture', () => {
  it('pans with one finger and zooms with two', () => {
    expect(touchGesture(1, 0)).toBe('tap');
    expect(touchGesture(1, 7)).toBe('tap');
    expect(touchGesture(1, 8)).toBe('pan');
    expect(touchGesture(2, 0)).toBe('zoom');
    expect(touchGesture(2, 40)).toBe('zoom');
  });
});

describe('pinchTransform', () => {
  const start = { dist: 100, midX: 200, midY: 150, panX: 40, panY: 20, zoom: 1 };

  it('keeps the world point under the midpoint when only the distance changes', () => {
    const worldX = (start.midX - start.panX) / start.zoom;
    const worldY = (start.midY - start.panY) / start.zoom;
    const next = pinchTransform(start, start.midX, start.midY, 200);
    expect(next.zoom).toBeCloseTo(2);
    expect((start.midX - next.panX) / next.zoom).toBeCloseTo(worldX);
    expect((start.midY - next.panY) / next.zoom).toBeCloseTo(worldY);
  });

  it('pans with the midpoint when the fingers move together', () => {
    const next = pinchTransform(start, 230, 170, 100);
    expect(next.zoom).toBeCloseTo(1);
    expect(next.panX - start.panX).toBeCloseTo(30);
    expect(next.panY - start.panY).toBeCloseTo(20);
  });

  it('stops at the same zoom limits as the scroll wheel', () => {
    expect(pinchTransform(start, start.midX, start.midY, 1000).zoom).toBe(2.6);
    expect(pinchTransform(start, start.midX, start.midY, 1).zoom).toBe(0.25);
  });
});
