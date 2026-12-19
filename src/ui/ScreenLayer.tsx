import { useLayoutEffect, useRef } from 'react';
import { geometry, screenDisplay } from '../model/geom.ts';
import { CGA_RGB, screenSize, type ScreenMem } from '../sim/screen.ts';
import type { Circuit, Comp, CustomIc } from '../types.ts';

/** Backing store is the framebuffer resolution, so fillRect(x, y, 1, 1) is one pixel. */
function paint(canvas: HTMLCanvasElement, mem: ScreenMem | undefined, size: number) {
  if (canvas.width !== size) canvas.width = size;
  if (canvas.height !== size) canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  ctx.imageSmoothingEnabled = false;
  const pixels = mem && mem.size === size ? mem.frontBuffer : undefined;
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (!pixels) return;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const color = pixels[y * size + x] ?? 0;
      if (color === 0) continue;
      const rgb = CGA_RGB[color] ?? CGA_RGB[0];
      ctx.fillStyle = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
      ctx.fillRect(x, y, 1, 1);
    }
  }
}

export function ScreenLayer({
  circuit,
  library,
  pan,
  zoom,
  scope,
  screenRev,
  readScreen,
}: {
  circuit: Circuit;
  library: readonly CustomIc[];
  pan: { x: number; y: number };
  zoom: number;
  scope: string;
  screenRev: number;
  readScreen: (path: string) => ScreenMem | undefined;
}) {
  const screens = circuit.components.filter((comp) => comp.kind === 'screen');
  if (screens.length === 0) return null;

  return (
    <div className="screen-layer">
      {screens.map((comp) => (
        <ScreenFrame
          key={comp.id}
          comp={comp}
          library={library}
          pan={pan}
          zoom={zoom}
          scope={scope}
          screenRev={screenRev}
          readScreen={readScreen}
        />
      ))}
    </div>
  );
}

function ScreenFrame({
  comp,
  library,
  pan,
  zoom,
  scope,
  screenRev,
  readScreen,
}: {
  comp: Comp;
  library: readonly CustomIc[];
  pan: { x: number; y: number };
  zoom: number;
  scope: string;
  screenRev: number;
  readScreen: (path: string) => ScreenMem | undefined;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = screenSize(comp);
  const geom = geometry(comp, library);
  const box = screenDisplay(geom);
  const grid = size === 8 || size === 16;
  // screenRev bumps on every pixel write, so this paints on the same simulation step.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    paint(canvas, readScreen(`${scope}/${comp.id}`), size);
  }, [screenRev, size, scope, comp.id, readScreen]);

  return (
    <div
      className="pixel-frame"
      style={{
        left: pan.x + (comp.x + box.x) * zoom,
        top: pan.y + (comp.y + box.y) * zoom,
        width: box.size * zoom,
        height: box.size * zoom,
      }}
    >
      <canvas ref={canvasRef} className="pixel-screen" width={size} height={size} />
      {grid && <div className="pixel-grid" style={{ ['--cells' as string]: String(size) }} />}
    </div>
  );
}
