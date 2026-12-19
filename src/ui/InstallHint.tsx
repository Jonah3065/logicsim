import { useState } from 'react';

const HINT_KEY = 'logicsim.install-hint.v1';

function iphoneBrowser(): boolean {
  const ios = /iPhone|iPad/.test(navigator.userAgent);
  const standalone =
    window.matchMedia('(display-mode: standalone)').matches ||
    ('standalone' in navigator && (navigator as { standalone?: boolean }).standalone === true);
  return ios && !standalone;
}

/** Safari on iPhone does not show an install button. Share → Add to Home Screen does. */
export function InstallHint() {
  const [open, setOpen] = useState(() => {
    if (!iphoneBrowser()) return false;
    try {
      return localStorage.getItem(HINT_KEY) !== 'hide';
    } catch {
      return true;
    }
  });
  if (!open) return null;
  return (
    <div className="install-hint">
      <span>To open LogicSim like an app, tap Share, then Add to Home Screen.</span>
      <button
        type="button"
        onClick={() => {
          try {
            localStorage.setItem(HINT_KEY, 'hide');
          } catch {
            // The hint can still close for this visit.
          }
          setOpen(false);
        }}
      >
        OK
      </button>
    </div>
  );
}
