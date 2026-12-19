import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { useWorkspace } from '../state/workspace.tsx';
import { clearStoredConfig, readBuildConfig, readCloudConfig, storeCloudConfig, type CloudConfig } from '../sync/config.ts';
import { deviceId, deviceLabel } from '../sync/device.ts';
import { EMPTY_SYNC, syncStep, type CloudPort, type SavedCopy, type SyncState } from '../sync/engine.ts';
import { liveHash, structuralHash } from '../sync/hash.ts';
import { createSupabasePort, getClient } from '../sync/supabasePort.ts';

const SYNC_PREFIX = 'logicsim.sync.v1.';

interface ConflictPrompt {
  key: string;
  localLabel: string;
  remoteLabel: string;
}

interface CloudApi {
  status: string;
  email: string | null;
  configured: boolean;
  paused: boolean;
  open: boolean;
  setOpen: (open: boolean) => void;
  copies: SavedCopy[];
  refreshCopies: () => Promise<void>;
  saveConfig: (url: string, anonKey: string) => string | null;
  clearConfig: () => void;
  signIn: (email: string, password: string) => Promise<string | null>;
  signUp: (email: string, password: string) => Promise<string | null>;
  sendReset: (email: string) => Promise<string | null>;
  setPassword: (password: string) => Promise<string | null>;
  signOut: () => Promise<void>;
  chooseLocal: () => Promise<void>;
  chooseRemote: () => Promise<void>;
  decideLater: () => void;
  openCopy: (id: string) => Promise<string | null>;
  deleteCopy: (id: string) => Promise<string | null>;
  recovery: boolean;
}

const CloudContext = createContext<CloudApi | null>(null);

export function useCloud(): CloudApi {
  const api = useContext(CloudContext);
  if (!api) throw new Error('Cloud sync is missing');
  return api;
}

function loadSync(userId: string): SyncState {
  try {
    const raw = localStorage.getItem(SYNC_PREFIX + userId);
    if (!raw) return { ...EMPTY_SYNC };
    const parsed = JSON.parse(raw) as Partial<SyncState>;
    const hold = parsed.hold;
    return {
      baseRev: typeof parsed.baseRev === 'string' ? parsed.baseRev : null,
      baseStructural: typeof parsed.baseStructural === 'string' ? parsed.baseStructural : null,
      baseLive: typeof parsed.baseLive === 'string' ? parsed.baseLive : null,
      hold:
        hold && typeof hold.cloudRev === 'string' && typeof hold.localStructural === 'string'
          ? { cloudRev: hold.cloudRev, localStructural: hold.localStructural }
          : null,
      later: parsed.later === true,
      copiesSaved: parsed.copiesSaved === true,
    };
  } catch {
    return { ...EMPTY_SYNC };
  }
}

function saveSync(userId: string, state: SyncState) {
  localStorage.setItem(SYNC_PREFIX + userId, JSON.stringify(state));
}

function redirectTo(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

function friendlyAuth(message: string): string {
  if (/invalid login/i.test(message)) return 'That email and password did not match.';
  if (/already registered|already been registered/i.test(message)) return 'That email already has an account. Sign in instead.';
  if (/password/i.test(message) && /least|short|weak/i.test(message)) return 'Use a password of at least 6 characters.';
  return message;
}

export function CloudProvider({ children }: { children: ReactNode }) {
  const workspace = useWorkspace();
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const [config, setConfig] = useState<CloudConfig | null>(() => readCloudConfig());
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState('Saved on this device');
  const [open, setOpen] = useState(false);
  const [copies, setCopies] = useState<SavedCopy[]>([]);
  const [conflict, setConflict] = useState<ConflictPrompt | null>(null);
  const [paused, setPaused] = useState(false);
  const [recovery, setRecovery] = useState(() => window.location.hash.includes('type=recovery'));
  const syncRef = useRef<SyncState>({ ...EMPTY_SYNC });
  const running = useRef(false);
  const alive = useRef(true);
  const userId = session?.user.id ?? null;
  const port = useMemo<CloudPort | null>(() => {
    if (!config || !userId) return null;
    return createSupabasePort(config, userId, deviceId(), deviceLabel());
  }, [config, userId]);
  const portRef = useRef(port);
  portRef.current = port;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  useEffect(() => {
    if (!config) return;
    const supabase = getClient(config);
    void supabase.auth.getSession().then(({ data }) => {
      if (alive.current) setSession(data.session);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, next) => {
      setSession(next);
      if (next && window.location.hash.includes('type=recovery')) setRecovery(true);
    });
    return () => data.subscription.unsubscribe();
  }, [config]);

  useEffect(() => {
    if (!userId) {
      syncRef.current = { ...EMPTY_SYNC };
      return;
    }
    syncRef.current = loadSync(userId);
  }, [userId]);

  useEffect(() => {
    if (!port || !userId) return;
    const remembered = userId;
    const tick = async () => {
      if (running.current) return;
      const currentPort = portRef.current;
      if (!currentPort) return;
      running.current = true;
      try {
        const api = workspaceRef.current;
        const file = api.captureFile();
        const result = await syncStep(
          syncRef.current,
          file,
          { starter: api.starter, active: api.recentlyActive(), deviceLabel: deviceLabel() },
          currentPort,
        );
        if (!alive.current) return;
        let next = result.state;
        if (result.apply) {
          const applied = api.applyRemote(result.apply);
          if (!applied) {
            setStatus('The cloud board could not be read. This device kept its copy.');
            return;
          }
          const adopted = api.captureFile();
          next = { ...next, baseStructural: structuralHash(adopted), baseLive: liveHash(adopted) };
          if (structuralHash(adopted) !== structuralHash(result.apply) || liveHash(adopted) !== liveHash(result.apply)) {
            const saved = await currentPort.save(next.baseRev, adopted);
            if (saved.ok) next = { ...next, baseRev: saved.rev, hold: null, later: false, copiesSaved: false };
          }
        }
        syncRef.current = next;
        saveSync(remembered, next);
        setPaused(!!next.hold);
        setStatus((prev) => (prev === result.status ? prev : result.status));
        if (result.conflict && next.hold) {
          const key = `${next.hold.cloudRev}:${next.hold.localStructural}`;
          setConflict((current) =>
            current?.key === key ? current : { key, localLabel: result.conflict?.localLabel ?? 'This device', remoteLabel: result.conflict?.remoteLabel ?? 'Other device' },
          );
        } else if (!next.hold) {
          setConflict(null);
        }
      } catch (err) {
        if (alive.current) setStatus(err instanceof Error ? err.message : 'Could not sync.');
      } finally {
        running.current = false;
      }
    };
    const timer = window.setInterval(() => void tick(), 2000);
    const onShow = () => {
      if (document.visibilityState === 'hidden' && workspaceRef.current.recentlyActive()) void tick();
    };
    void tick();
    const onOnline = () => void tick();
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('online', onOnline);
    const supabase = config ? getClient(config) : null;
    const channel = supabase
      ?.channel(`workspace-${remembered}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'workspaces', filter: `user_id=eq.${remembered}` }, () => {
        void tick();
      })
      .subscribe();
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onShow);
      window.removeEventListener('online', onOnline);
      if (channel && supabase) void supabase.removeChannel(channel);
    };
  }, [port, userId, config]);

  const refreshCopies = async () => {
    const current = portRef.current;
    if (!current) {
      setCopies([]);
      return;
    }
    setCopies(await current.listCopies());
  };

  useEffect(() => {
    if (open) void refreshCopies().catch(() => setCopies([]));
    // refreshCopies reads the latest port ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, userId]);

  const api = useMemo<CloudApi>(() => {
    const requirePort = () => {
      const current = portRef.current;
      if (!current) throw new Error('Sign in before syncing.');
      return current;
    };
    return {
      status,
      email: session?.user.email ?? null,
      configured: !!config,
      paused,
      open,
      setOpen,
      copies,
      refreshCopies,
      recovery,
      saveConfig: (url, anonKey) => {
        const saved = storeCloudConfig(url, anonKey);
        if (!saved) return 'Paste the Project URL and the anon public key from Supabase.';
        setConfig(saved);
        setStatus('Cloud project saved on this device.');
        return null;
      },
      clearConfig: () => {
        clearStoredConfig();
        setConfig(readBuildConfig());
        setSession(null);
      },
      signIn: async (email, password) => {
        if (!config) return 'Add the Supabase project keys first.';
        const { error } = await getClient(config).auth.signInWithPassword({ email: email.trim(), password });
        if (error) return friendlyAuth(error.message);
        setStatus('Signed in. Checking your boards.');
        return null;
      },
      signUp: async (email, password) => {
        if (!config) return 'Add the Supabase project keys first.';
        if (password.length < 6) return 'Use a password of at least 6 characters.';
        const { data, error } = await getClient(config).auth.signUp({
          email: email.trim(),
          password,
          options: { emailRedirectTo: redirectTo() },
        });
        if (error) return friendlyAuth(error.message);
        if (!data.session) return 'Check your email and confirm the account, then sign in. You can turn off email confirmation in Supabase so this step is skipped.';
        setStatus('Account created. Your boards will upload if this device is the one with your work.');
        return null;
      },
      sendReset: async (email) => {
        if (!config) return 'Add the Supabase project keys first.';
        const { error } = await getClient(config).auth.resetPasswordForEmail(email.trim(), { redirectTo: redirectTo() });
        if (error) return friendlyAuth(error.message);
        return null;
      },
      setPassword: async (password) => {
        if (!config) return 'Add the Supabase project keys first.';
        if (password.length < 6) return 'Use a password of at least 6 characters.';
        const { error } = await getClient(config).auth.updateUser({ password });
        if (error) return friendlyAuth(error.message);
        setRecovery(false);
        window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
        return null;
      },
      signOut: async () => {
        if (config) await getClient(config).auth.signOut();
        setSession(null);
        setConflict(null);
        setStatus('Signed out. This device kept its board.');
      },
      chooseLocal: async () => {
        const currentPort = requirePort();
        const head = await currentPort.getHead();
        const file = workspaceRef.current.captureFile();
        const saved = await currentPort.save(head?.rev ?? null, file);
        if (!saved.ok) {
          setStatus('The other device saved again. Both copies are still kept.');
          return;
        }
        const next: SyncState = {
          baseRev: saved.rev,
          baseStructural: structuralHash(file),
          baseLive: liveHash(file),
          hold: null,
          later: false,
          copiesSaved: false,
        };
        syncRef.current = next;
        if (userId) saveSync(userId, next);
        setConflict(null);
        setPaused(false);
        setStatus('This device is now the shared board. The other copy is in Saved copies.');
        void refreshCopies();
      },
      chooseRemote: async () => {
        const currentPort = requirePort();
        const head = await currentPort.getHead();
        if (!head) return;
        if (!workspaceRef.current.applyRemote(head.file)) {
          setStatus('The other board could not be read. This device kept its copy.');
          return;
        }
        const adopted = workspaceRef.current.captureFile();
        const next: SyncState = {
          baseRev: head.rev,
          baseStructural: structuralHash(adopted),
          baseLive: liveHash(adopted),
          hold: null,
          later: false,
          copiesSaved: false,
        };
        syncRef.current = next;
        if (userId) saveSync(userId, next);
        setConflict(null);
        setPaused(false);
        setStatus("Opened the other device's board. This device's copy is in Saved copies.");
        void refreshCopies();
      },
      decideLater: () => {
        const next = { ...syncRef.current, later: true };
        syncRef.current = next;
        if (userId) saveSync(userId, next);
        setConflict(null);
        setOpen(false);
        setPaused(true);
        setStatus('Sync is paused. Both copies are saved. Open Cloud to choose one.');
      },
      openCopy: async (id) => {
        const currentPort = requirePort();
        const found = (await currentPort.listCopies()).find((copy) => copy.id === id);
        if (!found) return 'That copy is no longer in the cloud.';
        const current = workspaceRef.current.captureFile();
        const different = structuralHash(current) !== structuralHash(found.file) || liveHash(current) !== liveHash(found.file);
        if (different) {
          const agreed = window.confirm('Open this copy on both devices? The board you have open now will be saved as a copy first.');
          if (!agreed) return null;
          await currentPort.addCopy(`Before opening ${found.label}`, deviceLabel(), current);
        }
        const head = await currentPort.getHead();
        const saved = await currentPort.save(head?.rev ?? null, found.file);
        if (!saved.ok) return 'Could not switch yet. Your current board is still here, and a copy was kept.';
        workspaceRef.current.applyRemote(found.file);
        const next: SyncState = {
          baseRev: saved.rev,
          baseStructural: structuralHash(found.file),
          baseLive: liveHash(found.file),
          hold: null,
          later: false,
          copiesSaved: false,
        };
        syncRef.current = next;
        if (userId) saveSync(userId, next);
        setConflict(null);
        setPaused(false);
        setStatus('Opened that saved copy on this device.');
        await refreshCopies();
        return null;
      },
      deleteCopy: async (id) => {
        const agreed = window.confirm('Delete this saved copy? The board you have open is not deleted.');
        if (!agreed) return null;
        await requirePort().deleteCopy(id);
        await refreshCopies();
        return null;
      },
    };
    // refreshCopies and the port ref stay current. userId is read for storage.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, session, config, open, copies, recovery, userId, paused]);

  return (
    <CloudContext.Provider value={api}>
      {children}
      {conflict && (
        <div className="modal-backdrop cloud-layer" role="presentation">
          <div className="modal cloud-modal" role="dialog" aria-labelledby="conflict-title">
            <h2 id="conflict-title">Both copies are saved</h2>
            <p>
              {conflict.localLabel} and {conflict.remoteLabel} each changed the board. LogicSim did not delete either one.
            </p>
            <div className="button-stack">
              <button type="button" className="primary" onClick={() => void api.chooseLocal()}>
                Use this device's board everywhere
              </button>
              <button type="button" onClick={() => void api.chooseRemote()}>
                Use {conflict.remoteLabel}'s board here
              </button>
              <button type="button" onClick={api.decideLater}>
                Decide later
              </button>
            </div>
            <p className="muted">Saved copies stay in Cloud until you delete one.</p>
          </div>
        </div>
      )}
    </CloudContext.Provider>
  );
}

export function CloudButton() {
  const cloud = useCloud();
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const builtIn = readBuildConfig();

  const run = async (work: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      setMessage(await work());
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={cloud.paused ? 'is-paused' : undefined} onClick={() => cloud.setOpen(true)} title={cloud.status}>
        Cloud
      </button>
      {cloud.open && (
        <div className="modal-backdrop cloud-layer" role="presentation" onMouseDown={() => cloud.setOpen(false)}>
          <div
            className="modal cloud-modal"
            role="dialog"
            aria-labelledby="cloud-title"
            onMouseDown={(event) => event.stopPropagation()}
          >
            <h2 id="cloud-title">Cloud</h2>
            <p className="muted">{cloud.status}</p>
            {!cloud.configured && (
              <>
                <p>Paste the Project URL and the anon public key. Do not paste the service_role key.</p>
                <label className="field">
                  <span>Project URL</span>
                  <input value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://xxxx.supabase.co" autoCapitalize="none" autoCorrect="off" />
                </label>
                <label className="field">
                  <span>Anon public key</span>
                  <input value={anonKey} onChange={(event) => setAnonKey(event.target.value)} autoCapitalize="none" autoCorrect="off" />
                </label>
                <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => cloud.saveConfig(url, anonKey))}>
                  Save cloud project
                </button>
              </>
            )}
            {cloud.configured && !cloud.email && (
              <>
                <p>Sign in with the same email on your Mac and your iPhone. Your current board stays on this device either way.</p>
                {cloud.recovery && (
                  <label className="field">
                    <span>New password</span>
                    <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
                  </label>
                )}
                {!cloud.recovery && (
                  <>
                    <label className="field">
                      <span>Email</span>
                      <input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoCapitalize="none" autoCorrect="off" />
                    </label>
                    <label className="field">
                      <span>Password</span>
                      <input type="password" value={password} onChange={(event) => setPassword(event.target.value)} />
                    </label>
                  </>
                )}
                <div className="modal-actions">
                  {cloud.recovery ? (
                    <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => cloud.setPassword(password))}>
                      Save password
                    </button>
                  ) : (
                    <>
                      <button type="button" className="primary" disabled={busy} onClick={() => void run(async () => cloud.signIn(email, password))}>
                        Sign in
                      </button>
                      <button type="button" disabled={busy} onClick={() => void run(async () => cloud.signUp(email, password))}>
                        Create account
                      </button>
                    </>
                  )}
                </div>
                {!cloud.recovery && (
                  <button type="button" disabled={busy || !email} onClick={() => void run(async () => {
                    const error = await cloud.sendReset(email);
                    return error ?? 'Reset link sent. Open it on this device.';
                  })}>
                    Email me a reset link
                  </button>
                )}
                {!builtIn && (
                  <button type="button" onClick={cloud.clearConfig}>
                    Use a different project
                  </button>
                )}
              </>
            )}
            {cloud.email && (
              <>
                <p>Signed in as {cloud.email}. Export and Import still work.</p>
                <button type="button" onClick={() => void cloud.signOut()}>
                  Sign out
                </button>
                <h3>Saved copies</h3>
                {cloud.copies.length === 0 && <p className="muted">No extra copies. A copy appears when both devices change the same board.</p>}
                <ul className="copy-list">
                  {cloud.copies.map((copy) => (
                    <li key={copy.id}>
                      <span>{copy.label}</span>
                      <button type="button" onClick={() => void run(async () => cloud.openCopy(copy.id))}>
                        Open
                      </button>
                      <button type="button" className="danger" onClick={() => void run(async () => cloud.deleteCopy(copy.id))}>
                        Delete
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {message && <p className="warn-text">{message}</p>}
            <div className="modal-actions">
              <span className="spacer" />
              <button type="button" onClick={() => cloud.setOpen(false)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function SyncBanner() {
  const cloud = useCloud();
  if (!cloud.paused) return null;
  return (
    <div className="sync-banner">
      <span>Sync is paused so neither board gets overwritten.</span>
      <button type="button" onClick={() => cloud.setOpen(true)}>
        Choose a board
      </button>
    </div>
  );
}
