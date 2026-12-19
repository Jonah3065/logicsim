import { useEffect, useRef, useState } from 'react';
import { pinSpecs } from '../model/geom.ts';
import { NOTE_COLORS, noteColor } from '../model/notes.ts';
import { bitColor } from '../sim/format.ts';
import { SCREEN_SIZES, screenSize } from '../sim/screen.ts';
import { soundModeOf, type SoundMode } from '../sim/sound.ts';
import { CLOCK_MAX_HZ } from '../sim/engine.ts';
import { chipInUse, currentCircuit, deleteChip, enterChip, mapCircuit, renameChip, renameChipPin, setInputCount, setScreenSize, setSoundMode, updateComp } from '../state/doc.ts';
import { useWorkspace } from '../state/workspace.tsx';
import { isGate } from '../types.ts';
import { keyCodeOf, keyLabel } from './keys.ts';
import { KIND_LABEL } from './labels.ts';

function soundHelp(mode: SoundMode): string {
  if (mode === 'dac') return 'Wr clocks one sample. D1 through D128 are the byte, and D1 is the low bit.';
  if (mode === 'chiptune') return 'Wr latches En, pitch, wave, and volume into the channel picked by Ch1 and Ch2. Four voices can play at once.';
  return 'En turns the note on. P1 P2 P4 P8 pick 1 of 16 notes. W1 W2: 00 square, 01 triangle, 10 saw, 11 noise.';
}

function VolumeFields() {
  const api = useWorkspace();
  return (
    <>
      <label className="field">
        <span>Volume {Math.round(api.volume * 100)}</span>
        <input
          type="range"
          min={0}
          max={100}
          aria-label="Volume"
          value={Math.round(api.volume * 100)}
          onChange={(event) => api.setVolume(Number(event.target.value) / 100)}
        />
      </label>
      <button type="button" aria-pressed={api.muted} onClick={() => api.setMuted(!api.muted)}>
        {api.muted ? 'Unmute' : 'Mute'}
      </button>
    </>
  );
}

export function PropsPanel({
  onCreate,
  onEditPins,
  onClose,
}: {
  onCreate: () => void;
  onEditPins: (chipId: string) => void;
  onClose?: () => void;
}) {
  const api = useWorkspace();
  const circuit = currentCircuit(api.doc);
  const selected = circuit.components.filter((comp) => api.selectedComps.includes(comp.id));
  const comp = selected.length === 1 ? selected[0] : undefined;

  return (
    <aside className="props">
      <div className="sheet-bar phone-only">
        <h2>Inspector</h2>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <h2 className="desktop-only">Inspector</h2>
      {!comp && (
        <div className="props-block">
          {selected.length > 1 && (
            <>
              <p>{selected.length} components selected.</p>
              <button type="button" className="primary" onClick={onCreate}>
                Create integrated circuit
              </button>
            </>
          )}
          {selected.length === 0 && api.selectedWires.length > 0 && <p>{api.selectedWires.length} wire{api.selectedWires.length === 1 ? '' : 's'} selected.</p>}
          {selected.length === 0 && api.selectedWires.length === 0 && (
            <div className="help">
              <p>Click a pin, then another pin, to wire them.</p>
              <p>Drag parts. They snap to the grid. Shift-click or drag a box to select more.</p>
              <p>Scroll to pan. Pinch or Ctrl-scroll to zoom. Space-drag pans too.</p>
              <p>On a phone, drag a gate or chip to move it. Drag empty space to pan, and pinch with two fingers to zoom. Tap a pin, then another pin, to wire. Hold for Delete.</p>
              <p>Double-click a custom chip to edit its circuit. Changes apply to every instance.</p>
              <p>Inside a chip, a Light Bulb adds one output pin. A Hex Digit adds four, one per bit. Name the pin here. Deleting the part removes the pin.</p>
              <p>A Keyboard Key follows the key you bind. A Color Pixel Screen stores a pixel when Wr rises.</p>
              <p>Delete removes the selection. Ctrl+Z undoes. Ctrl+Y redoes. Ctrl+A selects all.</p>
            </div>
          )}
        </div>
      )}
      {comp && (
        <CompFields
          key={comp.id}
          compId={comp.id}
          onEditPins={onEditPins}
        />
      )}
      <div className="legend-block">
        <h3>Wire colors</h3>
        <p><i className="swatch low" /> Low, 0</p>
        <p><i className="swatch high" /> High, 1</p>
        <p><i className="swatch x" /> Unknown or conflict, X</p>
        <p className="muted">0 AND X is 0. 1 OR X is 1, so a mux can block unknown feedback.</p>
      </div>
    </aside>
  );
}

function PinNameInput({ chipId, pinId, name }: { chipId: string; pinId: string; name: string }) {
  const api = useWorkspace();
  return (
    <input
      aria-label={`Pin name ${name}`}
      defaultValue={name}
      key={`${pinId}:${name}`}
      onBlur={(event) => {
        const next = event.target.value.trim();
        if (!next || next === name) {
          event.target.value = name;
          return;
        }
        api.commit(renameChipPin(api.doc, chipId, pinId, next));
      }}
      onKeyDown={(event) => {
        if (event.key === 'Enter') event.currentTarget.blur();
      }}
    />
  );
}

function CompFields({ compId, onEditPins }: { compId: string; onEditPins: (chipId: string) => void }) {
  const api = useWorkspace();
  const circuit = currentCircuit(api.doc);
  const comp = circuit.components.find((item) => item.id === compId);
  const sliding = useRef(false);
  const [listening, setListening] = useState(false);
  const boundCode = comp ? keyCodeOf(comp) : 'Space';

  useEffect(() => {
    if (!listening || !comp) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        setListening(false);
        return;
      }
      // Delete and Backspace still remove the selection. They are not key bindings.
      if (event.key === 'Delete' || event.key === 'Backspace') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      if (!/^[A-Za-z0-9]{1,32}$/.test(event.code)) return;
      setListening(false);
      if (boundCode === event.code) return;
      api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { keyCode: event.code })));
      api.setStatus(`Bound ${keyLabel(event.code)}.`);
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [listening, api, comp, boundCode]);

  if (!comp) return null;

  const commitLabel = (raw: string) => {
    const next = raw.trim();
    if ((comp.label ?? '') === next) return;
    api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { label: next || undefined })));
  };

  const chip = comp.kind === 'ic' ? api.doc.library.find((item) => item.id === comp.icId) : undefined;
  const pins = pinSpecs(comp, api.doc.library);
  const editing = api.doc.view[api.doc.view.length - 1];
  const host = editing?.kind === 'chip' ? api.doc.library.find((item) => item.id === editing.icId) : undefined;
  const exported = host?.pins.filter((pin) => pin.binding.compId === comp.id) ?? [];

  const commitDescription = (raw: string) => {
    const next = raw.trim();
    if ((comp.description ?? '') === next) return;
    api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { description: next || undefined })));
  };

  return (
    <div className="props-block">
      <p className="kind-name">{comp.kind === 'ic' ? (chip?.name ?? 'Missing IC') : KIND_LABEL[comp.kind]}</p>
      {comp.kind === 'note' && (
        <div className="button-stack">
          <label className="field">
            <span>Title</span>
            <input
              key={`${comp.id}:${comp.label ?? ''}`}
              defaultValue={comp.label ?? ''}
              onBlur={(event) => commitLabel(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') event.currentTarget.blur();
              }}
            />
          </label>
          <label className="field">
            <span>Description</span>
            <textarea
              className="note-text"
              key={`${comp.id}:${comp.description ?? ''}`}
              defaultValue={comp.description ?? ''}
              maxLength={240}
              onBlur={(event) => commitDescription(event.target.value)}
            />
          </label>
          <div className="field">
            <span>Color</span>
            <div className="note-colors">
              {NOTE_COLORS.map((color) => (
                <button
                  type="button"
                  key={color.id}
                  className={noteColor(comp.color).id === color.id ? 'is-on' : ''}
                  style={{ background: color.stroke }}
                  aria-label={color.id}
                  onClick={() => {
                    if (noteColor(comp.color).id === color.id) return;
                    api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { color: color.id })));
                  }}
                />
              ))}
            </div>
          </div>
          <p className="muted">Drag the note to move everything inside it. A note does not change the circuit.</p>
        </div>
      )}
      {comp.kind !== 'note' && (
      <>
      <label className="field">
        <span>Label</span>
        <input
          key={`${comp.id}:${comp.label ?? ''}`}
          defaultValue={comp.label ?? ''}
          onBlur={(event) => commitLabel(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>
      {comp.kind === 'toggle' && (
        <button
          type="button"
          className="primary"
          onClick={() => api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { on: !comp.on })))}
        >
          {comp.on ? 'Turn off' : 'Turn on'}
        </button>
      )}
      {comp.kind === 'clock' && (
        <label className="field">
          <span>Frequency {comp.hz ?? 1} Hz</span>
          <input
            type="range"
            min={0.5}
            max={CLOCK_MAX_HZ}
            step={0.5}
            value={comp.hz ?? 1}
            onPointerDown={() => {
              sliding.current = true;
              api.beginGesture();
            }}
            onChange={(event) => {
              const hz = Number(event.target.value);
              const next = mapCircuit(api.doc, (board) => updateComp(board, comp.id, { hz }));
              if (sliding.current) api.preview(next);
              else api.commit(next);
            }}
            onPointerUp={() => {
              if (!sliding.current) return;
              sliding.current = false;
              api.endGesture();
            }}
            onBlur={() => {
              if (!sliding.current) return;
              sliding.current = false;
              api.endGesture();
            }}
          />
        </label>
      )}
      {comp.kind === 'key' && (
        <div className="button-stack">
          <p className="muted">
            Bound key: {keyLabel(boundCode)} <span className="mono">({boundCode})</span>
          </p>
          <button type="button" className={listening ? 'primary' : ''} onClick={() => setListening(true)}>
            {listening ? 'Press a key…' : 'Bind Key'}
          </button>
          {listening && <p className="muted">Esc cancels. Delete still removes the part.</p>}
        </div>
      )}
      {comp.kind === 'sound' && (
        <div className="button-stack">
          <label className="field">
            <span>Mode</span>
            <select
              value={soundModeOf(comp)}
              onChange={(event) => {
                const mode = event.target.value as SoundMode;
                api.commit(mapCircuit(api.doc, (board) => setSoundMode(board, comp.id, mode)));
              }}
            >
              <option value="synth">Simple Synth</option>
              <option value="chiptune">Multi-Channel Chiptune</option>
              <option value="dac">8-bit DAC</option>
            </select>
          </label>
          <p className="muted">{soundHelp(soundModeOf(comp))}</p>
          <VolumeFields />
        </div>
      )}
      {comp.kind === 'screen' && (
        <div className="button-stack">
          <label className="field">
            <span>Resolution</span>
            <select
              value={screenSize(comp)}
              onChange={(event) => {
                const resolution = Number(event.target.value);
                api.commit(mapCircuit(api.doc, (board) => setScreenSize(board, comp.id, resolution)));
              }}
            >
              {SCREEN_SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}×{size}
                </option>
              ))}
            </select>
          </label>
          <label className="check-row">
            <input
              type="checkbox"
              checked={comp.doubleBuffer === true}
              onChange={(event) => {
                const doubleBuffer = event.target.checked;
                api.commit(mapCircuit(api.doc, (board) => updateComp(board, comp.id, { doubleBuffer })));
              }}
            />
            <span>Double Buffer</span>
          </label>
          <p className="muted">When on, Wr draws a hidden frame and a rising Clr shows it.</p>
          <button type="button" onClick={() => api.clearScreen(comp.id)}>
            Clear Screen
          </button>
        </div>
      )}
      {isGate(comp.kind) && comp.kind !== 'not' && (
        <label className="field">
          <span>Inputs</span>
          <select
            value={comp.inputCount ?? 2}
            onChange={(event) => {
              const count = Number(event.target.value);
              api.commit(mapCircuit(api.doc, (board) => setInputCount(board, comp.id, count)));
            }}
          >
            {[2, 3, 4, 5, 6, 7, 8].map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </label>
      )}
      {comp.kind === 'ic' && chip && (
        <div className="button-stack">
          <button
            type="button"
            onClick={() => {
              api.preview(enterChip(api.doc, chip.id));
              api.setStatus(`Editing ${chip.name}. Changes apply to every instance.`);
            }}
          >
            Open circuit
          </button>
          <button type="button" onClick={() => onEditPins(chip.id)}>
            Edit pins
          </button>
          <label className="field">
            <span>Chip name</span>
            <input
              defaultValue={chip.name}
              key={chip.name}
              onBlur={(event) => {
                const next = event.target.value.trim();
                if (!next || next === chip.name) return;
                api.commit(renameChip(api.doc, chip.id, next));
              }}
            />
          </label>
          <button
            type="button"
            className="danger"
            disabled={chipInUse(api.doc, chip.id)}
            title={chipInUse(api.doc, chip.id) ? 'Delete the placed instances first' : 'Remove this chip from the library'}
            onClick={() => {
              const result = deleteChip(api.doc, chip.id);
              if (result.error) {
                api.setStatus(result.error);
                return;
              }
              api.commit(result.doc);
              api.setStatus(`Deleted ${chip.name}.`);
            }}
          >
            Delete chip
          </button>
        </div>
      )}
      {comp.kind === 'ic' && !chip && <p className="warn-text">This chip is missing from the library.</p>}
      {host && exported.length > 0 && (
        <div className="button-stack">
          {exported.map((pin) => (
            <label className="field" key={pin.id}>
              <span>
                {pin.dir === 'in'
                  ? 'Input name'
                  : comp.kind === 'hex'
                    ? `Bit ${pin.binding.pinId} output`
                    : 'Output name'}
              </span>
              <PinNameInput chipId={host.id} pinId={pin.id} name={pin.name} />
            </label>
          ))}
        </div>
      )}
      <h3>Pins</h3>
      <ul className="pin-values">
        {pins.map((pin) => {
          const bit = api.values[`${comp.id}:${pin.id}`] ?? 'X';
          const icPin = chip?.pins.find((item) => item.id === pin.id);
          const inner = icPin ? chip?.circuit.components.find((item) => item.id === icPin.binding.compId) : undefined;
          const named =
            !!icPin &&
            (inner?.kind === 'bulb' ||
              inner?.kind === 'hex' ||
              (inner?.kind === 'toggle' && icPin.dir === 'in'));
          return (
            <li key={pin.id}>
              <i className="swatch" style={{ background: bitColor(bit) }} />
              {named && chip && icPin ? (
                <PinNameInput chipId={chip.id} pinId={icPin.id} name={icPin.name} />
              ) : (
                <span>{pin.name}</span>
              )}
              <span className="muted">{pin.dir === 'in' ? 'in' : 'out'}</span>
              <strong>{bit}</strong>
            </li>
          );
        })}
      </ul>
      </>
      )}
    </div>
  );
}
