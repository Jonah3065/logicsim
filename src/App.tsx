import { useEffect, useState } from 'react';
import { Canvas } from './ui/Canvas.tsx';
import { CloudProvider, SyncBanner } from './ui/Cloud.tsx';
import { IcDialog } from './ui/IcDialog.tsx';
import { InstallHint } from './ui/InstallHint.tsx';
import { Palette } from './ui/Palette.tsx';
import { PropsPanel } from './ui/PropsPanel.tsx';
import { Toolbar } from './ui/Toolbar.tsx';
import { WorkspaceProvider, useWorkspace } from './state/workspace.tsx';
import {
  createIntegratedCircuit,
  currentCircuit,
  draftsFromChip,
  goToView,
  renameChip,
  suggestPins,
  updateChipPins,
} from './state/doc.ts';
import type { DialogPin, PinFocus } from './state/doc.ts';

/** Text the user is actually editing. Menus, checks, and empty labels should not block Delete. */
function editingField(target: HTMLElement): boolean {
  if (target.isContentEditable) return true;
  if (target instanceof HTMLTextAreaElement) return target.value.length > 0;
  if (target instanceof HTMLInputElement) {
    const type = target.type;
    if (
      type === 'button' ||
      type === 'checkbox' ||
      type === 'radio' ||
      type === 'range' ||
      type === 'file' ||
      type === 'color' ||
      type === 'submit' ||
      type === 'reset'
    ) {
      return false;
    }
    return target.value.length > 0;
  }
  return false;
}

interface DialogState {
  mode: 'create' | 'edit';
  chipId?: string;
  compIds: string[];
  name: string;
  pins: DialogPin[];
}

function Shell() {
  const api = useWorkspace();
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [pinFocus, setPinFocus] = useState<PinFocus | null>(null);
  const [sheet, setSheet] = useState<'parts' | 'inspector' | 'menu' | null>(null);

  const openCreate = () => {
    if (api.selectedComps.length === 0) {
      api.setStatus('Select one or more components, then create an integrated circuit.');
      return;
    }
    setPinFocus(null);
    setDialog({
      mode: 'create',
      compIds: [...api.selectedComps],
      name: 'Custom IC',
      pins: suggestPins(currentCircuit(api.doc), api.selectedComps, api.doc.library),
    });
  };

  const openEdit = (chipId: string) => {
    const chip = api.doc.library.find((item) => item.id === chipId);
    if (!chip) return;
    setPinFocus(null);
    setDialog({ mode: 'edit', chipId, compIds: [], name: chip.name, pins: draftsFromChip(chip) });
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (dialog) {
        if (event.key === 'Escape') {
          setPinFocus(null);
          setDialog(null);
        }
        return;
      }
      const target = event.target;
      if (target instanceof HTMLElement && editingField(target)) return;
      const meta = event.metaKey || event.ctrlKey;
      const key = event.key.toLowerCase();
      if (meta && key === 'z' && !event.shiftKey) {
        event.preventDefault();
        api.undo();
      } else if (meta && (key === 'y' || (key === 'z' && event.shiftKey))) {
        event.preventDefault();
        api.redo();
      } else if (meta && key === 'a') {
        event.preventDefault();
        const circuit = currentCircuit(api.doc);
        api.setSelection(
          circuit.components.map((comp) => comp.id),
          circuit.wires.map((wire) => wire.id),
        );
      } else if (event.key === 'Delete' || event.key === 'Backspace') {
        event.preventDefault();
        api.deleteSelection();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [api, dialog]);

  const submitDialog = () => {
    if (!dialog) return;
    const name = dialog.name.trim();
    if (!name) return;
    if (dialog.mode === 'create') {
      api.commit(createIntegratedCircuit(api.doc, dialog.compIds, name, dialog.pins));
      api.setStatus(`Created ${name}. Double-click it to edit the inside.`);
    } else if (dialog.chipId) {
      api.commit(renameChip(updateChipPins(api.doc, dialog.chipId, dialog.pins), dialog.chipId, name));
      api.setStatus(`Updated ${name}. Every instance uses this definition.`);
    }
    setPinFocus(null);
    setDialog(null);
  };

  return (
    <div className={sheet ? `app sheet-${sheet}` : 'app'}>
      <InstallHint />
      <SyncBanner />
      <Toolbar onCreate={openCreate} sheet={sheet} setSheet={setSheet} />
      {sheet && (
        <button type="button" className="sheet-backdrop phone-only" aria-label="Close panel" onClick={() => setSheet(null)} />
      )}
      <div className="workspace">
        <Palette onClose={() => setSheet(null)} />
        <main className="stage">
          <nav className="crumbs" aria-label="Circuit">
            {api.doc.view.map((frame, index) => {
              const label = frame.kind === 'board' ? 'Board' : (api.doc.library.find((chip) => chip.id === frame.icId)?.name ?? 'Chip');
              const last = index === api.doc.view.length - 1;
              return (
                <span key={`${label}-${index}`}>
                  {index > 0 && <span className="crumb-sep">/</span>}
                  <button
                    type="button"
                    className={last ? 'crumb current' : 'crumb'}
                    onClick={() => {
                      if (last) return;
                      api.preview(goToView(api.doc, index));
                    }}
                  >
                    {label}
                  </button>
                </span>
              );
            })}
          </nav>
          <Canvas pinFocus={dialog ? pinFocus : null} />
        </main>
        <PropsPanel onCreate={openCreate} onEditPins={openEdit} onClose={() => setSheet(null)} />
      </div>
      <footer className="statusbar">
        <span>{api.status}</span>
        {api.oscillating && <span className="warn-text">Oscillating loop. Unstable nets are X.</span>}
        <span className="status-legend">
          <i className="swatch low" /> 0
          <i className="swatch high" /> 1
          <i className="swatch x" /> X
        </span>
        <span>{api.running ? 'Running' : 'Paused'}</span>
      </footer>
      {dialog && (
        <IcDialog
          mode={dialog.mode}
          name={dialog.name}
          pins={dialog.pins}
          onName={(name) => setDialog({ ...dialog, name })}
          onPins={(pins) => setDialog({ ...dialog, pins })}
          onRescan={
            dialog.mode === 'edit' && dialog.chipId
              ? () => {
                  const chipId = dialog.chipId;
                  const chip = api.doc.library.find((item) => item.id === chipId);
                  if (!chip || !chipId) return;
                  const suggested = suggestPins(
                    chip.circuit,
                    chip.circuit.components.map((comp) => comp.id),
                    api.doc.library,
                  );
                  setDialog((current) => {
                    if (!current) return current;
                    const have = new Set(current.pins.map((pin) => `${pin.binding.compId}:${pin.binding.pinId}`));
                    const extra = suggested.filter((pin) => !have.has(`${pin.binding.compId}:${pin.binding.pinId}`));
                    return { ...current, pins: [...current.pins, ...extra] };
                  });
                  api.setStatus(extraCount(suggested, dialog.pins) === 0 ? 'No new floating pins.' : 'Added floating pins.');
                }
              : undefined
          }
          onFocus={setPinFocus}
          onClose={() => {
            setPinFocus(null);
            setDialog(null);
          }}
          onSubmit={submitDialog}
        />
      )}
    </div>
  );
}

function extraCount(suggested: DialogPin[], pins: DialogPin[]): number {
  const have = new Set(pins.map((pin) => `${pin.binding.compId}:${pin.binding.pinId}`));
  return suggested.filter((pin) => !have.has(`${pin.binding.compId}:${pin.binding.pinId}`)).length;
}

export default function App() {
  return (
    <WorkspaceProvider>
      <CloudProvider>
        <Shell />
      </CloudProvider>
    </WorkspaceProvider>
  );
}
