import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { buildDemo, primeDemo } from '../model/demo.ts';
import { mergePack, resetPack } from '../model/library.ts';
import { buildPaddle } from '../model/paddle.ts';
import { clearFlipFlopState, evaluate, runFrame } from '../sim/engine.ts';
import { blankScreen, clearScreenBuffers, screenSize, type ScreenMap, type ScreenMem } from '../sim/screen.ts';
import type { SoundMap } from '../sim/sound.ts';
import { createSpeaker, type Speaker } from '../ui/audio.ts';
import { structuralHash } from '../sync/hash.ts';
import type { Bit, CustomIc, Doc, Memory } from '../types.ts';
import { STORAGE_KEY } from '../types.ts';
import { currentCircuit, deleteFromView, ensureView, scopeOf, viewKey } from './doc.ts';
import {
  adoptWorkspace,
  downloadJson,
  libraryFile,
  loadInitial,
  parseLibrary,
  parseWorkspace,
  restoreWorkspace,
  workspaceFile,
  type WorkspaceFile,
} from './persist.ts';

const ORIGIN_KEY = 'logicsim.origin.v1';

function readStarter(fresh: boolean): boolean {
  try {
    const saved = localStorage.getItem(ORIGIN_KEY);
    if (saved === 'user') return false;
    if (saved === 'starter') return true;
  } catch {
    return fresh;
  }
  return fresh;
}

interface Snapshot {
  library: CustomIc[];
  circuit: Doc['circuit'];
  memory: Memory;
  screens: ScreenMap;
}

interface Boot {
  doc: Doc;
  memory: Memory;
  screens: ScreenMap;
  values: Record<string, Bit>;
  fresh: boolean;
  keepStored: boolean;
  openedPaddle: boolean;
}

function boot(): Boot {
  const loaded = loadInitial();
  const result = evaluate(
    currentCircuit(loaded.doc),
    loaded.doc.library,
    loaded.memory,
    new Set(),
    scopeOf(loaded.doc),
    loaded.screens,
  );
  return {
    doc: loaded.doc,
    memory: loaded.memory,
    screens: loaded.screens,
    values: result.values,
    fresh: loaded.fresh,
    keepStored: loaded.keepStored,
    openedPaddle: loaded.openedPaddle,
  };
}

function signature(values: Readonly<Record<string, Bit>>): string {
  return Object.keys(values)
    .sort()
    .map((key) => `${key}:${values[key]}`)
    .join(';');
}

export interface WorkspaceApi {
  doc: Doc;
  values: Record<string, Bit>;
  running: boolean;
  oscillating: boolean;
  status: string;
  canUndo: boolean;
  canRedo: boolean;
  held: ReadonlySet<string>;
  selectedComps: string[];
  selectedWires: string[];
  fitToken: number;
  screenRev: number;
  setSelection: (comps: string[], wires: string[]) => void;
  setRunning: (running: boolean) => void;
  setStatus: (status: string) => void;
  undo: () => void;
  redo: () => void;
  commit: (doc: Doc) => void;
  beginGesture: () => void;
  preview: (doc: Doc) => void;
  endGesture: () => void;
  pressButton: (id: string) => void;
  releaseButton: (id: string) => void;
  cancelPress: (id: string) => void;
  loadDemo: () => void;
  loadPaddle: () => void;
  resetState: () => void;
  resetPackChips: () => void;
  exportWorkspace: () => void;
  exportLibrary: () => void;
  importText: (text: string) => void;
  deleteSelection: () => void;
  clearScreen: (id: string) => void;
  readScreen: (path: string) => ScreenMem | undefined;
  /** Speaker loudness from 0 to 1. This is not stored in the workspace. */
  volume: number;
  muted: boolean;
  setVolume: (volume: number) => void;
  setMuted: (muted: boolean) => void;
  /** True while this device is still showing the untouched first-visit demo. */
  starter: boolean;
  captureFile: () => WorkspaceFile;
  applyRemote: (payload: unknown) => boolean;
  recentlyActive: () => boolean;
}

const WorkspaceContext = createContext<WorkspaceApi | null>(null);

export function useWorkspace(): WorkspaceApi {
  const api = useContext(WorkspaceContext);
  if (!api) throw new Error('Workspace is missing');
  return api;
}

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const initial = useState(boot)[0];
  const [doc, setDoc] = useState(initial.doc);
  const [values, setValues] = useState(initial.values);
  const [running, setRunning] = useState(true);
  const [oscillating, setOscillating] = useState(false);
  const [status, setStatus] = useState(
    initial.fresh
      ? 'Demo board loaded. Hex reads 1E (20 + 10). Turn Sub on to see 0A.'
      : initial.openedPaddle
        ? 'Paddle loaded. ArrowUp and ArrowDown move it.'
        : 'Ready',
  );
  const [hist, setHist] = useState(0);
  const [held, setHeld] = useState<ReadonlySet<string>>(new Set());
  const [selectedComps, setSelectedComps] = useState<string[]>([]);
  const [selectedWires, setSelectedWires] = useState<string[]>([]);
  const selectedRef = useRef({ comps: selectedComps, wires: selectedWires });
  const choose = (comps: string[], wires: string[]) => {
    selectedRef.current = { comps, wires };
    setSelectedComps(comps);
    setSelectedWires(wires);
  };
  const [fitToken, setFitToken] = useState(1);
  const [screenRev, setScreenRev] = useState(0);
  const [volume, setVolumeState] = useState(0.4);
  const [muted, setMutedState] = useState(false);
  const starterAtBoot = readStarter(initial.fresh);
  const [starter, setStarter] = useState(starterAtBoot);
  const starterRef = useRef(starterAtBoot);
  const activityRef = useRef(0);
  const bootStructural = useRef(structuralHash(workspaceFile(initial.doc, initial.memory, initial.screens)));

  const docRef = useRef(doc);
  const keepStored = useRef(initial.keepStored);
  const bootDoc = initial.doc;
  const memRef = useRef<Memory>(initial.memory);
  const screensRef = useRef<ScreenMap>(initial.screens);
  const soundRef = useRef<SoundMap>(new Map());
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  const speakerRef = useRef<Speaker | null>(null);
  const past = useRef<Snapshot[]>([]);
  const future = useRef<Snapshot[]>([]);
  const gesture = useRef<Snapshot | null>(null);
  const runningRef = useRef(running);
  const heldRef = useRef<Set<string>>(new Set());
  const seenRef = useRef<Set<string>>(new Set());
  const armRef = useRef<Set<string>>(new Set());
  const sigRef = useRef(signature(initial.values));
  const oscRef = useRef(false);
  docRef.current = doc;
  runningRef.current = running;

  const dropStarter = () => {
    if (!starterRef.current) return;
    starterRef.current = false;
    setStarter(false);
    try {
      localStorage.setItem(ORIGIN_KEY, 'user');
    } catch {
      // The demo can still be edited. The next save records it as the user's board.
    }
  };

  const markActivity = () => {
    activityRef.current = Date.now();
  };

  const applyDoc = (next: Doc, refit: boolean) => {
    const safe = ensureView(next);
    const moved = viewKey(safe) !== viewKey(docRef.current);
    docRef.current = safe;
    setDoc(safe);
    if (refit || moved) setFitToken((token) => token + 1);
    if (moved) {
      choose([], []);
      if (heldRef.current.size > 0 || armRef.current.size > 0) {
        heldRef.current.clear();
        armRef.current.clear();
        setHeld(new Set());
      }
    }
  };

  const snapshot = (): Snapshot => ({
    library: structuredClone(docRef.current.library),
    circuit: structuredClone(docRef.current.circuit),
    memory: structuredClone(memRef.current),
    screens: structuredClone(screensRef.current),
  });

  const restore = (shot: Snapshot) => {
    memRef.current = structuredClone(shot.memory);
    screensRef.current = structuredClone(shot.screens);
    applyDoc({ ...docRef.current, library: shot.library, circuit: shot.circuit }, false);
    setScreenRev((n) => n + 1);
    setHist((n) => n + 1);
  };

  const commit = (next: Doc) => {
    markActivity();
    dropStarter();
    past.current.push(snapshot());
    if (past.current.length > 50) past.current.shift();
    future.current = [];
    gesture.current = null;
    applyDoc(next, false);
    setHist((n) => n + 1);
  };

  const beginGesture = () => {
    if (!gesture.current) gesture.current = snapshot();
  };

  const preview = (next: Doc) => {
    markActivity();
    const before = structuralHash(workspaceFile(docRef.current, memRef.current, screensRef.current));
    applyDoc(next, false);
    const after = structuralHash(workspaceFile(docRef.current, memRef.current, screensRef.current));
    if (before !== after) dropStarter();
  };

  const endGesture = () => {
    const before = gesture.current;
    gesture.current = null;
    if (!before) return;
    const same =
      JSON.stringify(before.library) === JSON.stringify(docRef.current.library) &&
      JSON.stringify(before.circuit) === JSON.stringify(docRef.current.circuit);
    if (same) return;
    past.current.push(before);
    if (past.current.length > 50) past.current.shift();
    future.current = [];
    setHist((n) => n + 1);
  };

  const undo = () => {
    const shot = past.current.pop();
    if (!shot) return;
    future.current.push(snapshot());
    restore(shot);
    setStatus('Undid');
  };

  const redo = () => {
    const shot = future.current.pop();
    if (!shot) return;
    past.current.push(snapshot());
    restore(shot);
    setStatus('Redid');
  };

  const pressButton = (id: string) => {
    markActivity();
    heldRef.current.add(id);
    setHeld(new Set(heldRef.current));
  };

  const releaseButton = (id: string) => {
    heldRef.current.delete(id);
    if (!seenRef.current.has(id)) armRef.current.add(id);
    else seenRef.current.delete(id);
    setHeld(new Set(heldRef.current));
  };

  const cancelPress = (id: string) => {
    heldRef.current.delete(id);
    armRef.current.delete(id);
    seenRef.current.add(id);
    setHeld(new Set(heldRef.current));
  };

  const loadDemo = () => {
    markActivity();
    dropStarter();
    const library = mergePack(docRef.current.library);
    const circuit = buildDemo(library);
    const memory = primeDemo(circuit, library);
    past.current.push(snapshot());
    future.current = [];
    memRef.current = memory;
    screensRef.current = {};
    applyDoc({ library, circuit, view: [{ kind: 'board' }] }, true);
    setScreenRev((n) => n + 1);
    choose([], []);
    setHist((n) => n + 1);
    setStatus('Demo loaded — hex display should read 1E. Undo restores the previous board.');
  };

  const loadPaddle = () => {
    markActivity();
    dropStarter();
    const library = mergePack(docRef.current.library);
    const circuit = buildPaddle(library);
    past.current.push(snapshot());
    future.current = [];
    memRef.current = {};
    screensRef.current = {};
    applyDoc({ library, circuit, view: [{ kind: 'board' }] }, true);
    setScreenRev((n) => n + 1);
    choose([], []);
    setHist((n) => n + 1);
    setStatus('Paddle loaded. ArrowUp and ArrowDown move it. Undo restores the previous board.');
  };

  const resetState = () => {
    markActivity();
    past.current.push(snapshot());
    future.current = [];
    clearFlipFlopState(memRef.current);
    try {
      const current = docRef.current;
      const result = evaluate(
        currentCircuit(current),
        current.library,
        memRef.current,
        new Set<string>([...heldRef.current, ...armRef.current]),
        scopeOf(current),
        screensRef.current,
      );
      sigRef.current = signature(result.values);
      setValues(result.values);
      if (result.oscillating !== oscRef.current) {
        oscRef.current = result.oscillating;
        setOscillating(result.oscillating);
      }
      if (result.screenChanged) setScreenRev((n) => n + 1);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Simulation error');
      return;
    }
    setHist((n) => n + 1);
    setStatus('Reset flip-flops, registers, and counters to 0.');
  };

  const resetPackChips = () => {
    markActivity();
    dropStarter();
    past.current.push(snapshot());
    future.current = [];
    applyDoc({ ...docRef.current, library: resetPack(docRef.current.library) }, false);
    setHist((n) => n + 1);
    setStatus("Restored Jonah's 8-Bit CPU Pack.");
  };

  const exportWorkspace = () => {
    downloadJson('logicsim-workspace.json', workspaceFile(docRef.current, memRef.current, screensRef.current));
    setStatus('Exported workspace.');
  };

  const exportLibrary = () => {
    downloadJson('logicsim-library.json', libraryFile(docRef.current.library));
    setStatus('Exported chip library.');
  };

  const importText = (text: string) => {
    markActivity();
    dropStarter();
    let parsed: unknown;
    try {
      parsed = JSON.parse(text);
    } catch {
      setStatus('That file is not valid JSON.');
      return;
    }
    const workspace = parseWorkspace(parsed);
    if (workspace) {
      const restored = restoreWorkspace(workspace);
      past.current.push(snapshot());
      future.current = [];
      memRef.current = restored.memory;
      screensRef.current = restored.screens;
      applyDoc(restored.doc, true);
      setScreenRev((n) => n + 1);
      choose([], []);
      setHist((n) => n + 1);
      setStatus('Imported workspace.');
      return;
    }
    const chips = parseLibrary(parsed);
    if (!chips) {
      setStatus('Unrecognized LogicSim file.');
      return;
    }
    const seen = new Set<string>();
    const library: CustomIc[] = [];
    const incoming = new Map(chips.map((chip) => [chip.id, chip]));
    for (const chip of docRef.current.library) {
      library.push(incoming.get(chip.id) ?? chip);
      seen.add(chip.id);
    }
    for (const chip of chips) {
      if (!seen.has(chip.id)) library.push(chip);
    }
    commit(ensureView({ ...docRef.current, library }));
    setStatus(`Imported ${chips.length} chip${chips.length === 1 ? '' : 's'}.`);
  };

  const deleteSelection = () => {
    const removed = selectedRef.current.comps;
    const wires = selectedRef.current.wires;
    if (removed.length === 0 && wires.length === 0) return;
    commit(deleteFromView(docRef.current, removed, wires));
    const scope = scopeOf(docRef.current);
    for (const id of removed) {
      const prefix = `${scope}/${id}`;
      for (const key of Object.keys(screensRef.current)) {
        if (key === prefix || key.startsWith(`${prefix}/`)) delete screensRef.current[key];
      }
    }
    choose([], []);
  };

  const clearScreen = (id: string) => {
    const comp = currentCircuit(docRef.current).components.find((item) => item.id === id);
    if (!comp || comp.kind !== 'screen') return;
    const path = `${scopeOf(docRef.current)}/${id}`;
    past.current.push(snapshot());
    if (past.current.length > 50) past.current.shift();
    future.current = [];
    const entry = screensRef.current[path] ?? blankScreen(screenSize(comp));
    clearScreenBuffers(entry);
    screensRef.current[path] = entry;
    setScreenRev((n) => n + 1);
    setHist((n) => n + 1);
    setStatus('Cleared the screen.');
  };

  const captureFile = () => workspaceFile(docRef.current, memRef.current, screensRef.current);

  const applyRemote = (payload: unknown): boolean => {
    const parsed = parseWorkspace(payload);
    if (!parsed) return false;
    const restored = adoptWorkspace(parsed);
    const localView = docRef.current.view;
    const ids = new Set(restored.doc.library.map((chip) => chip.id));
    const viewOk = localView.every((frame) => frame.kind === 'board' || ids.has(frame.icId));
    const next = ensureView(viewOk ? { ...restored.doc, view: localView } : restored.doc);
    const before = structuralHash(workspaceFile(docRef.current, memRef.current, screensRef.current));
    past.current = [];
    future.current = [];
    gesture.current = null;
    memRef.current = restored.memory;
    screensRef.current = restored.screens;
    dropStarter();
    const after = structuralHash(workspaceFile(next, restored.memory, restored.screens));
    applyDoc(next, before !== after);
    setScreenRev((n) => n + 1);
    choose([], []);
    setHist((n) => n + 1);
    return true;
  };

  useEffect(() => {
    try {
      localStorage.setItem(ORIGIN_KEY, starterRef.current ? 'starter' : 'user');
    } catch {
      // Origin is only a hint for the first cloud upload.
    }
  }, []);

  useEffect(() => {
    const typing = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.tagName === 'BUTTON' ||
        target.tagName === 'A' ||
        target.isContentEditable);

    const matches = (code: string) =>
      currentCircuit(docRef.current).components.filter(
        (comp) => comp.kind === 'key' && (comp.keyCode || 'Space') === code,
      );

    const releaseHeld = (id: string) => {
      if (!heldRef.current.has(id)) return;
      heldRef.current.delete(id);
      if (!seenRef.current.has(id)) armRef.current.add(id);
      else seenRef.current.delete(id);
      setHeld(new Set(heldRef.current));
    };

    const onDown = (event: KeyboardEvent) => {
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      if (typing(event.target)) return;
      const hits = matches(event.code);
      if (hits.length === 0) return;
      if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault();
      for (const comp of hits) heldRef.current.add(comp.id);
      setHeld(new Set(heldRef.current));
    };

    const onUp = (event: KeyboardEvent) => {
      for (const comp of matches(event.code)) releaseHeld(comp.id);
    };

    const releaseStuck = () => {
      for (const comp of currentCircuit(docRef.current).components) {
        if (comp.kind === 'key') releaseHeld(comp.id);
      }
    };

    const onVisibility = () => {
      if (document.hidden) releaseStuck();
    };

    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', releaseStuck);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', releaseStuck);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  useEffect(() => {
    const speaker = createSpeaker();
    speakerRef.current = speaker;
    speaker.setMaster(volumeRef.current, mutedRef.current);
    const unlock = () => speaker.unlock();
    window.addEventListener('pointerdown', unlock, true);
    return () => {
      window.removeEventListener('pointerdown', unlock, true);
      speaker.close();
      if (speakerRef.current === speaker) speakerRef.current = null;
    };
  }, []);

  useEffect(() => {
    const current = docRef.current;
    try {
      const result = evaluate(
        currentCircuit(current),
        current.library,
        memRef.current,
        new Set<string>([...heldRef.current, ...armRef.current]),
        scopeOf(current),
        screensRef.current,
        soundRef.current,
      );
      speakerRef.current?.play(result.voices, result.samples);
      const sig = signature(result.values);
      if (sig !== sigRef.current) {
        sigRef.current = sig;
        setValues(result.values);
      }
      if (result.oscillating !== oscRef.current) {
        oscRef.current = result.oscillating;
        setOscillating(result.oscillating);
      }
      if (result.screenChanged) setScreenRev((n) => n + 1);
    } catch (err) {
      setStatus(err instanceof Error ? err.message : 'Simulation error');
    }
  }, [doc]);

  useEffect(() => {
    let frame = 0;
    let last = performance.now();
    const tick = (now: number) => {
      const dt = Math.min(100, now - last);
      last = now;
      const current = docRef.current;
      const high = new Set<string>([...heldRef.current, ...armRef.current]);
      try {
        const result = runFrame(
          currentCircuit(current),
          current.library,
          memRef.current,
          high,
          runningRef.current ? dt : 0,
          scopeOf(current),
          !runningRef.current,
          screensRef.current,
          soundRef.current,
        );
        speakerRef.current?.play(result.voices, result.samples);
        for (const id of heldRef.current) seenRef.current.add(id);
        armRef.current.clear();
        const sig = signature(result.values);
        if (sig !== sigRef.current) {
          sigRef.current = sig;
          setValues(result.values);
        }
        if (result.oscillating !== oscRef.current) {
          oscRef.current = result.oscillating;
          setOscillating(result.oscillating);
        }
        if (result.screenChanged) setScreenRev((n) => n + 1);
      } catch (err) {
        setStatus(err instanceof Error ? err.message : 'Simulation error');
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, []);

  useEffect(() => {
    // Strict Mode runs this effect twice. Skip both runs while the doc is still the unread save.
    if (keepStored.current && doc === bootDoc) return;
    keepStored.current = false;
    const save = () => {
      const file = workspaceFile(docRef.current, memRef.current, screensRef.current);
      if (starterRef.current && structuralHash(file) !== bootStructural.current) dropStarter();
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(file));
      } catch {
        setStatus('Could not auto-save. The browser may be blocking storage.');
      }
    };
    save();
    const timer = window.setInterval(save, 1000);
    window.addEventListener('beforeunload', save);
    document.addEventListener('visibilitychange', save);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('beforeunload', save);
      document.removeEventListener('visibilitychange', save);
    };
  }, [doc, bootDoc]);

  const api = useMemo<WorkspaceApi>(
    () => ({
      doc,
      values,
      running,
      oscillating,
      status,
      canUndo: past.current.length > 0,
      canRedo: future.current.length > 0,
      held,
      selectedComps,
      selectedWires,
      fitToken,
      screenRev,
      setSelection: (comps, wires) => {
        choose(comps, wires);
      },
      setRunning,
      setStatus,
      undo,
      redo,
      commit,
      beginGesture,
      preview,
      endGesture,
      pressButton,
      releaseButton,
      cancelPress,
      loadDemo,
      loadPaddle,
      resetState,
      resetPackChips,
      exportWorkspace,
      exportLibrary,
      importText,
      deleteSelection,
      clearScreen,
      readScreen: (path) => screensRef.current[path],
      volume,
      muted,
      setVolume: (next) => {
        const level = Math.min(1, Math.max(0, next));
        volumeRef.current = level;
        setVolumeState(level);
        speakerRef.current?.unlock();
        speakerRef.current?.setMaster(level, mutedRef.current);
      },
      setMuted: (next) => {
        mutedRef.current = next;
        setMutedState(next);
        speakerRef.current?.unlock();
        speakerRef.current?.setMaster(volumeRef.current, next);
      },
      starter,
      captureFile,
      applyRemote,
      recentlyActive: () => Date.now() - activityRef.current < 30_000,
    }),
    // hist is the history generation. Functions close over the latest refs.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [doc, values, running, oscillating, status, hist, held, selectedComps, selectedWires, fitToken, screenRev, starter, volume, muted],
  );

  return <WorkspaceContext.Provider value={api}>{children}</WorkspaceContext.Provider>;
}
