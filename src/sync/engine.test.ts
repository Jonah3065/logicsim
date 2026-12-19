import { describe, expect, it } from 'vitest';
import type { WorkspaceFile } from '../state/persist.ts';
import { EMPTY_SYNC, syncStep, type CloudPort, type Head, type SavedCopy, type SyncState } from './engine.ts';
import { liveHash, stableString, structuralHash } from './hash.ts';

function board(id: string, on = false): WorkspaceFile {
  return {
    kind: 'logicsim-workspace',
    version: 1,
    doc: {
      library: [],
      circuit: { components: [{ id, kind: 'toggle', x: 0, y: 0, on }], wires: [] },
      view: [{ kind: 'board' }],
    },
    memory: {},
  };
}

function withMemory(file: WorkspaceFile, q: 0 | 1): WorkspaceFile {
  return { ...file, memory: { [`board/${file.doc.circuit.components[0]?.id}`]: { q, prevClk: 0, phase: q, acc: 3 } } };
}

class FakePort implements CloudPort {
  head: Head | null = null;
  copies: SavedCopy[] = [];
  saves = 0;

  async getHead() {
    return this.head;
  }

  async save(expectedRev: string | null, file: WorkspaceFile) {
    this.saves += 1;
    if (!this.head) {
      if (expectedRev !== null) return { ok: false as const };
      this.head = { rev: 'r1', deviceName: 'Mac', file };
      return { ok: true as const, rev: 'r1' };
    }
    if (this.head.rev !== expectedRev) return { ok: false as const };
    const rev = `r${this.saves + 1}`;
    this.head = { rev, deviceName: 'Mac', file };
    return { ok: true as const, rev };
  }

  async listCopies() {
    return this.copies;
  }

  async addCopy(label: string, source: string, file: WorkspaceFile) {
    this.copies.push({ id: `c${this.copies.length}`, label, source, createdAt: 'now', file });
  }

  async deleteCopy(id: string) {
    this.copies = this.copies.filter((copy) => copy.id !== id);
  }
}

const idle = { starter: false, active: false, deviceLabel: 'Mac' };
const active = { starter: false, active: true, deviceLabel: 'iPhone' };

describe('stable hash', () => {
  it('ignores object key order and which chip is open', () => {
    expect(stableString({ b: 1, a: { d: 2, c: 3 } })).toBe(stableString({ a: { c: 3, d: 2 }, b: 1 }));
    const file = board('sw');
    const inside: WorkspaceFile = { ...file, doc: { ...file.doc, view: [{ kind: 'chip', icId: 'missing' }] } };
    expect(structuralHash(file)).toBe(structuralHash(inside));
    expect(structuralHash(board('other'))).not.toBe(structuralHash(file));
  });

  it('ignores clock phase when the stored output is unchanged', () => {
    const file = withMemory(board('sw'), 1);
    const phased = withMemory(board('sw'), 1);
    const memory = phased.memory['board/sw'];
    if (memory) phased.memory = { 'board/sw': { ...memory, phase: 0, acc: 99 } };
    expect(liveHash(file)).toBe(liveHash(phased));
    expect(liveHash(withMemory(board('sw'), 0))).not.toBe(liveHash(file));
  });
});

describe('syncStep', () => {
  it('uploads a saved Mac board when the cloud is empty and leaves a demo alone', async () => {
    const empty = new FakePort();
    const uploaded = await syncStep(EMPTY_SYNC, board('mac'), idle, empty);
    expect(uploaded.status).toMatch(/saved to the cloud/);
    expect(empty.head?.file.doc.circuit.components[0]?.id).toBe('mac');

    const demo = new FakePort();
    const waiting = await syncStep(EMPTY_SYNC, board('demo'), { ...idle, starter: true }, demo);
    expect(demo.saves).toBe(0);
    expect(waiting.apply).toBeUndefined();
  });

  it('loads the cloud board onto a phone that is still on the demo', async () => {
    const port = new FakePort();
    port.head = { rev: 'r9', deviceName: 'Mac', file: board('mac') };
    const result = await syncStep(EMPTY_SYNC, board('demo'), { starter: true, active: false, deviceLabel: 'iPhone' }, port);
    expect(result.apply?.doc.circuit.components[0]?.id).toBe('mac');
    expect(port.copies).toHaveLength(0);
    expect(port.saves).toBe(0);
  });

  it('keeps both boards when the Mac and the phone each have their own work', async () => {
    const port = new FakePort();
    port.head = { rev: 'r9', deviceName: 'iPhone', file: board('phone') };
    const result = await syncStep(EMPTY_SYNC, board('mac'), idle, port);
    expect(result.conflict?.remoteLabel).toBe('iPhone');
    expect(port.copies.map((copy) => copy.file.doc.circuit.components[0]?.id).sort()).toEqual(['mac', 'phone']);
    expect(port.saves).toBe(0);
    expect(port.head?.rev).toBe('r9');

    const again = await syncStep(result.state, board('mac'), idle, port);
    expect(again.conflict).toBeTruthy();
    expect(port.copies).toHaveLength(2);
  });

  it('pushes a one-sided edit and pulls a one-sided remote edit', async () => {
    const base = board('mac');
    const state: SyncState = {
      ...EMPTY_SYNC,
      baseRev: 'r1',
      baseStructural: structuralHash(base),
      baseLive: liveHash(base),
    };
    const port = new FakePort();
    port.head = { rev: 'r1', deviceName: 'Mac', file: base };
    const edited = board('mac', true);
    const pushed = await syncStep(state, edited, idle, port);
    expect(pushed.state.baseRev).not.toBe('r1');
    expect(port.head?.file.doc.circuit.components[0]?.on).toBe(true);

    const phone = new FakePort();
    phone.head = { rev: 'r4', deviceName: 'Mac', file: edited };
    const pulled = await syncStep(state, base, { ...idle, deviceLabel: 'iPhone' }, phone);
    expect(pulled.apply?.doc.circuit.components[0]?.on).toBe(true);
    expect(phone.saves).toBe(0);
  });

  it('does not let an idle clock overwrite the device you are playing on', async () => {
    const base = board('sw');
    const state: SyncState = {
      ...EMPTY_SYNC,
      baseRev: 'r1',
      baseStructural: structuralHash(base),
      baseLive: liveHash(base),
    };
    const port = new FakePort();
    port.head = { rev: 'r1', deviceName: 'Mac', file: base };
    const drifted = withMemory(base, 1);
    const idleDrift = await syncStep(state, drifted, idle, port);
    expect(idleDrift.apply).toBeUndefined();
    expect(port.saves).toBe(0);

    const playing = await syncStep(state, drifted, active, port);
    expect(playing.state.baseLive).toBe(liveHash(drifted));
    expect(port.saves).toBe(1);
  });

  it('pulls live play from the other device when this one is idle', async () => {
    const base = board('sw');
    const played = withMemory(base, 1);
    const state: SyncState = {
      ...EMPTY_SYNC,
      baseRev: 'r1',
      baseStructural: structuralHash(base),
      baseLive: liveHash(base),
    };
    const port = new FakePort();
    port.head = { rev: 'r2', deviceName: 'iPhone', file: played };
    const result = await syncStep(state, base, idle, port);
    expect(result.apply && liveHash(result.apply)).toBe(liveHash(played));
    expect(port.copies).toHaveLength(0);
  });
});
