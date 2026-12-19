import { geometry, icContainsSound, screenDisplay, type Geom, type PinGeom } from '../model/geom.ts';
import { noteColor } from '../model/notes.ts';
import { bitColor, hexDigit } from '../sim/format.ts';
import { soundModeOf } from '../sim/sound.ts';
import type { PinFocus } from '../state/doc.ts';
import { distToSegment, layoutRibbons } from '../state/ribbon.ts';
import type { Bit, Circuit, Comp, CustomIc, Kind, Wire } from '../types.ts';
import { keyLabel } from './keys.ts';

export interface ViewTransform {
  panX: number;
  panY: number;
  zoom: number;
}

type Side = 'left' | 'right';

export interface RibbonPreview {
  sources: { x: number; y: number }[];
  targets: { x: number; y: number }[];
  x: number;
  y: number;
}

function accent(kind: Kind): string {
  if (kind === 'toggle' || kind === 'button' || kind === 'clock' || kind === 'key' || kind === 'high' || kind === 'low') return '#3ddc97';
  if (kind === 'bulb' || kind === 'hex' || kind === 'screen' || kind === 'sound') return '#ffd15c';
  if (kind === 'dff' || kind === 'tff' || kind === 'jkff') return '#d7a4ff';
  if (kind === 'ic') return '#7ee0c6';
  if (kind === 'xor' || kind === 'xnor') return '#ffb15c';
  if (kind === 'or' || kind === 'nor') return '#67d39a';
  return '#8eb6ff';
}

export function pinSide(pin: PinGeom): Side {
  return pin.x <= 0 ? 'left' : 'right';
}

export function wireCurve(
  x1: number,
  y1: number,
  side1: Side,
  x2: number,
  y2: number,
  side2: Side,
): [number, number, number, number] {
  const dist = Math.max(36, Math.abs(x2 - x1) * 0.5);
  const c1x = side1 === 'left' ? x1 - dist : x1 + dist;
  const c2x = side2 === 'left' ? x2 - dist : x2 + dist;
  return [c1x, y1, c2x, y2];
}

export function curvePoint(
  t: number,
  x1: number,
  y1: number,
  c1x: number,
  c1y: number,
  c2x: number,
  c2y: number,
  x2: number,
  y2: number,
): { x: number; y: number } {
  const u = 1 - t;
  return {
    x: u * u * u * x1 + 3 * u * u * t * c1x + 3 * u * t * t * c2x + t * t * t * x2,
    y: u * u * u * y1 + 3 * u * u * t * c1y + 3 * u * t * t * c2y + t * t * t * y2,
  };
}

function strokeCurve(
  ctx: CanvasRenderingContext2D,
  x1: number,
  y1: number,
  side1: Side,
  x2: number,
  y2: number,
  side2: Side,
) {
  const [c1x, c1y, c2x, c2y] = wireCurve(x1, y1, side1, x2, y2, side2);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.bezierCurveTo(c1x, c1y, c2x, c2y, x2, y2);
  ctx.stroke();
}

function consider(best: { id: string; dist: number } | null, id: string, dist: number, limit: number) {
  if (dist >= limit) return best;
  if (!best || dist < best.dist) return { id, dist };
  return best;
}

export function hitWire(
  circuit: Circuit,
  library: readonly CustomIc[],
  worldX: number,
  worldY: number,
  zoom: number,
  slop = 1,
): string | null {
  const wireLimit = (8 / zoom) * slop;
  const ribbonLimit = (14 / zoom) * slop;
  const located = layoutRibbons(circuit.wires, (ref) => {
    const at = pinWorld(circuit, library, ref.compId, ref.pinId);
    return at ? { x: at.x, y: at.y } : null;
  });
  let best: { id: string; dist: number } | null = null;
  for (const wire of located.loose) {
    const a = pinWorld(circuit, library, wire.a.compId, wire.a.pinId);
    const b = pinWorld(circuit, library, wire.b.compId, wire.b.pinId);
    if (!a || !b) continue;
    const [c1x, c1y, c2x, c2y] = wireCurve(a.x, a.y, a.side, b.x, b.y, b.side);
    for (let i = 0; i <= 24; i++) {
      const p = curvePoint(i / 24, a.x, a.y, c1x, c1y, c2x, c2y, b.x, b.y);
      best = consider(best, wire.id, Math.hypot(p.x - worldX, p.y - worldY), wireLimit);
    }
  }
  for (const ribbon of located.ribbons) {
    const strand = ribbon.strandIds[0];
    if (!strand) continue;
    best = consider(
      best,
      strand,
      distToSegment(worldX, worldY, ribbon.trunk.x1, ribbon.trunk.y1, ribbon.trunk.x2, ribbon.trunk.y2),
      ribbonLimit,
    );
    for (const leg of ribbon.legs) {
      best = consider(best, strand, distToSegment(worldX, worldY, leg.x1, leg.y1, leg.x2, leg.y2), ribbonLimit);
    }
  }
  return best?.id ?? null;
}

function pinWorld(
  circuit: Circuit,
  library: readonly CustomIc[],
  compId: string,
  pinId: string,
): { x: number; y: number; side: Side } | null {
  const comp = circuit.components.find((item) => item.id === compId);
  if (!comp) return null;
  const pin = geometry(comp, library).pins.find((item) => item.id === pinId);
  if (!pin) return null;
  return { x: comp.x + pin.x, y: comp.y + pin.y, side: pinSide(pin) };
}

export function hitPin(
  circuit: Circuit,
  library: readonly CustomIc[],
  worldX: number,
  worldY: number,
  zoom: number,
  slop = 1,
): { compId: string; pinId: string } | null {
  const radius = Math.max(8, 11 / zoom) * slop;
  let best: { compId: string; pinId: string } | null = null;
  let bestDist = radius;
  for (const comp of circuit.components) {
    const geom = geometry(comp, library);
    for (const pin of geom.pins) {
      const dist = Math.hypot(comp.x + pin.x - worldX, comp.y + pin.y - worldY);
      if (dist <= bestDist) {
        bestDist = dist;
        best = { compId: comp.id, pinId: pin.id };
      }
    }
  }
  return best;
}

export function hitBody(
  circuit: Circuit,
  library: readonly CustomIc[],
  worldX: number,
  worldY: number,
): Comp | null {
  let note: Comp | null = null;
  for (let i = circuit.components.length - 1; i >= 0; i--) {
    const comp = circuit.components[i];
    if (!comp) continue;
    const geom = geometry(comp, library);
    if (worldX < comp.x || worldX > comp.x + geom.w || worldY < comp.y || worldY > comp.y + geom.h) continue;
    if (comp.kind === 'note') {
      if (!note) note = comp;
      continue;
    }
    return comp;
  }
  return note;
}

export function bodyIntersects(
  comp: Comp,
  library: readonly CustomIc[],
  x0: number,
  y0: number,
  x1: number,
  y1: number,
): boolean {
  const geom = geometry(comp, library);
  // A note covers a whole section. A drag-select box picks parts, not the frame under them.
  if (comp.kind === 'note') return false;
  const left = Math.min(x0, x1);
  const right = Math.max(x0, x1);
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  return comp.x < right && comp.x + geom.w > left && comp.y < bottom && comp.y + geom.h > top;
}

function drawGrid(ctx: CanvasRenderingContext2D, width: number, height: number, view: ViewTransform) {
  const { panX, panY, zoom } = view;
  const left = -panX / zoom;
  const top = -panY / zoom;
  const right = left + width / zoom;
  const bottom = top + height / zoom;
  const step = 20;
  const x0 = Math.floor(left / step) * step;
  const y0 = Math.floor(top / step) * step;
  ctx.lineWidth = 1 / zoom;
  for (let x = x0; x <= right; x += step) {
    const major = Math.round(x / step) % 5 === 0;
    ctx.strokeStyle = major ? '#323a4d' : '#232938';
    ctx.beginPath();
    ctx.moveTo(x, top);
    ctx.lineTo(x, bottom);
    ctx.stroke();
  }
  for (let y = y0; y <= bottom; y += step) {
    const major = Math.round(y / step) % 5 === 0;
    ctx.strokeStyle = major ? '#323a4d' : '#232938';
    ctx.beginPath();
    ctx.moveTo(left, y);
    ctx.lineTo(right, y);
    ctx.stroke();
  }
}

function wireBit(values: Readonly<Record<string, Bit>>, a: string, ap: string, b: string, bp: string): Bit {
  const va = values[`${a}:${ap}`];
  const vb = values[`${b}:${bp}`];
  if (va === undefined) return vb ?? 'X';
  if (vb === undefined) return va;
  return va === vb ? va : 'X';
}

function drawRibbonPreview(ctx: CanvasRenderingContext2D, preview: RibbonPreview, zoom: number) {
  if (preview.sources.length < 2) return;
  const from = centroid(preview.sources);
  const landing = preview.targets.length >= 2 ? centroid(preview.targets) : { x: preview.x, y: preview.y };
  ctx.save();
  ctx.lineCap = 'round';
  ctx.strokeStyle = '#d7c4a3';
  ctx.lineWidth = 7 / zoom;
  strokeSeg(ctx, from.x, from.y, landing.x, landing.y);
  ctx.lineWidth = 2.2 / zoom;
  for (const pin of preview.sources) strokeSeg(ctx, pin.x, pin.y, from.x, from.y);
  for (const pin of preview.targets) strokeSeg(ctx, landing.x, landing.y, pin.x, pin.y);
  ctx.restore();
}

function centroid(points: readonly { x: number; y: number }[]): { x: number; y: number } {
  let x = 0;
  let y = 0;
  for (const point of points) {
    x += point.x;
    y += point.y;
  }
  const n = points.length || 1;
  return { x: x / n, y: y / n };
}

function strokeSeg(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function drawOneWire(
  ctx: CanvasRenderingContext2D,
  circuit: Circuit,
  library: readonly CustomIc[],
  values: Readonly<Record<string, Bit>>,
  selected: ReadonlySet<string>,
  focus: ReadonlySet<string>,
  zoom: number,
  wire: Wire,
) {
  const a = pinWorld(circuit, library, wire.a.compId, wire.a.pinId);
  const b = pinWorld(circuit, library, wire.b.compId, wire.b.pinId);
  if (!a || !b) return;
  const bit = wireBit(values, wire.a.compId, wire.a.pinId, wire.b.compId, wire.b.pinId);
  const hot = selected.has(wire.id);
  const linked = focus.has(wire.id);
  ctx.lineCap = 'round';
  if (hot) {
    ctx.strokeStyle = 'rgba(255, 204, 102, 0.85)';
    ctx.lineWidth = 6 / zoom;
    strokeCurve(ctx, a.x, a.y, a.side, b.x, b.y, b.side);
  }
  ctx.strokeStyle = bitColor(bit);
  ctx.lineWidth = (hot || linked ? 3.2 : 2.4) / zoom;
  strokeCurve(ctx, a.x, a.y, a.side, b.x, b.y, b.side);
  if (linked) {
    ctx.strokeStyle = '#5ce1ff';
    ctx.lineWidth = 5 / zoom;
    strokeCurve(ctx, a.x, a.y, a.side, b.x, b.y, b.side);
  }
}

function drawWires(
  ctx: CanvasRenderingContext2D,
  circuit: Circuit,
  library: readonly CustomIc[],
  values: Readonly<Record<string, Bit>>,
  selected: ReadonlySet<string>,
  focus: ReadonlySet<string>,
  zoom: number,
) {
  const located = layoutRibbons(circuit.wires, (ref) => {
    const at = pinWorld(circuit, library, ref.compId, ref.pinId);
    return at ? { x: at.x, y: at.y } : null;
  });
  for (const wire of located.loose) drawOneWire(ctx, circuit, library, values, selected, focus, zoom, wire);
  const byId = new Map(circuit.wires.map((wire) => [wire.id, wire]));
  for (const ribbon of located.ribbons) {
    const hot = ribbon.strandIds.some((id) => selected.has(id));
    const linked = ribbon.strandIds.some((id) => focus.has(id));
    ctx.lineCap = 'round';
    if (hot) {
      ctx.strokeStyle = 'rgba(255, 204, 102, 0.85)';
      ctx.lineWidth = 14 / zoom;
      strokeSeg(ctx, ribbon.trunk.x1, ribbon.trunk.y1, ribbon.trunk.x2, ribbon.trunk.y2);
    }
    ctx.strokeStyle = hot ? '#ffcc66' : '#d7c4a3';
    ctx.lineWidth = (hot ? 9 : 7) / zoom;
    strokeSeg(ctx, ribbon.trunk.x1, ribbon.trunk.y1, ribbon.trunk.x2, ribbon.trunk.y2);
    for (const leg of ribbon.legs) {
      const wire = byId.get(leg.wireId);
      const bit = wire ? wireBit(values, wire.a.compId, wire.a.pinId, wire.b.compId, wire.b.pinId) : 'X';
      ctx.strokeStyle = bitColor(bit);
      ctx.lineWidth = 2.4 / zoom;
      strokeSeg(ctx, leg.x1, leg.y1, leg.x2, leg.y2);
    }
    if (linked) {
      ctx.strokeStyle = '#5ce1ff';
      ctx.lineWidth = 5 / zoom;
      strokeSeg(ctx, ribbon.trunk.x1, ribbon.trunk.y1, ribbon.trunk.x2, ribbon.trunk.y2);
    }
  }
}

function drawAnd(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const l = x + 12;
  const t = y + 16;
  const b = y + h - 16;
  const r = x + w - 14;
  const radius = Math.max(8, (b - t) / 2);
  const cx = r - radius;
  const mid = (t + b) / 2;
  ctx.beginPath();
  ctx.moveTo(l, t);
  ctx.lineTo(Math.max(l, cx), t);
  ctx.arc(Math.max(l, cx), mid, radius, -Math.PI / 2, Math.PI / 2);
  ctx.lineTo(l, b);
  ctx.closePath();
}

function drawOr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, extra: boolean) {
  const l = x + (extra ? 18 : 12);
  const t = y + 16;
  const b = y + h - 16;
  const r = x + w - 16;
  const mid = (t + b) / 2;
  ctx.beginPath();
  ctx.moveTo(l, t);
  ctx.quadraticCurveTo(l + 26, mid, l, b);
  ctx.quadraticCurveTo((l + r) * 0.55, b + 8, r, mid);
  ctx.quadraticCurveTo((l + r) * 0.55, t - 8, l, t);
  ctx.closePath();
}

function drawXorCurve(ctx: CanvasRenderingContext2D, x: number, y: number, h: number) {
  const t = y + 16;
  const b = y + h - 16;
  const mid = (t + b) / 2;
  ctx.beginPath();
  ctx.moveTo(x + 10, t);
  ctx.quadraticCurveTo(x + 28, mid, x + 10, b);
  ctx.stroke();
}

function drawNot(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const l = x + 14;
  const t = y + 16;
  const b = y + h - 16;
  const tip = x + w - 22;
  const mid = (t + b) / 2;
  ctx.beginPath();
  ctx.moveTo(l, t);
  ctx.lineTo(tip, mid);
  ctx.lineTo(l, b);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(tip + 7, mid, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawBubble(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  ctx.beginPath();
  ctx.arc(x + w - 10, y + h / 2, 6, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
}

function drawSpeakerGrate(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom) {
  const w = 28;
  const h = 16;
  const x = comp.x + geom.w / 2 - w / 2;
  const y = comp.y + Math.max(22, (geom.h - h) / 2);
  ctx.save();
  ctx.fillStyle = '#0c1016';
  ctx.strokeStyle = '#e0b15a';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 3);
  ctx.fill();
  ctx.stroke();
  ctx.strokeStyle = '#8a7344';
  ctx.lineWidth = 1.5;
  ctx.lineCap = 'round';
  for (let slot = 0; slot < 3; slot += 1) {
    const sy = y + 4 + slot * 4;
    ctx.beginPath();
    ctx.moveTo(x + 5, sy);
    ctx.lineTo(x + w - 5, sy);
    ctx.stroke();
  }
  ctx.restore();
}

function drawSymbol(
  ctx: CanvasRenderingContext2D,
  comp: Comp,
  geom: Geom,
  values: Readonly<Record<string, Bit>>,
  held: boolean,
  library: readonly CustomIc[],
) {
  const { x, y } = { x: comp.x, y: comp.y };
  const { w, h } = geom;
  ctx.fillStyle = '#1c2230';
  ctx.strokeStyle = accent(comp.kind);
  if (comp.kind === 'and' || comp.kind === 'nand') {
    drawAnd(ctx, x, y, w, h);
    ctx.fill();
    ctx.stroke();
    if (comp.kind === 'nand') drawBubble(ctx, x, y, w, h);
    return;
  }
  if (comp.kind === 'or' || comp.kind === 'nor' || comp.kind === 'xor' || comp.kind === 'xnor') {
    const extra = comp.kind === 'xor' || comp.kind === 'xnor';
    drawOr(ctx, x, y, w, h, extra);
    ctx.fill();
    ctx.stroke();
    if (extra) drawXorCurve(ctx, x, y, h);
    if (comp.kind === 'nor' || comp.kind === 'xnor') drawBubble(ctx, x, y, w, h);
    return;
  }
  if (comp.kind === 'not') {
    drawNot(ctx, x, y, w, h);
    return;
  }
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fill();
  ctx.stroke();
  if (comp.kind === 'toggle') drawToggle(ctx, comp, geom);
  else if (comp.kind === 'button') drawButton(ctx, comp, geom, values, held);
  else if (comp.kind === 'key') drawKey(ctx, comp, geom, values, held);
  else if (comp.kind === 'screen') drawScreen(ctx, comp, geom);
  else if (comp.kind === 'clock') drawClock(ctx, comp, geom);
  else if (comp.kind === 'sound') drawSound(ctx, comp, geom);
  else if (comp.kind === 'high' || comp.kind === 'low') drawConst(ctx, comp, geom);
  else if (comp.kind === 'bulb') drawBulb(ctx, comp, geom, values);
  else if (comp.kind === 'hex') drawHex(ctx, comp, geom, values);
  else drawLabeledBox(ctx, comp, geom);
  if (comp.kind === 'ic' && icContainsSound(comp.icId, library)) drawSpeakerGrate(ctx, comp, geom);
}

function drawToggle(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom) {
  const on = !!comp.on;
  const cx = comp.x + geom.w * 0.42;
  const cy = comp.y + geom.h * 0.62;
  ctx.fillStyle = on ? '#1d4e86' : '#2a3142';
  ctx.beginPath();
  ctx.roundRect(cx - 22, cy - 8, 44, 16, 8);
  ctx.fill();
  ctx.fillStyle = on ? '#3aa0ff' : '#9aa6ba';
  ctx.beginPath();
  ctx.arc(cx + (on ? 12 : -12), cy, 9, 0, Math.PI * 2);
  ctx.fill();
}

function drawButton(
  ctx: CanvasRenderingContext2D,
  comp: Comp,
  geom: Geom,
  values: Readonly<Record<string, Bit>>,
  held: boolean,
) {
  const hot = held || values[`${comp.id}:Q`] === 1;
  const cx = comp.x + geom.w * 0.42;
  const cy = comp.y + geom.h * 0.62;
  ctx.fillStyle = hot ? '#3aa0ff' : '#394356';
  ctx.beginPath();
  ctx.arc(cx, cy + (hot ? 1 : 0), 14, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#d5deee';
  ctx.lineWidth = 1.5;
  ctx.stroke();
}

function drawKey(
  ctx: CanvasRenderingContext2D,
  comp: Comp,
  geom: Geom,
  values: Readonly<Record<string, Bit>>,
  held: boolean,
) {
  drawLabeledBox(ctx, comp, geom);
  const hot = held || values[`${comp.id}:Q`] === 1;
  const label = keyLabel(comp.keyCode || 'Space');
  const cx = comp.x + geom.w * 0.42;
  const cy = comp.y + geom.h * 0.64;
  const wide = label.length > 1;
  const kw = wide ? Math.min(78, geom.w - 36) : 36;
  const kh = 28;
  ctx.fillStyle = hot ? '#3aa0ff' : '#2c3548';
  ctx.strokeStyle = hot ? '#d7ecff' : '#8ea0bb';
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.roundRect(cx - kw / 2, cy - kh / 2, kw, kh, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = hot ? '#f4f8ff' : '#e7edf7';
  ctx.font = `600 ${wide ? 13 : 16}px ui-sans-serif, system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy + 0.5, kw - 8);
}

function drawScreen(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom) {
  drawLabeledBox(ctx, comp, geom);
  const box = screenDisplay(geom);
  const x = comp.x + box.x;
  const y = comp.y + box.y;
  ctx.fillStyle = '#05070b';
  ctx.fillRect(x, y, box.size, box.size);
  ctx.strokeStyle = '#5c6b84';
  ctx.lineWidth = 2;
  ctx.strokeRect(x - 1, y - 1, box.size + 2, box.size + 2);
}

function drawSound(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom) {
  drawLabeledBox(ctx, comp, geom);
  const mode = soundModeOf(comp);
  const text = mode === 'dac' ? '8-bit DAC' : mode === 'chiptune' ? '4 voices' : 'Synth';
  ctx.fillStyle = '#d5deee';
  ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, comp.x + geom.w * 0.62, comp.y + geom.h * 0.55);
}

function drawClock(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom) {
  const hz = comp.hz ?? 1;
  ctx.fillStyle = '#d5deee';
  ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(`${hz} Hz`, comp.x + geom.w * 0.42, comp.y + geom.h * 0.62);
}

function drawConst(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom) {
  ctx.fillStyle = comp.kind === 'high' ? '#3aa0ff' : '#9aa6ba';
  ctx.font = '600 22px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(comp.kind === 'high' ? '1' : '0', comp.x + geom.w * 0.42, comp.y + geom.h * 0.58);
}

function drawBulb(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom, values: Readonly<Record<string, Bit>>) {
  const bit = values[`${comp.id}:A`] ?? 'X';
  const cx = comp.x + geom.w * 0.58;
  const cy = comp.y + geom.h * 0.46;
  if (bit === 1) {
    ctx.shadowColor = '#ffd15c';
    ctx.shadowBlur = 18;
  }
  ctx.fillStyle = bit === 1 ? '#ffe08a' : bit === 0 ? '#3a4254' : '#ff5d5d';
  ctx.beginPath();
  ctx.arc(cx, cy, 16, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#8b93a7';
  ctx.fillRect(cx - 8, cy + 14, 16, 6);
}

function drawHex(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom, values: Readonly<Record<string, Bit>>) {
  const digit = hexDigit(values, comp.id);
  ctx.fillStyle = digit === 'X' ? '#ff5d5d' : '#f4f7fb';
  ctx.font = '600 34px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(digit, comp.x + geom.w * 0.62, comp.y + geom.h * 0.55);
}

function drawNote(
  ctx: CanvasRenderingContext2D,
  comp: Comp,
  geom: Geom,
  zoom: number,
  selected: boolean,
  hover: boolean,
) {
  const color = noteColor(comp.color);
  ctx.fillStyle = color.fill;
  ctx.strokeStyle = selected ? '#ffcc66' : hover ? 'rgba(255,255,255,0.7)' : color.stroke;
  ctx.lineWidth = (selected ? 2.4 : 1.8) / zoom;
  ctx.beginPath();
  ctx.roundRect(comp.x, comp.y, geom.w, geom.h, 12);
  ctx.fill();
  ctx.stroke();
  const title = comp.label?.trim() || 'Note';
  ctx.font = '600 14px ui-sans-serif, system-ui, sans-serif';
  const tabW = Math.min(geom.w - 24, Math.max(72, ctx.measureText(title).width + 20));
  ctx.fillStyle = color.stroke;
  ctx.beginPath();
  ctx.roundRect(comp.x + 14, comp.y + 10, tabW, 24, 6);
  ctx.fill();
  ctx.fillStyle = color.ink;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, comp.x + 24, comp.y + 22, tabW - 16);
  const description = comp.description?.trim();
  if (description) {
    ctx.fillStyle = color.stroke;
    ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(description, comp.x + 16, comp.y + 42, geom.w - 32);
  }
}

function drawLabeledBox(ctx: CanvasRenderingContext2D, comp: Comp, geom: Geom) {
  ctx.fillStyle = accent(comp.kind);
  ctx.fillRect(comp.x, comp.y, geom.w, 4);
  ctx.fillStyle = '#e7edf7';
  ctx.font = '600 12px ui-sans-serif, system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText(geom.title, comp.x + geom.w / 2, comp.y + 8, geom.w - 16);
}

function drawPins(
  ctx: CanvasRenderingContext2D,
  comp: Comp,
  geom: Geom,
  values: Readonly<Record<string, Bit>>,
  zoom: number,
  hoverPin: string | null,
  coarse: boolean,
  marked: ReadonlySet<string>,
) {
  const showNames =
    comp.kind === 'ic' ||
    comp.kind === 'dff' ||
    comp.kind === 'tff' ||
    comp.kind === 'jkff' ||
    comp.kind === 'hex' ||
    comp.kind === 'screen' ||
    comp.kind === 'sound';
  ctx.font = '11px ui-sans-serif, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  for (const pin of geom.pins) {
    const bit = values[`${comp.id}:${pin.id}`] ?? 'X';
    const px = comp.x + pin.x;
    const py = comp.y + pin.y;
    ctx.fillStyle = bitColor(bit);
    ctx.strokeStyle = hoverPin === pin.id ? '#ffffff' : '#0e1218';
    ctx.lineWidth = 1.5 / zoom;
    ctx.beginPath();
    ctx.arc(px, py, coarse ? 8 : 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (marked.has(`${comp.id}:${pin.id}`)) {
      ctx.strokeStyle = '#ffcc66';
      ctx.lineWidth = 2 / zoom;
      ctx.beginPath();
      ctx.arc(px, py, coarse ? 12 : 9, 0, Math.PI * 2);
      ctx.stroke();
    }
    if (!showNames) continue;
    ctx.fillStyle = '#b7c3d6';
    if (pinSide(pin) === 'left') {
      ctx.textAlign = 'left';
      const limit = comp.kind === 'screen' ? 46 : geom.w * 0.42;
      ctx.fillText(pin.name, comp.x + 12, py, limit);
    } else {
      ctx.textAlign = 'right';
      ctx.fillText(pin.name, comp.x + geom.w - 12, py, geom.w * 0.42);
    }
  }
}

export function renderScene(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  dpr: number,
  circuit: Circuit,
  library: readonly CustomIc[],
  values: Readonly<Record<string, Bit>>,
  view: ViewTransform,
  selectedComps: ReadonlySet<string>,
  selectedWires: ReadonlySet<string>,
  held: ReadonlySet<string>,
  hover: { compId: string; pinId?: string } | null,
  pinFocus: PinFocus | null,
  rubber: { x1: number; y1: number; side: Side; x2: number; y2: number } | null,
  marquee: { x0: number; y0: number; x1: number; y1: number } | null,
  coarse = false,
  markedPins: ReadonlySet<string> = new Set(),
  ribbonPreview: RibbonPreview | null = null,
) {
  const focusWires = new Set(pinFocus?.wireIds ?? []);
  const focusComps = new Set(pinFocus?.compIds ?? []);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = '#12151c';
  ctx.fillRect(0, 0, width, height);
  ctx.setTransform(dpr * view.zoom, 0, 0, dpr * view.zoom, dpr * view.panX, dpr * view.panY);
  drawGrid(ctx, width, height, view);
  for (const comp of circuit.components) {
    if (comp.kind !== 'note') continue;
    const geom = geometry(comp, library);
    drawNote(ctx, comp, geom, view.zoom, selectedComps.has(comp.id), hover?.compId === comp.id);
  }
  drawWires(ctx, circuit, library, values, selectedWires, focusWires, view.zoom);
  if (rubber) {
    ctx.strokeStyle = '#8eb6ff';
    ctx.lineWidth = 2 / view.zoom;
    ctx.setLineDash([6 / view.zoom, 4 / view.zoom]);
    const endSide: Side = rubber.x2 >= rubber.x1 ? 'left' : 'right';
    strokeCurve(ctx, rubber.x1, rubber.y1, rubber.side, rubber.x2, rubber.y2, endSide);
    ctx.setLineDash([]);
  }
  for (const comp of circuit.components) {
    if (comp.kind === 'note') continue;
    const geom = geometry(comp, library);
    ctx.lineWidth = 1.6 / view.zoom;
    ctx.lineJoin = 'round';
    drawSymbol(ctx, comp, geom, values, held.has(comp.id), library);
    if (comp.kind === 'and' || comp.kind === 'or' || comp.kind === 'xor' || comp.kind === 'nand' || comp.kind === 'nor' || comp.kind === 'xnor' || comp.kind === 'not') {
      ctx.fillStyle = '#d5deee';
      ctx.font = '600 11px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const label = comp.kind.toUpperCase();
      ctx.fillText(label, comp.x + geom.w * 0.38, comp.y + 12);
    }
    drawPins(ctx, comp, geom, values, view.zoom, hover?.compId === comp.id ? (hover.pinId ?? null) : null, coarse, markedPins);
    if (comp.label) {
      ctx.fillStyle = '#d5deee';
      ctx.font = '12px ui-sans-serif, system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(comp.label, comp.x + geom.w / 2, comp.y - 6);
    }
    if (selectedComps.has(comp.id) || hover?.compId === comp.id) {
      ctx.strokeStyle = selectedComps.has(comp.id) ? '#ffcc66' : 'rgba(255,255,255,0.35)';
      ctx.lineWidth = 1.5 / view.zoom;
      ctx.setLineDash(selectedComps.has(comp.id) ? [5 / view.zoom, 4 / view.zoom] : []);
      ctx.strokeRect(comp.x - 4, comp.y - 4, geom.w + 8, geom.h + 8);
      ctx.setLineDash([]);
    }
    if (focusComps.has(comp.id)) {
      ctx.strokeStyle = '#5ce1ff';
      ctx.lineWidth = 2.5 / view.zoom;
      ctx.setLineDash([]);
      ctx.strokeRect(comp.x - 7, comp.y - 7, geom.w + 14, geom.h + 14);
    }
  }
  if (ribbonPreview) drawRibbonPreview(ctx, ribbonPreview, view.zoom);
  if (marquee) {
    const x = Math.min(marquee.x0, marquee.x1);
    const y = Math.min(marquee.y0, marquee.y1);
    const w = Math.abs(marquee.x1 - marquee.x0);
    const h = Math.abs(marquee.y1 - marquee.y0);
    ctx.fillStyle = 'rgba(58, 160, 255, 0.12)';
    ctx.strokeStyle = '#3aa0ff';
    ctx.lineWidth = 1 / view.zoom;
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
  }
}

export function fitTransform(
  circuit: Circuit,
  library: readonly CustomIc[],
  width: number,
  height: number,
): ViewTransform {
  if (circuit.components.length === 0 || width < 10 || height < 10) {
    return { panX: 48, panY: 48, zoom: 1 };
  }
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const comp of circuit.components) {
    const geom = geometry(comp, library);
    minX = Math.min(minX, comp.x);
    minY = Math.min(minY, comp.y - (comp.label ? 16 : 0));
    maxX = Math.max(maxX, comp.x + geom.w);
    maxY = Math.max(maxY, comp.y + geom.h);
  }
  const pad = 70;
  const boundsW = maxX - minX + pad * 2;
  const boundsH = maxY - minY + pad * 2;
  const zoom = Math.min(1.35, Math.max(0.28, Math.min(width / boundsW, height / boundsH)));
  return {
    zoom,
    panX: (width - (maxX - minX) * zoom) / 2 - minX * zoom,
    panY: (height - (maxY - minY) * zoom) / 2 - minY * zoom,
  };
}
