import { useEffect, useRef, useState } from 'react';
import { chipInUse, deleteChip } from '../state/doc.ts';
import { useWorkspace } from '../state/workspace.tsx';
import type { CustomIc, Kind } from '../types.ts';
import { PACK_NAME } from '../types.ts';
import { isNoteToolArmed, placeAtCenter, subscribeNoteTool, toggleNoteTool } from './place.ts';
import { KIND_LABEL, type Accent } from './labels.ts';

interface Item {
  kind: Kind;
  icId?: string;
  name: string;
  hint: string;
}

const INPUTS: Item[] = [
  { kind: 'toggle', name: KIND_LABEL.toggle, hint: 'Click on the canvas to flip' },
  { kind: 'button', name: KIND_LABEL.button, hint: 'High while held. A quick click still clocks once' },
  { kind: 'key', name: KIND_LABEL.key, hint: 'High while the bound key is held. On a phone, a matching button appears on the board' },
  { kind: 'clock', name: KIND_LABEL.clock, hint: 'Square wave. Set the frequency in the inspector, up to 200 Hz' },
  { kind: 'high', name: KIND_LABEL.high, hint: 'Constant 1' },
  { kind: 'low', name: KIND_LABEL.low, hint: 'Constant 0' },
];

const OUTPUTS: Item[] = [
  { kind: 'bulb', name: KIND_LABEL.bulb, hint: 'Lights on 1, dim on 0, red on X' },
  { kind: 'hex', name: KIND_LABEL.hex, hint: 'Pins 1, 2, 4, 8. Shows 0–F, or X if any input is unknown' },
  { kind: 'screen', name: KIND_LABEL.screen, hint: 'RGBI pixels. Wr stores a pixel on a rising edge. Clr clears' },
  { kind: 'sound', name: KIND_LABEL.sound, hint: 'Synth, four-voice chiptune, or 8-bit DAC. Pick the mode in the inspector' },
];

const GATES: Item[] = (['not', 'and', 'or', 'xor', 'nand', 'nor', 'xnor'] as const).map((kind) => ({
  kind,
  name: KIND_LABEL[kind],
  hint: kind === 'not' ? 'One input' : '2–8 inputs, set in the inspector',
}));

const FLIP_FLOPS: Item[] = (['dff', 'tff', 'jkff'] as const).map((kind) => ({
  kind,
  name: KIND_LABEL[kind],
  hint: "Rising edge on >. PRE' and CLR' are active low",
}));

function NoteToolButton() {
  const [armed, setArmed] = useState(isNoteToolArmed);
  useEffect(() => subscribeNoteTool(() => setArmed(isNoteToolArmed())), []);
  return (
    <button
      type="button"
      className={`palette-item accent-note${armed ? ' is-armed' : ''}`}
      title="Drag a box around a section. The frame stays behind the circuit."
      onClick={() => toggleNoteTool()}
    >
      <span className="accent-bar" />
      <span className="palette-name">{armed ? 'Note (drag a box)' : 'Note'}</span>
    </button>
  );
}

function PaletteButton({ item, accent }: { item: Item; accent: Accent }) {
  const dragged = useRef(false);
  return (
    <button
      type="button"
      className={`palette-item accent-${accent}`}
      draggable
      title={item.hint}
      onDragStart={(event) => {
        dragged.current = true;
        const payload = JSON.stringify({ kind: item.kind, icId: item.icId });
        event.dataTransfer.setData('application/x-logicsim', payload);
        event.dataTransfer.setData('text/plain', item.name);
        event.dataTransfer.effectAllowed = 'copy';
      }}
      onDragEnd={() => {
        requestAnimationFrame(() => {
          dragged.current = false;
        });
      }}
      onClick={() => {
        if (dragged.current) return;
        placeAtCenter(item.kind, item.icId);
      }}
    >
      <span className="accent-bar" />
      <span className="palette-name">{item.name}</span>
    </button>
  );
}

function CustomChipRow({ chip }: { chip: CustomIc }) {
  const api = useWorkspace();
  const item: Item = {
    kind: 'ic',
    icId: chip.id,
    name: chip.name,
    hint: `${chip.pins.length} pins. Double-click a placed chip to edit it`,
  };
  return (
    <div className="palette-row">
      <PaletteButton item={item} accent="ic" />
      <button
        type="button"
        className="chip-remove"
        aria-label={`Delete ${chip.name}`}
        title={`Delete ${chip.name}`}
        onMouseDown={(event) => {
          if (event.button !== 0) return;
          event.preventDefault();
          event.stopPropagation();
        }}
        onClick={(event) => {
          event.stopPropagation();
          if (chipInUse(api.doc, chip.id)) {
            api.setStatus('That chip is still used on a board. Delete the instances first.');
            return;
          }
          if (!window.confirm(`Delete “${chip.name}” from the library?`)) return;
          const result = deleteChip(api.doc, chip.id);
          if (result.error) {
            api.setStatus(result.error);
            return;
          }
          api.commit(result.doc);
          api.setStatus(`Deleted ${chip.name}.`);
        }}
      >
        ×
      </button>
    </div>
  );
}

function Group({ title, accent, items }: { title: string; accent: Accent; items: Item[] }) {
  if (items.length === 0) return null;
  return (
    <section className="palette-group">
      <h2 className={`group-title accent-${accent}`}>{title}</h2>
      {items.map((item) => (
        <PaletteButton key={item.icId ?? item.kind} item={item} accent={accent} />
      ))}
    </section>
  );
}

export function Palette({ onClose }: { onClose?: () => void }) {
  const api = useWorkspace();
  const pack = api.doc.library.filter((chip) => chip.pack === PACK_NAME);
  const custom = api.doc.library.filter((chip) => chip.pack !== PACK_NAME);
  const chipItem = (chip: { id: string; name: string; pins: { length: number } }): Item => ({
    kind: 'ic',
    icId: chip.id,
    name: chip.name,
    hint: `${chip.pins.length} pins. Double-click a placed chip to edit it`,
  });
  return (
    <aside className="palette">
      <div className="sheet-bar phone-only">
        <strong>Parts</strong>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      <section className="palette-group">
        <h2 className="group-title accent-note">Notes</h2>
        <NoteToolButton />
      </section>
      <Group title="Inputs" accent="in" items={INPUTS} />
      <Group title="Outputs" accent="out" items={OUTPUTS} />
      <Group title="Gates" accent="gate" items={GATES} />
      <Group title="Flip-flops" accent="ff" items={FLIP_FLOPS} />
      <Group title={PACK_NAME} accent="ic" items={pack.map(chipItem)} />
      {custom.length > 0 && (
        <section className="palette-group">
          <h2 className="group-title accent-ic">Custom ICs</h2>
          {custom.map((chip) => (
            <CustomChipRow key={chip.id} chip={chip} />
          ))}
        </section>
      )}
    </aside>
  );
}
