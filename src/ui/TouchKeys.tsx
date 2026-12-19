import { currentCircuit } from '../state/doc.ts';
import { useWorkspace } from '../state/workspace.tsx';
import { keyLabel } from './keys.ts';

/** On-screen stand-ins for Keyboard Key parts, so Pong works without a hardware keyboard. */
export function TouchKeys() {
  const api = useWorkspace();
  const circuit = currentCircuit(api.doc);
  const groups = new Map<string, { label: string; ids: string[] }>();
  for (const comp of circuit.components) {
    if (comp.kind !== 'key') continue;
    const code = comp.keyCode || 'Space';
    const existing = groups.get(code);
    if (existing) existing.ids.push(comp.id);
    else groups.set(code, { label: comp.label || keyLabel(code), ids: [comp.id] });
  }
  if (groups.size === 0) return null;
  return (
    <div className={groups.size <= 2 ? 'touch-keys few' : 'touch-keys'}>
      {[...groups.entries()].map(([code, group]) => (
        <button
          key={code}
          type="button"
          onContextMenu={(event) => event.preventDefault()}
          onPointerDown={(event) => {
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            for (const id of group.ids) api.pressButton(id);
          }}
          onPointerUp={() => {
            for (const id of group.ids) api.releaseButton(id);
          }}
          onPointerCancel={() => {
            for (const id of group.ids) api.releaseButton(id);
          }}
        >
          {group.label}
        </button>
      ))}
    </div>
  );
}
