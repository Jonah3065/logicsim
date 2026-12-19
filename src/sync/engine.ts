import type { WorkspaceFile } from '../state/persist.ts';
import { liveHash, structuralHash } from './hash.ts';

export interface SavedCopy {
  id: string;
  label: string;
  source: string;
  createdAt: string;
  file: WorkspaceFile;
}

export interface Head {
  rev: string;
  deviceName: string;
  file: WorkspaceFile;
}

export interface CloudPort {
  getHead(): Promise<Head | null>;
  /** Write only when `expectedRev` is still the cloud revision. Null inserts the first row. */
  save(expectedRev: string | null, file: WorkspaceFile): Promise<{ ok: true; rev: string } | { ok: false }>;
  listCopies(): Promise<SavedCopy[]>;
  addCopy(label: string, source: string, file: WorkspaceFile): Promise<void>;
  deleteCopy(id: string): Promise<void>;
}

export interface SyncState {
  baseRev: string | null;
  baseStructural: string | null;
  baseLive: string | null;
  hold: { cloudRev: string; localStructural: string } | null;
  later: boolean;
  copiesSaved: boolean;
}

export const EMPTY_SYNC: SyncState = {
  baseRev: null,
  baseStructural: null,
  baseLive: null,
  hold: null,
  later: false,
  copiesSaved: false,
};

export interface StepResult {
  state: SyncState;
  status: string;
  /** Load this file. The caller keeps the local view when it still makes sense. */
  apply?: WorkspaceFile;
  conflict?: { localLabel: string; remoteLabel: string; remote: WorkspaceFile };
}

function stamp(): string {
  return new Date().toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function fileKey(file: WorkspaceFile): string {
  return `${structuralHash(file)}:${liveHash(file)}`;
}

async function keepBoth(port: CloudPort, localFile: WorkspaceFile, head: Head, deviceLabel: string) {
  const copies = await port.listCopies();
  const have = new Set(copies.map((copy) => fileKey(copy.file)));
  const localLabel = deviceLabel || 'This device';
  const remoteLabel = head.deviceName || 'Other device';
  if (!have.has(fileKey(localFile))) {
    await port.addCopy(`${localLabel} · ${stamp()}`, localLabel, localFile);
    have.add(fileKey(localFile));
  }
  if (!have.has(fileKey(head.file))) {
    await port.addCopy(`${remoteLabel} · ${stamp()}`, remoteLabel, head.file);
  }
}

function conflictResult(
  state: SyncState,
  head: Head,
  localStructural: string,
  deviceLabel: string,
): StepResult {
  return {
    state: {
      ...state,
      hold: { cloudRev: head.rev, localStructural },
      later: false,
      copiesSaved: true,
    },
    status: 'Both devices changed this board. Both copies are saved.',
    conflict: {
      localLabel: deviceLabel || 'This device',
      remoteLabel: head.deviceName || 'Other device',
      remote: head.file,
    },
  };
}

function pulled(head: Head, status: string): StepResult {
  return {
    state: {
      baseRev: head.rev,
      baseStructural: structuralHash(head.file),
      baseLive: liveHash(head.file),
      hold: null,
      later: false,
      copiesSaved: false,
    },
    apply: head.file,
    status,
  };
}

async function pushed(
  port: CloudPort,
  expectedRev: string | null,
  file: WorkspaceFile,
  structural: string,
  live: string,
  status: string,
  previous: SyncState,
): Promise<StepResult> {
  const saved = await port.save(expectedRev, file);
  if (!saved.ok) return { state: previous, status: 'The other device saved at the same time. Checking again.' };
  return {
    state: {
      baseRev: saved.rev,
      baseStructural: structural,
      baseLive: live,
      hold: null,
      later: false,
      copiesSaved: false,
    },
    status,
  };
}

function statusFor(err: unknown): string {
  const message = err instanceof Error ? err.message : '';
  if (/save_workspace|schema cache|relation|permission|JWT|row-level|PGRST/i.test(message)) {
    return 'Cloud setup is missing a step. Run the SQL from the setup guide, then try again.';
  }
  return 'Offline. This device kept your board and will sync when it reconnects.';
}

/**
 * One sync pass. A structural conflict saves both boards and waits.
 * Live simulation state follows the device you are using, and an idle device
 * does not push clock noise back over that.
 */
export async function syncStep(
  state: SyncState,
  localFile: WorkspaceFile,
  local: { starter: boolean; active: boolean; deviceLabel: string },
  port: CloudPort,
): Promise<StepResult> {
  try {
    const head = await port.getHead();
    const structural = structuralHash(localFile);
    const live = liveHash(localFile);
    const holdMatches =
      !!state.hold && !!head && state.hold.cloudRev === head.rev && state.hold.localStructural === structural;

    if (state.hold && holdMatches && head) {
      if (!state.copiesSaved) await keepBoth(port, localFile, head, local.deviceLabel);
      const next = { ...state, copiesSaved: true, hold: state.hold };
      if (state.later) {
        return { state: next, status: 'Sync is paused. Both copies are saved. Open Cloud to choose one.' };
      }
      return {
        state: next,
        status: 'Both devices changed this board. Both copies are saved.',
        conflict: {
          localLabel: local.deviceLabel || 'This device',
          remoteLabel: head.deviceName || 'Other device',
          remote: head.file,
        },
      };
    }

    const current: SyncState = state.hold && !holdMatches ? { ...state, hold: null, later: false, copiesSaved: false } : state;

    if (!head) {
      if (local.starter) {
        return { state: current, status: 'Signed in. This demo stays here until you edit, or until your other device has a board.' };
      }
      return pushed(port, null, localFile, structural, live, 'Your boards and chips are saved to the cloud.', current);
    }

    if (structuralHash(head.file) === structural && liveHash(head.file) === live) {
      return {
        state: {
          baseRev: head.rev,
          baseStructural: structural,
          baseLive: live,
          hold: null,
          later: false,
          copiesSaved: false,
        },
        status: 'Synced.',
      };
    }

    const never = current.baseRev === null || current.baseStructural === null || current.baseLive === null;
    const headStructural = structuralHash(head.file);
    const headLive = liveHash(head.file);

    if (never) {
      if (headStructural !== structural) {
        if (local.starter) return pulled(head, 'Loaded your cloud board.');
        await keepBoth(port, localFile, head, local.deviceLabel);
        return conflictResult(current, head, structural, local.deviceLabel);
      }
      if (local.active && !local.starter) {
        return pushed(port, head.rev, localFile, structural, live, 'Synced.', current);
      }
      return pulled(head, 'Loaded your cloud board.');
    }

    const localStructDirty = structural !== current.baseStructural;
    const cloudStructDirty = headStructural !== current.baseStructural;

    if (localStructDirty && cloudStructDirty && headStructural !== structural) {
      await keepBoth(port, localFile, head, local.deviceLabel);
      return conflictResult(current, head, structural, local.deviceLabel);
    }

    if (cloudStructDirty && !localStructDirty) return pulled(head, 'Updated from your other device.');

    if (localStructDirty && headStructural === current.baseStructural) {
      return pushed(port, head.rev, localFile, structural, live, 'Synced.', current);
    }

    if (headStructural === structural && headLive !== live) {
      const cloudLiveChanged = headLive !== current.baseLive;
      const localLiveChanged = live !== current.baseLive;
      if (local.active && localLiveChanged) return pushed(port, head.rev, localFile, structural, live, 'Synced.', current);
      if (cloudLiveChanged) return pulled(head, 'Synced.');
      return { state: current, status: 'Synced.' };
    }

    return { state: current, status: 'Synced.' };
  } catch (err) {
    return { state, status: statusFor(err) };
  }
}
