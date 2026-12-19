import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { parseWorkspace, type WorkspaceFile } from '../state/persist.ts';
import type { CloudConfig } from './config.ts';
import type { CloudPort, Head, SavedCopy } from './engine.ts';

let client: SupabaseClient | null = null;
let clientKey = '';

export function getClient(config: CloudConfig): SupabaseClient {
  const key = `${config.url}\n${config.anonKey}`;
  if (!client || clientKey !== key) {
    client = createClient(config.url, config.anonKey, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true,
      },
    });
    clientKey = key;
  }
  return client;
}

interface HeadRow {
  rev: string;
  device_name: string;
  payload: unknown;
}

interface CopyRow {
  id: string;
  label: string;
  source_device: string;
  created_at: string;
  payload: unknown;
}

function asFile(payload: unknown): WorkspaceFile | null {
  const parsed = parseWorkspace(payload);
  if (!parsed) return null;
  const file: WorkspaceFile = { kind: 'logicsim-workspace', version: 1, doc: parsed.doc, memory: parsed.memory };
  const screens = payload && typeof payload === 'object' ? (payload as { screens?: WorkspaceFile['screens'] }).screens : undefined;
  if (screens && Object.keys(screens).length > 0) file.screens = screens;
  return file;
}

export function createSupabasePort(config: CloudConfig, userId: string, device: string, deviceLabel: string): CloudPort {
  const supabase = getClient(config);

  return {
    async getHead() {
      const { data, error } = await supabase
        .from('workspaces')
        .select('rev, device_name, payload')
        .eq('user_id', userId)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const row = data as HeadRow;
      const file = asFile(row.payload);
      if (!file) throw new Error('The cloud board could not be read.');
      const head: Head = { rev: row.rev, deviceName: row.device_name || 'Other device', file };
      return head;
    },

    async save(expectedRev, file) {
      const nextRev = crypto.randomUUID();
      const { data, error } = await supabase.rpc('save_workspace', {
        expected_rev: expectedRev,
        next_rev: nextRev,
        device,
        device_label: deviceLabel,
        body: file,
      });
      if (error) throw new Error(error.message);
      const result = data as { ok?: boolean; rev?: string } | null;
      if (result?.ok && typeof result.rev === 'string') return { ok: true, rev: result.rev };
      return { ok: false };
    },

    async listCopies() {
      const { data, error } = await supabase
        .from('workspace_copies')
        .select('id, label, source_device, created_at, payload')
        .eq('user_id', userId)
        .order('created_at', { ascending: false });
      if (error) throw new Error(error.message);
      const copies: SavedCopy[] = [];
      for (const row of (data ?? []) as CopyRow[]) {
        const file = asFile(row.payload);
        if (!file) continue;
        copies.push({
          id: row.id,
          label: row.label,
          source: row.source_device,
          createdAt: row.created_at,
          file,
        });
      }
      return copies;
    },

    async addCopy(label, source, file) {
      const { error } = await supabase.from('workspace_copies').insert({
        user_id: userId,
        label,
        source_device: source,
        reason: 'conflict',
        payload: file,
      });
      if (error) throw new Error(error.message);
    },

    async deleteCopy(id) {
      const { error } = await supabase.from('workspace_copies').delete().eq('id', id).eq('user_id', userId);
      if (error) throw new Error(error.message);
    },
  };
}
