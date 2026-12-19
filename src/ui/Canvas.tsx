import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { expandNoteDrag, geometry } from '../model/geom.ts';
import type { Circuit, Comp, CustomIc, Kind } from '../types.ts';
import { GRID, isGate, snap, uid } from '../types.ts';
import { addWire, currentCircuit, enterChip, mapCircuit, placeNote, placePart, scopeOf, updateComp, type PinFocus } from '../state/doc.ts';
import { addRibbon, byTop, chooseInputs, pinGesture, togglePin, wireSelection, type RibbonPin } from '../state/ribbon.ts';
import { useWorkspace } from '../state/workspace.tsx';
import { bodyIntersects, fitTransform, hitBody, hitPin, hitWire, pinSide, renderScene, type RibbonPreview } from './draw.ts';
import { pinchTransform, pointerDistance, touchGesture, type PinchStart } from './gestures.ts';
import { isNoteToolArmed, setNoteToolArmed, setPlaceHandler, subscribeNoteTool, type PartRequest } from './place.ts';
import { ScreenLayer } from './ScreenLayer.tsx';
import { TouchKeys } from './TouchKeys.tsx';

function worldPins(circuit: Circuit, library: readonly CustomIc[], pins: readonly RibbonPin[]): { x: number; y: number }[] {
  const points: { x: number; y: number }[] = [];
  for (const item of pins) {
    const comp = circuit.components.find((candidate) => candidate.id === item.compId);
    if (!comp) continue;
    const spec = geometry(comp, library).pins.find((pin) => pin.id === item.pinId);
    if (!spec) continue;
    points.push({ x: comp.x + spec.x, y: comp.y + spec.y });
  }
  return points;
}

type Drag =
  | { type: 'pin'; pointerId: number; sx: number; sy: number; compId: string; pinId: string }
  | { type: 'ribbon'; pointerId: number; sx: number; sy: number; compId: string; pinId: string; sources: RibbonPin[] }
  | {
      type: 'pending';
      pointerId: number;
      sx: number;
      sy: number;
      wx: number;
      wy: number;
      compId: string;
      shift: boolean;
      button: boolean;
    }
  | {
      type: 'move';
      pointerId: number;
      wx: number;
      wy: number;
      ids: string[];
      origins: Map<string, { x: number; y: number }>;
    }
  | { type: 'wire'; pointerId: number; sx: number; sy: number; wireId: string; shift: boolean }
  | {
      type: 'marquee';
      pointerId: number;
      x0: number;
      y0: number;
      x1: number;
      y1: number;
      base: string[];
    }
  | { type: 'pan'; pointerId: number; sx: number; sy: number; panX: number; panY: number }
  | { type: 'note'; pointerId: number; x0: number; y0: number; x1: number; y1: number };

type TouchTap = {
  pointerId: number;
  sx: number;
  sy: number;
  shift: boolean;
  pin: { compId: string; pinId: string } | null;
  compId: string | null;
  button: boolean;
  wireId: string | null;
};

export function Canvas({ pinFocus = null }: { pinFocus?: PinFocus | null }) {
  const api = useWorkspace();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [pan, setPan] = useState({ x: 40, y: 40 });
  const [zoom, setZoom] = useState(1);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [hover, setHover] = useState<{ compId: string; pinId?: string } | null>(null);
  const [cursorWorld, setCursorWorld] = useState<{ x: number; y: number } | null>(null);
  const [wireFrom, setWireFrom] = useState<{ compId: string; pinId: string } | null>(null);
  const [ribbonOut, setRibbonOut] = useState<RibbonPin[]>([]);
  const [ribbonIn, setRibbonIn] = useState<RibbonPin[]>([]);
  const [ribbonPull, setRibbonPull] = useState(false);
  const ribbonOutRef = useRef(ribbonOut);
  const ribbonInRef = useRef(ribbonIn);
  const [marquee, setMarquee] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);
  const [noteArmed, setNoteArmed] = useState(isNoteToolArmed);
  const noteArmedRef = useRef(noteArmed);
  noteArmedRef.current = noteArmed;
  const dragRef = useRef<Drag | null>(null);
  const spaceRef = useRef(false);
  const lastClick = useRef<{ id: string; t: number } | null>(null);
  const panRef = useRef(pan);
  const zoomRef = useRef(zoom);
  const apiRef = useRef(api);
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const pinchRef = useRef<PinchStart | null>(null);
  const touchTap = useRef<TouchTap | null>(null);
  const touchNavigated = useRef(false);
  const touchChip = useRef(false);
  const touchOpen = useRef(false);
  const beginTouchRef = useRef<(touch: Touch) => void>(() => {});
  const endTouchRef = useRef<(x: number, y: number, cancel: boolean) => void>(() => {});
  const dragTouchRef = useRef<(clientX: number, clientY: number) => void>(() => {});
  const finishTouchTapRef = useRef<(tap: TouchTap, x: number, y: number) => void>(() => {});
  const longRef = useRef<number | null>(null);
  const longAt = useRef<{ x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  const [coarse, setCoarse] = useState(() => window.matchMedia('(pointer: coarse)').matches);
  const coarseRef = useRef(coarse);
  panRef.current = pan;
  zoomRef.current = zoom;
  apiRef.current = api;
  coarseRef.current = coarse;

  const circuit = currentCircuit(api.doc);
  const selectedCompSet = new Set(api.selectedComps);
  const selectedWireSet = new Set(api.selectedWires);

  const toWorld = (clientX: number, clientY: number) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (clientX - rect.left - panRef.current.x) / zoomRef.current,
      y: (clientY - rect.top - panRef.current.y) / zoomRef.current,
    };
  };

  const pinSlop = () => (coarseRef.current ? 1.8 : 1);

  const clearLong = () => {
    if (longRef.current === null) return;
    window.clearTimeout(longRef.current);
    longRef.current = null;
    longAt.current = null;
  };

  const rememberPointer = (event: { pointerId: number; clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    pointers.current.set(event.pointerId, { x: event.clientX - rect.left, y: event.clientY - rect.top });
  };

  const beginPinch = () => {
    clearLong();
    const drag = dragRef.current;
    dragRef.current = null;
    setMarquee(null);
    if (drag?.type === 'move') apiRef.current.endGesture();
    if (drag?.type === 'pending' && drag.button) apiRef.current.cancelPress(drag.compId);
    const pts = [...pointers.current.values()];
    const a = pts[0];
    const b = pts[1];
    if (!a || !b) return;
    pinchRef.current = {
      dist: Math.max(1, pointerDistance(a, b)),
      midX: (a.x + b.x) / 2,
      midY: (a.y + b.y) / 2,
      panX: panRef.current.x,
      panY: panRef.current.y,
      zoom: zoomRef.current,
    };
  };

  const place = (kind: Kind, icId: string | undefined, x: number, y: number) => {
    const ghost = geometry({ id: '_', kind, x: 0, y: 0, icId }, apiRef.current.doc.library);
    const comp = {
      id: uid('u'),
      kind,
      x: snap(x - ghost.w / 2),
      y: snap(y - ghost.h / 2),
      icId,
      ...(kind === 'clock' ? { hz: 1 } : {}),
      ...(kind === 'toggle' ? { on: false } : {}),
      ...(kind === 'key' ? { keyCode: 'Space' } : {}),
      ...(kind === 'screen' ? { resolution: 16, doubleBuffer: false } : {}),
      ...(kind === 'sound' ? { soundMode: 'synth' as const } : {}),
      ...(isGate(kind) && kind !== 'not' ? { inputCount: 2 } : {}),
    };
    const current = apiRef.current;
    const top = current.doc.view[current.doc.view.length - 1];
    const before =
      top?.kind === 'chip' ? (current.doc.library.find((chip) => chip.id === top.icId)?.pins.length ?? 0) : 0;
    const next = placePart(current.doc, comp);
    const after = top?.kind === 'chip' ? (next.library.find((chip) => chip.id === top.icId)?.pins.length ?? 0) : 0;
    const added = after - before;
    current.commit(next);
    current.setSelection([comp.id], []);
    current.setStatus(
      added === 0
        ? 'Placed component.'
        : kind === 'toggle'
          ? 'Placed component and added an input pin.'
          : added === 1
            ? 'Placed component and added an output pin.'
            : `Placed component and added ${added} output pins.`,
    );
  };

  const placeRef = useRef(place);
  placeRef.current = place;
  useEffect(() => subscribeNoteTool(() => setNoteArmed(isNoteToolArmed())), []);

  const moveOrigins = (board: Circuit, ids: readonly string[]) => {
    const expanded = expandNoteDrag(board, apiRef.current.doc.library, ids);
    const origins = new Map<string, { x: number; y: number }>();
    for (const comp of board.components) {
      if (expanded.includes(comp.id)) origins.set(comp.id, { x: comp.x, y: comp.y });
    }
    return origins;
  };

  const finishNote = (x0: number, y0: number, x1: number, y1: number) => {
    setMarquee(null);
    const left = snap(Math.min(x0, x1));
    const top = snap(Math.min(y0, y1));
    const w = snap(Math.abs(x1 - x0));
    const h = snap(Math.abs(y1 - y0));
    if (w < 80 || h < 64) {
      apiRef.current.setStatus('Drag a larger box. A note needs room for its title.');
      return;
    }
    const comp: Comp = {
      id: uid('n'),
      kind: 'note',
      x: left,
      y: top,
      w,
      h,
      label: 'Note',
      color: 'amber',
    };
    const current = apiRef.current;
    current.commit(placeNote(current.doc, comp));
    current.setSelection([comp.id], []);
    current.setStatus('Note added. Drag it to move everything inside. Click Note again when you are done.');
  };

  useEffect(() => {
    setPlaceHandler((part) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const rect = canvas.getBoundingClientRect();
      placeRef.current(
        part.kind,
        part.icId,
        (rect.width / 2 - panRef.current.x) / zoomRef.current,
        (rect.height / 2 - panRef.current.y) / zoomRef.current,
      );
    });
    return () => setPlaceHandler(null);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      const rect = canvas.getBoundingClientRect();
      setSize({ w: rect.width, h: rect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const media = window.matchMedia('(pointer: coarse)');
    const onChange = () => setCoarse(media.matches);
    media.addEventListener('change', onChange);
    return () => {
      media.removeEventListener('change', onChange);
      clearLong();
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let mode: 'none' | 'pan' | 'pinch' = 'none';
    let origin = { x: 0, y: 0, panX: 0, panY: 0 };
    let pinch: PinchStart | null = null;
    let view = { panX: panRef.current.x, panY: panRef.current.y, zoom: zoomRef.current };

    const point = (touch: Touch) => {
      const rect = canvas.getBoundingClientRect();
      return { x: touch.clientX - rect.left, y: touch.clientY - rect.top };
    };
    const endLong = () => {
      if (longRef.current === null) return;
      window.clearTimeout(longRef.current);
      longRef.current = null;
      longAt.current = null;
    };
    const onStart = (event: TouchEvent) => {
      if (event.touches.length >= 2) event.preventDefault();
      if (mode === 'none') {
        view = { panX: panRef.current.x, panY: panRef.current.y, zoom: zoomRef.current };
      }
      if (event.touches.length >= 2) {
        const a = point(event.touches[0]!);
        const b = point(event.touches[1]!);
        mode = 'pinch';
        pinch = {
          dist: Math.max(1, pointerDistance(a, b)),
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          panX: view.panX,
          panY: view.panY,
          zoom: view.zoom,
        };
        touchNavigated.current = true;
        touchChip.current = false;
        const drag = dragRef.current;
        dragRef.current = null;
        if (drag?.type === 'move') apiRef.current.endGesture();
        if (drag?.type === 'pending' && drag.button) apiRef.current.cancelPress(drag.compId);
        endLong();
        return;
      }
      const touch = event.touches[0];
      if (!touch) return;
      mode = 'pan';
      pinch = null;
      origin = { x: touch.clientX, y: touch.clientY, panX: view.panX, panY: view.panY };
      // A missed touchend used to leave the previous drag owning the board.
      if (touchOpen.current) endTouchRef.current(touch.clientX, touch.clientY, true);
      beginTouchRef.current(touch);
    };
    const onMove = (event: TouchEvent) => {
      if (touchGesture(event.touches.length, 0) === 'zoom' && pinch && event.touches.length >= 2) {
        event.preventDefault();
        const a = point(event.touches[0]!);
        const b = point(event.touches[1]!);
        const next = pinchTransform(pinch, (a.x + b.x) / 2, (a.y + b.y) / 2, Math.max(1, pointerDistance(a, b)));
        view = { panX: next.panX, panY: next.panY, zoom: next.zoom };
        setPan({ x: next.panX, y: next.panY });
        setZoom(next.zoom);
        touchNavigated.current = true;
        endLong();
        return;
      }
      const touch = event.touches[0];
      if (mode !== 'pan' || !touch) return;
      if (touchChip.current) {
        event.preventDefault();
        dragTouchRef.current(touch.clientX, touch.clientY);
        return;
      }
      const moved = Math.hypot(touch.clientX - origin.x, touch.clientY - origin.y);
      if (touchGesture(1, moved) !== 'pan') return;
      event.preventDefault();
      touchNavigated.current = true;
      endLong();
      view = { ...view, panX: origin.panX + (touch.clientX - origin.x), panY: origin.panY + (touch.clientY - origin.y) };
      setPan({ x: view.panX, y: view.panY });
    };
    const onEnd = (event: TouchEvent) => {
      if (event.touches.length >= 2) {
        const a = point(event.touches[0]!);
        const b = point(event.touches[1]!);
        mode = 'pinch';
        pinch = {
          dist: Math.max(1, pointerDistance(a, b)),
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          panX: view.panX,
          panY: view.panY,
          zoom: view.zoom,
        };
        return;
      }
      const touch = event.touches[0];
      if (touch) {
        mode = 'pan';
        pinch = null;
        origin = { x: touch.clientX, y: touch.clientY, panX: view.panX, panY: view.panY };
        return;
      }
      mode = 'none';
      pinch = null;
      const lifted = event.changedTouches[0];
      endTouchRef.current(lifted?.clientX ?? 0, lifted?.clientY ?? 0, event.type === 'touchcancel');
    };
    const blockGesture = (event: Event) => event.preventDefault();
    canvas.addEventListener('touchstart', onStart, { passive: false });
    canvas.addEventListener('touchmove', onMove, { passive: false });
    canvas.addEventListener('touchend', onEnd);
    canvas.addEventListener('touchcancel', onEnd);
    canvas.addEventListener('gesturestart', blockGesture);
    canvas.addEventListener('gesturechange', blockGesture);
    return () => {
      canvas.removeEventListener('touchstart', onStart);
      canvas.removeEventListener('touchmove', onMove);
      canvas.removeEventListener('touchend', onEnd);
      canvas.removeEventListener('touchcancel', onEnd);
      canvas.removeEventListener('gesturestart', blockGesture);
      canvas.removeEventListener('gesturechange', blockGesture);
    };
  }, []);

  const fittedToken = useRef(0);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w < 10 || size.h < 10) return;
    if (fittedToken.current === api.fitToken) return;
    fittedToken.current = api.fitToken;
    const rect = canvas.getBoundingClientRect();
    const next = fitTransform(currentCircuit(api.doc), api.doc.library, rect.width, rect.height);
    setPan({ x: next.panX, y: next.panY });
    setZoom(next.zoom);
  }, [api.fitToken, api.doc, size.w, size.h]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = canvas.getBoundingClientRect();
      const sx = event.clientX - rect.left;
      const sy = event.clientY - rect.top;
      if (event.ctrlKey || event.metaKey) {
        const worldX = (sx - panRef.current.x) / zoomRef.current;
        const worldY = (sy - panRef.current.y) / zoomRef.current;
        const factor = event.deltaY < 0 ? 1.08 : 1 / 1.08;
        const nextZoom = Math.min(2.6, Math.max(0.25, zoomRef.current * factor));
        setZoom(nextZoom);
        setPan({ x: sx - worldX * nextZoom, y: sy - worldY * nextZoom });
      } else {
        setPan({ x: panRef.current.x - event.deltaX, y: panRef.current.y - event.deltaY });
      }
    };
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => canvas.removeEventListener('wheel', onWheel);
  }, []);

  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      const target = event.target;
      if (target instanceof HTMLElement && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      if (event.code === 'Space') {
        if (target instanceof HTMLElement && (target.tagName === 'BUTTON' || target.tagName === 'A')) return;
        const board = currentCircuit(apiRef.current.doc);
        const spaceBound = board.components.some((comp) => comp.kind === 'key' && (comp.keyCode || 'Space') === 'Space');
        if (spaceBound) return;
        event.preventDefault();
        spaceRef.current = true;
      }
      if (event.key === 'Escape') {
        setNoteToolArmed(false);
        setWireFrom(null);
        setMarquee(null);
        setRibbonPull(false);
        ribbonOutRef.current = [];
        ribbonInRef.current = [];
        setRibbonOut([]);
        setRibbonIn([]);
        if (dragRef.current?.type === 'ribbon' || dragRef.current?.type === 'note') dragRef.current = null;
      }
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === 'Space') spaceRef.current = false;
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  const markedPins = new Set<string>();
  for (const pin of ribbonOut) markedPins.add(`${pin.compId}:${pin.pinId}`);
  for (const pin of ribbonIn) markedPins.add(`${pin.compId}:${pin.pinId}`);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || size.w < 2 || size.h < 2) return;
    const dpr = window.devicePixelRatio || 1;
    const nextW = Math.floor(size.w * dpr);
    const nextH = Math.floor(size.h * dpr);
    if (canvas.width !== nextW || canvas.height !== nextH) {
      canvas.width = nextW;
      canvas.height = nextH;
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const from = wireFrom
      ? circuit.components.find((comp) => comp.id === wireFrom.compId)
      : undefined;
    const fromPin = from ? geometry(from, api.doc.library).pins.find((pin) => pin.id === wireFrom?.pinId) : undefined;
    let ribbonPreview: RibbonPreview | null = null;
    if (ribbonPull && cursorWorld && ribbonOut.length >= 2) {
      const sources = worldPins(circuit, api.doc.library, byTop(ribbonOut));
      let targets: { x: number; y: number }[] = [];
      const hoverPin = hover?.pinId;
      const comp = hoverPin ? circuit.components.find((item) => item.id === hover.compId) : undefined;
      const dropped = comp ? geometry(comp, api.doc.library).pins.find((pin) => pin.id === hoverPin) : undefined;
      if (comp && dropped?.dir === 'in' && hoverPin) {
        const inputs = geometry(comp, api.doc.library).pins
          .filter((pin) => pin.dir === 'in')
          .map((pin) => ({ compId: comp.id, pinId: pin.id, y: comp.y + pin.y }));
        const grouped =
          ribbonIn.length >= 2 && ribbonIn.every((pin) => pin.compId === comp.id) && ribbonIn.some((pin) => pin.pinId === hoverPin)
            ? ribbonIn
            : null;
        const choice = chooseInputs(ribbonOut.length, hoverPin, grouped, inputs);
        if ('pins' in choice) targets = worldPins(circuit, api.doc.library, choice.pins);
      }
      if (sources.length >= 2) ribbonPreview = { sources, targets, x: cursorWorld.x, y: cursorWorld.y };
    }
    renderScene(
      ctx,
      size.w,
      size.h,
      dpr,
      circuit,
      api.doc.library,
      api.values,
      { panX: pan.x, panY: pan.y, zoom },
      selectedCompSet,
      selectedWireSet,
      api.held,
      hover,
      pinFocus,
      from && fromPin && cursorWorld
        ? {
            x1: from.x + fromPin.x,
            y1: from.y + fromPin.y,
            side: pinSide(fromPin),
            x2: cursorWorld.x,
            y2: cursorWorld.y,
          }
        : null,
      marquee,
      coarse,
      markedPins,
      ribbonPreview,
    );
  });

  const clearRibbons = () => {
    ribbonOutRef.current = [];
    ribbonInRef.current = [];
    setRibbonOut([]);
    setRibbonIn([]);
    setRibbonPull(false);
  };

  const pinAt = (compId: string, pinId: string) => {
    const board = currentCircuit(api.doc);
    const comp = board.components.find((item) => item.id === compId);
    if (!comp) return null;
    const pin = geometry(comp, api.doc.library).pins.find((item) => item.id === pinId);
    if (!pin) return null;
    return { compId, pinId, y: comp.y + pin.y, dir: pin.dir };
  };

  const shiftPin = (compId: string, pinId: string) => {
    const info = pinAt(compId, pinId);
    if (!info) return;
    setWireFrom(null);
    const pin = { compId, pinId, y: info.y };
    if (info.dir === 'out') {
      const next = togglePin(ribbonOutRef.current, pin);
      ribbonOutRef.current = next;
      setRibbonOut(next);
      api.setStatus(
        next.length >= 2
          ? `Ribbon: ${next.length} output pins. Drag one of them onto ${next.length} inputs, top to bottom.`
          : 'Shift-click more output pins to build a ribbon.',
      );
      return;
    }
    const next = togglePin(ribbonInRef.current, pin);
    ribbonInRef.current = next;
    setRibbonIn(next);
    api.setStatus(
      next.length >= 2
        ? `Ribbon: ${next.length} input pins. Drag a matching output bundle onto them.`
        : 'Shift-click more input pins to build a ribbon.',
    );
  };

  const connectRibbon = (drop: { compId: string; pinId: string }, sourcePins: readonly RibbonPin[]) => {
    const current = apiRef.current;
    const board = currentCircuit(current.doc);
    const sources = byTop(
      sourcePins.flatMap((pin) => {
        const owner = board.components.find((item) => item.id === pin.compId);
        if (!owner) return [];
        const spec = geometry(owner, current.doc.library).pins.find((item) => item.id === pin.pinId);
        if (!spec || spec.dir !== 'out') return [];
        return [{ compId: pin.compId, pinId: pin.pinId, y: owner.y + spec.y }];
      }),
    );
    const comp = board.components.find((item) => item.id === drop.compId);
    if (!comp || sources.length < 2) return;
    const droppedSpec = geometry(comp, current.doc.library).pins.find((pin) => pin.id === drop.pinId);
    if (!droppedSpec || droppedSpec.dir !== 'in') {
      current.setStatus('Drop the ribbon on an input pin.');
      return;
    }
    const inputs = geometry(comp, current.doc.library).pins
      .filter((pin) => pin.dir === 'in')
      .map((pin) => ({ compId: drop.compId, pinId: pin.id, y: comp.y + pin.y }));
    const grouped =
      ribbonInRef.current.length >= 2 &&
      ribbonInRef.current.every((pin) => pin.compId === drop.compId) &&
      ribbonInRef.current.some((pin) => pin.pinId === drop.pinId)
        ? ribbonInRef.current
        : null;
    const choice = chooseInputs(sources.length, drop.pinId, grouped, inputs);
    if ('message' in choice) {
      current.setStatus(choice.message);
      return;
    }
    const result = addRibbon(
      board,
      sources.map((pin) => ({ compId: pin.compId, pinId: pin.pinId })),
      choice.pins.map((pin) => ({ compId: pin.compId, pinId: pin.pinId })),
    );
    if (result.added === 0) {
      current.setStatus('Those pins are already connected.');
      return;
    }
    current.commit(mapCircuit(current.doc, () => result.circuit));
    clearRibbons();
    setWireFrom(null);
    current.setStatus(`Ribbon cable connected ${result.added} pins.`);
  };

  const finishPin = (compId: string, pinId: string) => {
    clearRibbons();
    if (!wireFrom) {
      setWireFrom({ compId, pinId });
      api.setStatus('Click another pin to connect. Esc cancels.');
      return;
    }
    if (wireFrom.compId === compId && wireFrom.pinId === pinId) {
      setWireFrom(null);
      return;
    }
    api.commit(mapCircuit(api.doc, (board) => addWire(board, wireFrom, { compId, pinId })));
    setWireFrom(null);
    api.setStatus('Connected.');
  };

  const finishTouchTap = (tap: TouchTap, x: number, y: number) => {
    if (touchTap.current !== tap) return;
    touchTap.current = null;
    if (suppressClick.current || touchNavigated.current) return;
    if (Math.hypot(x - tap.sx, y - tap.sy) >= 8) return;
    if (tap.pin) {
      finishPin(tap.pin.compId, tap.pin.pinId);
      return;
    }
    if (tap.wireId) {
      api.setSelection(
        tap.shift ? api.selectedComps : [],
        wireSelection(currentCircuit(api.doc).wires, tap.wireId, tap.shift, api.selectedWires),
      );
      return;
    }
    if (!tap.compId) {
      setWireFrom(null);
      if (!tap.shift) api.setSelection([], []);
      return;
    }
    const comp = circuit.components.find((item) => item.id === tap.compId);
    if (!comp) return;
    if (tap.shift) {
      const has = api.selectedComps.includes(comp.id);
      api.setSelection(has ? api.selectedComps.filter((id) => id !== comp.id) : [...api.selectedComps, comp.id], []);
      return;
    }
    api.setSelection([comp.id], []);
    if (comp.kind === 'toggle') {
      api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { on: !comp.on })));
    }
    if (comp.kind === 'button') {
      api.pressButton(comp.id);
      api.releaseButton(comp.id);
    }
    const now = performance.now();
    if (comp.kind === 'ic' && comp.icId && lastClick.current?.id === comp.id && now - lastClick.current.t < 400) {
      const chip = api.doc.library.find((item) => item.id === comp.icId);
      api.preview(enterChip(api.doc, comp.icId));
      api.setStatus(chip ? `Editing ${chip.name}. Changes apply to every instance.` : 'Editing chip.');
      api.setSelection([], []);
    }
    lastClick.current = { id: comp.id, t: now };
  };
  finishTouchTapRef.current = finishTouchTap;

  const beginTouch = (touch: Touch) => {
    touchOpen.current = true;
    touchNavigated.current = false;
    suppressClick.current = false;
    setMenu(null);
    if (noteArmedRef.current) {
      const world = toWorld(touch.clientX, touch.clientY);
      touchChip.current = true;
      touchTap.current = null;
      dragRef.current = {
        type: 'note',
        pointerId: touch.identifier,
        x0: world.x,
        y0: world.y,
        x1: world.x,
        y1: world.y,
      };
      setMarquee({ x0: world.x, y0: world.y, x1: world.x, y1: world.y });
      return;
    }
    const doc = api.doc;
    const board = currentCircuit(doc);
    const world = toWorld(touch.clientX, touch.clientY);
    const body = hitBody(board, doc.library, world.x, world.y);
    const pinHit = hitPin(board, doc.library, world.x, world.y, zoomRef.current, pinSlop());
    const pin = pinHit && (!body || pinHit.compId === body.id) ? pinHit : null;
    const part = body ?? (pin ? board.components.find((item) => item.id === pin.compId) ?? null : null);
    const wireId = part ? null : hitWire(board, doc.library, world.x, world.y, zoomRef.current, pinSlop());
    touchChip.current = !!part;
    if (part && !api.selectedComps.includes(part.id)) api.setSelection([part.id], []);
    dragRef.current = part
      ? {
          type: 'pending',
          pointerId: touch.identifier,
          sx: touch.clientX,
          sy: touch.clientY,
          wx: world.x,
          wy: world.y,
          compId: part.id,
          shift: false,
          button: false,
        }
      : null;
    touchTap.current = {
      pointerId: touch.identifier,
      sx: touch.clientX,
      sy: touch.clientY,
      shift: false,
      pin,
      compId: part?.id ?? null,
      button: part?.kind === 'button',
      wireId,
    };
    longAt.current = { x: touch.clientX, y: touch.clientY };
    longRef.current = window.setTimeout(() => {
      longRef.current = null;
      suppressClick.current = true;
      touchTap.current = null;
      const pendingDrag = dragRef.current;
      dragRef.current = null;
      touchChip.current = false;
      if (pendingDrag?.type === 'move') apiRef.current.endGesture();
      setMarquee(null);
      setWireFrom(null);
      if (part) apiRef.current.setSelection([part.id], []);
      else if (wireId) apiRef.current.setSelection([], [wireId]);
      setMenu({
        x: Math.max(8, Math.min(touch.clientX, window.innerWidth - 168)),
        y: Math.max(8, Math.min(touch.clientY, window.innerHeight - 108)),
      });
      navigator.vibrate?.(12);
    }, 550);
  };
  beginTouchRef.current = beginTouch;

  const endTouch = (x: number, y: number, cancel: boolean) => {
    if (!touchOpen.current) return;
    touchOpen.current = false;
    clearLong();
    const drag = dragRef.current;
    dragRef.current = null;
    touchChip.current = false;
    if (drag?.type === 'note') {
      setMarquee(null);
      if (!cancel) finishNote(drag.x0, drag.y0, drag.x1, drag.y1);
      touchTap.current = null;
      return;
    }
    if (drag?.type === 'move') api.endGesture();
    if (cancel || suppressClick.current) {
      suppressClick.current = false;
      touchTap.current = null;
      return;
    }
    const tap = touchTap.current;
    if (tap) finishTouchTap(tap, x, y);
  };
  endTouchRef.current = endTouch;

  const dragTouch = (clientX: number, clientY: number) => {
    let drag = dragRef.current;
    if (drag?.type === 'note') {
      const world = toWorld(clientX, clientY);
      const next = { x0: drag.x0, y0: drag.y0, x1: world.x, y1: world.y };
      dragRef.current = { ...drag, x1: world.x, y1: world.y };
      setMarquee(next);
      touchNavigated.current = true;
      return;
    }
    if (!drag || (drag.type !== 'pending' && drag.type !== 'move')) return;
    if (drag.type === 'pending') {
      if (Math.hypot(clientX - drag.sx, clientY - drag.sy) < 4) return;
      let ids = api.selectedComps;
      if (!ids.includes(drag.compId)) ids = [drag.compId];
      api.setSelection(ids, []);
      const board = currentCircuit(api.doc);
      const origins = moveOrigins(board, ids);
      api.beginGesture();
      touchNavigated.current = true;
      clearLong();
      drag = { type: 'move', pointerId: drag.pointerId, wx: drag.wx, wy: drag.wy, ids, origins };
      dragRef.current = drag;
    }
    const world = toWorld(clientX, clientY);
    const dx = Math.round((world.x - drag.wx) / GRID) * GRID;
    const dy = Math.round((world.y - drag.wy) / GRID) * GRID;
    api.preview(
      mapCircuit(api.doc, (board) => ({
        ...board,
        components: board.components.map((comp) => {
          const origin = drag.origins.get(comp.id);
          return origin ? { ...comp, x: origin.x + dx, y: origin.y + dy } : comp;
        }),
      })),
    );
  };
  dragTouchRef.current = dragTouch;

  return (
    <div className="canvas-wrap">
      <canvas
      ref={canvasRef}
      className="circuit-canvas"
      onContextMenu={(event) => event.preventDefault()}
      onDragOver={(event) => {
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
      }}
      onDrop={(event) => {
        event.preventDefault();
        const raw = event.dataTransfer.getData('application/x-logicsim');
        if (!raw) return;
        try {
          const part = JSON.parse(raw) as PartRequest;
          const world = toWorld(event.clientX, event.clientY);
          place(part.kind, part.icId, world.x, world.y);
        } catch {
          api.setStatus('Could not drop that component.');
        }
      }}
      onPointerDown={(event) => {
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (event.pointerType === 'touch') return;
        canvas.setPointerCapture(event.pointerId);
        rememberPointer(event);
        if (pointers.current.size >= 2) {
          beginPinch();
          return;
        }
        const world = toWorld(event.clientX, event.clientY);
        if (event.button === 1 || event.button === 2 || spaceRef.current) {
          dragRef.current = {
            type: 'pan',
            pointerId: event.pointerId,
            sx: event.clientX,
            sy: event.clientY,
            panX: pan.x,
            panY: pan.y,
          };
          return;
        }
        if (event.button !== 0) return;
        if (noteArmedRef.current) {
          setWireFrom(null);
          dragRef.current = {
            type: 'note',
            pointerId: event.pointerId,
            x0: world.x,
            y0: world.y,
            x1: world.x,
            y1: world.y,
          };
          setMarquee({ x0: world.x, y0: world.y, x1: world.x, y1: world.y });
          return;
        }
        const pin = hitPin(circuit, api.doc.library, world.x, world.y, zoom, pinSlop());
        if (pin) {
          const outputs = ribbonOutRef.current.length >= 2 ? ribbonOutRef.current : ribbonOut;
          if (pinGesture(pin.compId, pin.pinId, outputs) === 'ribbon') {
            ribbonOutRef.current = outputs;
            setRibbonOut(outputs);
            setWireFrom(null);
            dragRef.current = {
              type: 'ribbon',
              pointerId: event.pointerId,
              sx: event.clientX,
              sy: event.clientY,
              compId: pin.compId,
              pinId: pin.pinId,
              sources: outputs.slice(),
            };
            return;
          }
          dragRef.current = {
            type: 'pin',
            pointerId: event.pointerId,
            sx: event.clientX,
            sy: event.clientY,
            compId: pin.compId,
            pinId: pin.pinId,
          };
          return;
        }
        const body = hitBody(circuit, api.doc.library, world.x, world.y);
        if (body) {
          if (!event.shiftKey && !api.selectedComps.includes(body.id)) {
            api.setSelection([body.id], []);
          }
          if (body.kind === 'button' && !event.shiftKey) api.pressButton(body.id);
          dragRef.current = {
            type: 'pending',
            pointerId: event.pointerId,
            sx: event.clientX,
            sy: event.clientY,
            wx: world.x,
            wy: world.y,
            compId: body.id,
            shift: event.shiftKey,
            button: body.kind === 'button',
          };
          return;
        }
        const wireId = hitWire(circuit, api.doc.library, world.x, world.y, zoom, pinSlop());
        if (wireId) {
          dragRef.current = {
            type: 'wire',
            pointerId: event.pointerId,
            sx: event.clientX,
            sy: event.clientY,
            wireId,
            shift: event.shiftKey,
          };
          return;
        }
        setWireFrom(null);
        if (!event.shiftKey) clearRibbons();
        const base = event.shiftKey ? api.selectedComps : [];
        if (!event.shiftKey) api.setSelection([], []);
        dragRef.current = {
          type: 'marquee',
          pointerId: event.pointerId,
          x0: world.x,
          y0: world.y,
          x1: world.x,
          y1: world.y,
          base,
        };
        setMarquee({ x0: world.x, y0: world.y, x1: world.x, y1: world.y });
      }}
      onPointerMove={(event) => {
        if (event.pointerType === 'touch') {
          if (longRef.current !== null && longAt.current && Math.hypot(event.clientX - longAt.current.x, event.clientY - longAt.current.y) > 8) {
            clearLong();
          }
          return;
        }
        rememberPointer(event);
        if (pinchRef.current && pointers.current.size >= 2) {
          const pts = [...pointers.current.values()];
          const a = pts[0];
          const b = pts[1];
          if (a && b) {
            const next = pinchTransform(
              pinchRef.current,
              (a.x + b.x) / 2,
              (a.y + b.y) / 2,
              Math.max(1, pointerDistance(a, b)),
            );
            setPan({ x: next.panX, y: next.panY });
            setZoom(next.zoom);
          }
          return;
        }
        const world = toWorld(event.clientX, event.clientY);
        setCursorWorld(world);
        const dragEarly = dragRef.current;
        if (longRef.current !== null && longAt.current) {
          if (Math.hypot(event.clientX - longAt.current.x, event.clientY - longAt.current.y) > 8) clearLong();
        }
        if (dragEarly?.type === 'ribbon' && Math.hypot(event.clientX - dragEarly.sx, event.clientY - dragEarly.sy) >= 8) {
          setRibbonPull(true);
        } else if (dragEarly?.type === 'pin' && Math.hypot(event.clientX - dragEarly.sx, event.clientY - dragEarly.sy) >= 8) {
          setWireFrom({ compId: dragEarly.compId, pinId: dragEarly.pinId });
        }
        const pin = hitPin(circuit, api.doc.library, world.x, world.y, zoom, pinSlop());
        const body = pin ? null : hitBody(circuit, api.doc.library, world.x, world.y);
        if (pin) setHover({ compId: pin.compId, pinId: pin.pinId });
        else setHover(body ? { compId: body.id } : null);
        const canvas = canvasRef.current;
        if (canvas) {
          const dragType = dragRef.current?.type;
          canvas.style.cursor =
            noteArmedRef.current || dragType === 'note'
              ? 'crosshair'
              : spaceRef.current || dragType === 'pan'
                ? 'grab'
                : pin
                  ? 'crosshair'
                  : body || dragType === 'move'
                    ? 'grab'
                    : 'default';
        }
        const drag = dragRef.current;
        if (!drag || drag.pointerId !== event.pointerId) return;
        if (drag.type === 'pan') {
          setPan({
            x: drag.panX + (event.clientX - drag.sx),
            y: drag.panY + (event.clientY - drag.sy),
          });
          return;
        }
        if (drag.type === 'pending') {
          if (Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy) < 4) return;
          if (drag.button) api.cancelPress(drag.compId);
          let ids = api.selectedComps;
          if (drag.shift) {
            if (!ids.includes(drag.compId)) ids = [...ids, drag.compId];
          } else if (!ids.includes(drag.compId)) ids = [drag.compId];
          api.setSelection(ids, []);
          const board = currentCircuit(api.doc);
          const origins = moveOrigins(board, ids);
          api.beginGesture();
          touchNavigated.current = true;
          clearLong();
          dragRef.current = { type: 'move', pointerId: drag.pointerId, wx: drag.wx, wy: drag.wy, ids, origins };
          return;
        }
        if (drag.type === 'move') {
          const dx = Math.round((world.x - drag.wx) / GRID) * GRID;
          const dy = Math.round((world.y - drag.wy) / GRID) * GRID;
          api.preview(
            mapCircuit(api.doc, (board) => ({
              ...board,
              components: board.components.map((comp) => {
                const origin = drag.origins.get(comp.id);
                return origin ? { ...comp, x: origin.x + dx, y: origin.y + dy } : comp;
              }),
            })),
          );
          return;
        }
        if (drag.type === 'note') {
          const next = { x0: drag.x0, y0: drag.y0, x1: world.x, y1: world.y };
          dragRef.current = { ...drag, x1: world.x, y1: world.y };
          setMarquee(next);
          return;
        }
        if (drag.type === 'marquee') {
          const next = { x0: drag.x0, y0: drag.y0, x1: world.x, y1: world.y };
          dragRef.current = { ...drag, x1: world.x, y1: world.y };
          setMarquee(next);
          const ids = circuit.components
            .filter((comp) => bodyIntersects(comp, api.doc.library, next.x0, next.y0, next.x1, next.y1))
            .map((comp) => comp.id);
          const merged = [...new Set([...drag.base, ...ids])];
          api.setSelection(merged, []);
        }
      }}
      onPointerUp={(event) => {
        const canvas = canvasRef.current;
        pointers.current.delete(event.pointerId);
        if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        if (event.pointerType === 'touch') {
          endTouch(event.clientX, event.clientY, false);
          return;
        }
        if (pinchRef.current) {
          if (pointers.current.size < 2) pinchRef.current = null;
          clearLong();
          if (dragRef.current?.type === 'ribbon') setRibbonPull(false);
          dragRef.current = null;
          setMarquee(null);
          return;
        }
        if (suppressClick.current) {
          suppressClick.current = false;
          clearLong();
          if (dragRef.current?.type === 'ribbon') setRibbonPull(false);
          dragRef.current = null;
          setMarquee(null);
          return;
        }
        clearLong();
        const drag = dragRef.current;
        dragRef.current = null;
        setMarquee(null);
        if (!drag || drag.pointerId !== event.pointerId) {
          if (drag?.type === 'ribbon') setRibbonPull(false);
          return;
        }
        const moved = 'sx' in drag
          ? Math.hypot(event.clientX - drag.sx, event.clientY - drag.sy)
          : drag.type === 'marquee'
            ? Math.hypot(toWorld(event.clientX, event.clientY).x - drag.x0, toWorld(event.clientX, event.clientY).y - drag.y0) * zoomRef.current
            : 0;
        if (drag.type === 'note') {
          finishNote(drag.x0, drag.y0, drag.x1, drag.y1);
          return;
        }
        if (drag.type === 'marquee' && moved < 8) {
          api.setSelection(drag.base, []);
          return;
        }
        if (drag.type === 'move') {
          api.endGesture();
          return;
        }
        if (drag.type === 'ribbon') {
          setRibbonPull(false);
          const count = drag.sources.length;
          const hint = `Ribbon: ${count} output pins. Drag one of them onto ${count} inputs, top to bottom.`;
          if (moved < 8) {
            if (event.shiftKey) shiftPin(drag.compId, drag.pinId);
            else apiRef.current.setStatus(hint);
            return;
          }
          const dropped = toWorld(event.clientX, event.clientY);
          const target = hitPin(
            currentCircuit(apiRef.current.doc),
            apiRef.current.doc.library,
            dropped.x,
            dropped.y,
            zoomRef.current,
            pinSlop(),
          );
          setWireFrom(null);
          if (target && (target.compId !== drag.compId || target.pinId !== drag.pinId)) connectRibbon(target, drag.sources);
          else apiRef.current.setStatus(hint);
          return;
        }
        if (drag.type === 'pin') {
          if (moved < 8) {
            if (event.shiftKey) {
              shiftPin(drag.compId, drag.pinId);
              return;
            }
            clearRibbons();
            finishPin(drag.compId, drag.pinId);
            return;
          }
          const dropped = toWorld(event.clientX, event.clientY);
          const target = hitPin(
            currentCircuit(apiRef.current.doc),
            apiRef.current.doc.library,
            dropped.x,
            dropped.y,
            zoomRef.current,
            pinSlop(),
          );
          setWireFrom(null);
          if (target && (target.compId !== drag.compId || target.pinId !== drag.pinId)) {
            apiRef.current.commit(
              mapCircuit(apiRef.current.doc, (board) => addWire(board, { compId: drag.compId, pinId: drag.pinId }, target)),
            );
            apiRef.current.setStatus('Connected.');
          }
          return;
        }
        if (drag.type === 'wire') {
          if (moved < 5) {
            api.setSelection(
              drag.shift ? api.selectedComps : [],
              wireSelection(currentCircuit(api.doc).wires, drag.wireId, drag.shift, api.selectedWires),
            );
          }
          return;
        }
        if (drag.type !== 'pending' || moved >= 5) {
          if (drag.type === 'pending' && drag.button) api.releaseButton(drag.compId);
          return;
        }
        const comp = circuit.components.find((item) => item.id === drag.compId);
        if (!comp) return;
        if (drag.shift) {
          const has = api.selectedComps.includes(comp.id);
          api.setSelection(
            has ? api.selectedComps.filter((id) => id !== comp.id) : [...api.selectedComps, comp.id],
            [],
          );
          if (drag.button) api.releaseButton(comp.id);
          return;
        }
        api.setSelection([comp.id], []);
        if (comp.kind === 'toggle') {
          api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { on: !comp.on })));
        }
        if (comp.kind === 'button') api.releaseButton(comp.id);
        const now = performance.now();
        if (
          comp.kind === 'ic' &&
          comp.icId &&
          lastClick.current?.id === comp.id &&
          now - lastClick.current.t < 400
        ) {
          const chip = api.doc.library.find((item) => item.id === comp.icId);
          api.preview(enterChip(api.doc, comp.icId));
          api.setStatus(chip ? `Editing ${chip.name}. Changes apply to every instance.` : 'Editing chip.');
          api.setSelection([], []);
        }
        lastClick.current = { id: comp.id, t: now };
      }}
      onPointerCancel={(event) => {
        const canvas = canvasRef.current;
        pointers.current.delete(event.pointerId);
        if (event.pointerType === 'touch') {
          // iOS cancels the pointer while the finger is still down. touchend releases the drag.
          return;
        }
        if (pointers.current.size < 2) pinchRef.current = null;
        clearLong();
        if (canvas?.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
        const drag = dragRef.current;
        dragRef.current = null;
        setMarquee(null);
        if (drag?.type === 'ribbon') setRibbonPull(false);
        if (drag?.type === 'move') api.endGesture();
        if (drag?.type === 'pending' && drag.button) api.releaseButton(drag.compId);
      }}
    />
      <ScreenLayer
        circuit={circuit}
        library={api.doc.library}
        pan={pan}
        zoom={zoom}
        scope={scopeOf(api.doc)}
        screenRev={api.screenRev}
        readScreen={api.readScreen}
      />
      {circuit.components.length === 0 && (
        <div className="empty-hint">
          <span className="desktop-only">Drag a component from the palette, or load the demo board.</span>
          <span className="phone-only">Open Parts and tap a component, or use Menu and load the demo.</span>
        </div>
      )}
      <div className="zoom-bar">
        <button type="button" onClick={() => setZoom((value) => Math.max(0.25, value / 1.1))} aria-label="Zoom out">
          −
        </button>
        <span>{Math.round(zoom * 100)}%</span>
        <button type="button" onClick={() => setZoom((value) => Math.min(2.6, value * 1.1))} aria-label="Zoom in">
          +
        </button>
        <button
          type="button"
          onClick={() => {
            const canvas = canvasRef.current;
            if (!canvas) return;
            const rect = canvas.getBoundingClientRect();
            const next = fitTransform(circuit, api.doc.library, rect.width, rect.height);
            setPan({ x: next.panX, y: next.panY });
            setZoom(next.zoom);
          }}
        >
          Fit
        </button>
      </div>
      <TouchKeys />
      {menu && (
        <div className="canvas-menu" style={{ left: menu.x, top: menu.y }} role="menu">
          <button
            type="button"
            disabled={api.selectedComps.length === 0 && api.selectedWires.length === 0}
            onClick={() => {
              api.deleteSelection();
              setMenu(null);
            }}
          >
            Delete
          </button>
          <button type="button" onClick={() => setMenu(null)}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}
