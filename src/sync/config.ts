const CONFIG_KEY = 'logicsim.cloud.v1';

export interface CloudConfig {
  url: string;
  anonKey: string;
}

function clean(url: string, anonKey: string): CloudConfig | null {
  const trimmedUrl = url.trim().replace(/\/+$/, '');
  const trimmedKey = anonKey.trim();
  if (!trimmedUrl.startsWith('https://') || trimmedKey.length < 20) return null;
  return { url: trimmedUrl, anonKey: trimmedKey };
}

export function readBuildConfig(): CloudConfig | null {
  const url = import.meta.env.VITE_SUPABASE_URL ?? '';
  const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY ?? '';
  return clean(url, anonKey);
}

export function readStoredConfig(): CloudConfig | null {
  try {
    const raw = localStorage.getItem(CONFIG_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { url?: unknown; anonKey?: unknown };
    if (typeof parsed.url !== 'string' || typeof parsed.anonKey !== 'string') return null;
    return clean(parsed.url, parsed.anonKey);
  } catch {
    return null;
  }
}

/** A key typed into the app wins, so a phone can be set up without rebuilding. */
export function readCloudConfig(): CloudConfig | null {
  return readStoredConfig() ?? readBuildConfig();
}

export function storeCloudConfig(url: string, anonKey: string): CloudConfig | null {
  const config = clean(url, anonKey);
  if (!config) return null;
  localStorage.setItem(CONFIG_KEY, JSON.stringify(config));
  return config;
}

export function clearStoredConfig() {
  localStorage.removeItem(CONFIG_KEY);
}
