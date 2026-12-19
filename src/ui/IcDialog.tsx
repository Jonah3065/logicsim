import { useRef, useState } from 'react';
import type { DialogPin, PinFocus } from '../state/doc.ts';

function reorder(pins: DialogPin[], key: string, side: 'left' | 'right', beforeKey: string | null): DialogPin[] {
  const moving = pins.find((pin) => pin.key === key);
  if (!moving || (beforeKey === key && moving.side === side)) return pins;
  const next: DialogPin = { ...moving, side };
  const rest = pins.filter((pin) => pin.key !== key);
  if (beforeKey && beforeKey !== key) {
    const index = rest.findIndex((pin) => pin.key === beforeKey);
    if (index >= 0) {
      rest.splice(index, 0, next);
      return rest;
    }
  }
  let insertAt = rest.length;
  let found = false;
  for (let i = rest.length - 1; i >= 0; i -= 1) {
    if (rest[i]?.side === side) {
      insertAt = i + 1;
      found = true;
      break;
    }
  }
  if (!found) insertAt = side === 'left' ? 0 : rest.length;
  rest.splice(insertAt, 0, next);
  return rest;
}

function moveStep(pins: DialogPin[], key: string, delta: -1 | 1): DialogPin[] {
  const pin = pins.find((item) => item.key === key);
  if (!pin) return pins;
  const column = pins.filter((item) => item.side === pin.side);
  const index = column.findIndex((item) => item.key === key);
  const neighbor = column[index + delta];
  if (!neighbor) return pins;
  return reorder(pins, key, pin.side, delta < 0 ? neighbor.key : (column[index + delta + 1]?.key ?? null));
}

export function IcDialog({
  mode,
  name,
  pins,
  onName,
  onPins,
  onRescan,
  onFocus,
  onClose,
  onSubmit,
}: {
  mode: 'create' | 'edit';
  name: string;
  pins: DialogPin[];
  onName: (name: string) => void;
  onPins: (pins: DialogPin[]) => void;
  onRescan?: () => void;
  onFocus?: (focus: PinFocus | null) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  const dragKey = useRef<string | null>(null);
  const [hotKey, setHotKey] = useState<string | null>(null);
  const included = pins.filter((pin) => pin.include || pin.required).length;
  const ready = name.trim().length > 0 && (included > 0 || (mode === 'create' && pins.length === 0));

  const patch = (key: string, partial: Partial<DialogPin>) => {
    onPins(pins.map((pin) => (pin.key === key ? { ...pin, ...partial } : pin)));
  };

  const column = (side: 'left' | 'right') => {
    const rows = pins.filter((pin) => pin.side === side);
    return (
      <div
        className="pin-column"
        onDragOver={(event) => {
          event.preventDefault();
          event.dataTransfer.dropEffect = 'move';
        }}
        onDrop={(event) => {
          event.preventDefault();
          const key = dragKey.current ?? event.dataTransfer.getData('text/plain');
          dragKey.current = null;
          if (key) onPins(reorder(pins, key, side, null));
        }}
      >
        <h3>{side === 'left' ? 'Left pins' : 'Right pins'}</h3>
        {rows.length === 0 && <p className="muted">Drop a pin here.</p>}
        {rows.map((pin) => (
          <div
            key={pin.key}
            className={`pin-row${pin.warning ? ' is-warn' : ''}${hotKey === pin.key ? ' is-hot' : ''}`}
            onMouseEnter={() => {
              setHotKey(pin.key);
              onFocus?.(pin.focus ?? null);
            }}
            onMouseLeave={() => {
              setHotKey((current) => (current === pin.key ? null : current));
              onFocus?.(null);
            }}
            onDragOver={(event) => {
              event.preventDefault();
              event.stopPropagation();
            }}
            onDrop={(event) => {
              event.preventDefault();
              event.stopPropagation();
              const key = dragKey.current ?? event.dataTransfer.getData('text/plain');
              dragKey.current = null;
              if (key) onPins(reorder(pins, key, side, pin.key));
            }}
          >
            <span
              className="drag-handle"
              draggable
              title="Drag to reorder"
              onDragStart={(event) => {
                dragKey.current = pin.key;
                event.dataTransfer.setData('text/plain', pin.key);
                event.dataTransfer.effectAllowed = 'move';
              }}
              onDragEnd={() => {
                dragKey.current = null;
              }}
            >
              ⋮⋮
            </span>
            <input
              aria-label={`${side} pin name`}
              value={pin.name}
              onChange={(event) => patch(pin.key, { name: event.target.value })}
            />
            <span className={`dir-tag dir-${pin.dir}`}>{pin.dir === 'in' ? 'in' : 'out'}</span>
            <label className="include-pin" title={pin.required ? 'This pin is wired outside the selection' : 'Export this pin'}>
              <input
                type="checkbox"
                checked={pin.include || pin.required}
                disabled={pin.required}
                onChange={(event) => patch(pin.key, { include: event.target.checked })}
              />
            </label>
            <button type="button" aria-label="Move up" onClick={() => onPins(moveStep(pins, pin.key, -1))}>
              ↑
            </button>
            <button type="button" aria-label="Move down" onClick={() => onPins(moveStep(pins, pin.key, 1))}>
              ↓
            </button>
            <button
              type="button"
              onClick={() => onPins(reorder(pins, pin.key, side === 'left' ? 'right' : 'left', null))}
            >
              {side === 'left' ? 'Right' : 'Left'}
            </button>
            {pin.warning && <p className="pin-warn-text">{pin.warning}</p>}
          </div>
        ))}
      </div>
    );
  };

  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div
        className="modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="ic-dialog-title"
        onMouseDown={(event) => event.stopPropagation()}
      >
        <h2 id="ic-dialog-title">{mode === 'create' ? 'Create integrated circuit' : 'Edit chip pins'}</h2>
        <p className="muted">
          {mode === 'create'
            ? 'Names follow the part each pin connects to outside the selection. Pins that share one outside source are combined. A Sound Chip or Clock you select stays inside the chip and is not listed here. Drag a handle to reorder.'
            : 'Pin changes apply to every instance. Open the chip from the canvas to edit the circuit inside.'}
        </p>
        <label className="field">
          <span>Name</span>
          <input autoFocus value={name} onChange={(event) => onName(event.target.value)} />
        </label>
        <div className="pin-columns">
          {column('left')}
          {column('right')}
        </div>
        {included === 0 && pins.length === 0 && mode === 'create' && (
          <p className="muted">No external pins. Clocks and sound chips in the selection stay inside the chip.</p>
        )}
        {included === 0 && pins.length > 0 && (
          <p className="warn-text">Include at least one pin. Unconnected pins and pins wired outside the selection can be exported.</p>
        )}
        <div className="modal-actions">
          {onRescan && (
            <button type="button" onClick={onRescan}>
              Rescan pins
            </button>
          )}
          <span className="spacer" />
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={!ready} onClick={onSubmit}>
            {mode === 'create' ? 'Create' : 'Save pins'}
          </button>
        </div>
      </div>
    </div>
  );
}
