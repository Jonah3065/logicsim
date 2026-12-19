import { useRef } from 'react';
import { useWorkspace } from '../state/workspace.tsx';
import { CloudButton } from './Cloud.tsx';

type Sheet = 'parts' | 'inspector' | 'menu' | null;

export function Toolbar({
  onCreate,
  sheet,
  setSheet,
}: {
  onCreate: () => void;
  sheet: Sheet;
  setSheet: (sheet: Sheet) => void;
}) {
  const api = useWorkspace();
  const fileRef = useRef<HTMLInputElement>(null);
  const canCreate = api.selectedComps.length > 0;
  return (
    <header className="toolbar">
      <div className="brand">
        <strong>LogicSim</strong>
        <span>logic bench</span>
      </div>
      <div className="tool-group">
        <button type="button" onClick={api.undo} disabled={!api.canUndo} title="Undo (Ctrl+Z)">
          Undo
        </button>
        <button type="button" onClick={api.redo} disabled={!api.canRedo} title="Redo (Ctrl+Y)">
          Redo
        </button>
        <button
          type="button"
          onMouseDown={(event) => {
            // A focused inspector field blurs on mousedown and can swallow the click.
            if (event.button !== 0) return;
            event.preventDefault();
          }}
          onClick={api.deleteSelection}
          disabled={api.selectedComps.length === 0 && api.selectedWires.length === 0}
          title="Delete selection (Delete)"
          className="desktop-only"
        >
          Delete
        </button>
      </div>
      <div className="tool-group">
        <button
          type="button"
          className={api.running ? '' : 'is-paused'}
          aria-pressed={!api.running}
          onClick={() => api.setRunning(!api.running)}
          title="Pause freezes clocks. Switches still update"
        >
          {api.running ? 'Pause' : 'Run'}
        </button>
        <button type="button" className="primary desktop-only" onClick={onCreate} disabled={!canCreate} title="Turn the selection into a custom chip">
          Create IC
        </button>
        <button
          type="button"
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
          }}
          onClick={api.resetState}
          className="desktop-only"
          title="Set every flip-flop, register, and counter back to 0. Wiring stays. Undo restores the old state"
        >
          Reset state
        </button>
      </div>
      <div className="tool-group desktop-only">
        <button type="button" onClick={api.loadDemo} title="Load the 20 + 10 = 1E board. Undo restores this board">
          Load demo
        </button>
        <button
          type="button"
          onMouseDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
          }}
          onClick={api.loadPaddle}
          title="Load the 3-pixel paddle. Undo restores this board"
        >
          Load Paddle
        </button>
        <button type="button" onClick={api.resetPackChips} title="Restore the built-in pack chips. Your other chips stay">
          Reset pack
        </button>
      </div>
      <div className="tool-group desktop-only">
        <button type="button" onClick={api.exportWorkspace} title="Download the board, chips, and flip-flop state">
          Export
        </button>
        <button type="button" onClick={api.exportLibrary} title="Download the custom chip library">
          Export chips
        </button>
        <button type="button" onClick={() => fileRef.current?.click()} title="Import a workspace or a chip library JSON file">
          Import
        </button>
        <input
          ref={fileRef}
          className="file-input"
          type="file"
          accept="application/json,.json"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (!file) return;
            void file.text().then((text) => api.importText(text));
          }}
        />
      </div>
      <div className="tool-group desktop-only">
        <label className="volume" title="Speaker volume">
          <span>Vol</span>
          <input
            type="range"
            min={0}
            max={100}
            aria-label="Volume"
            value={Math.round(api.volume * 100)}
            onChange={(event) => api.setVolume(Number(event.target.value) / 100)}
          />
        </label>
        <button type="button" aria-pressed={api.muted} onClick={() => api.setMuted(!api.muted)} title="Mute the speaker">
          {api.muted ? 'Unmute' : 'Mute'}
        </button>
      </div>
      <div className="tool-group phone-only">
        <button type="button" aria-pressed={sheet === 'parts'} onClick={() => setSheet(sheet === 'parts' ? null : 'parts')}>
          Parts
        </button>
        <button type="button" aria-pressed={sheet === 'inspector'} onClick={() => setSheet(sheet === 'inspector' ? null : 'inspector')}>
          Inspector
        </button>
        <button type="button" aria-pressed={sheet === 'menu'} onClick={() => setSheet(sheet === 'menu' ? null : 'menu')}>
          Menu
        </button>
      </div>
      <CloudButton />
      {sheet === 'menu' && (
        <div className="phone-menu phone-only">
          <button type="button" onClick={() => { setSheet('inspector'); }}>
            Inspector
          </button>
          <button type="button" onClick={() => api.deleteSelection()} disabled={api.selectedComps.length === 0 && api.selectedWires.length === 0}>
            Delete
          </button>
          <button type="button" className="primary" onClick={() => { onCreate(); setSheet(null); }} disabled={!canCreate}>
            Create IC
          </button>
          <button type="button" onClick={() => { api.resetState(); setSheet(null); }}>
            Reset state
          </button>
          <button type="button" onClick={() => { api.loadDemo(); setSheet(null); }}>
            Load demo
          </button>
          <button type="button" onClick={() => { api.loadPaddle(); setSheet(null); }}>
            Load Paddle
          </button>
          <button type="button" onClick={() => { api.resetPackChips(); setSheet(null); }}>
            Reset pack
          </button>
          <label className="volume">
            <span>Vol {Math.round(api.volume * 100)}</span>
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
          <button type="button" onClick={() => { api.exportWorkspace(); setSheet(null); }}>
            Export
          </button>
          <button type="button" onClick={() => { api.exportLibrary(); setSheet(null); }}>
            Export chips
          </button>
          <button type="button" onClick={() => fileRef.current?.click()}>
            Import
          </button>
          <button type="button" onClick={() => setSheet(null)}>
            Close
          </button>
        </div>
      )}
    </header>
  );
}
