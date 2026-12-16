import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { clearRegisteredPushToken, getRegisteredPushToken, registerForPushNotifications } from '../lib/notifications';
import { API_URL, demoHost, loadSession, post, Role, saveSession, setOnUnauthorised, setToken } from './client';

interface SessionCtx {
  ready: boolean;
  role: Role | null;
  token: string | null;
  signIn: (role: Role, token: string) => Promise<void>;
  signOut: () => Promise<void>;
}

const Ctx = createContext<SessionCtx | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [s, setS] = useState<{ role: Role; token: string } | null>(null);

  const signOut = useCallback(async () => {
    const role = s?.role;
    const pushToken = getRegisteredPushToken();
    clearRegisteredPushToken();
    if (role) post(`/${role}/logout`, pushToken ? { pushToken } : {}).catch(() => {});
    setToken(null);
    setS(null);
    await saveSession(null);
  }, [s]);

  useEffect(() => {
    const demo = demoHost();
    if (demo) {
      // Demo: start fresh each time (the sample data lives only in this page).
      demo.ready.then((acc: any) => {
        if (acc?.start) {
          setToken(acc.start.token);
          setS(acc.start);
        }
        setReady(true);
      });
      return;
    }
    loadSession().then((x) => {
      if (x) {
        setToken(x.token);
        setS(x);
      }
      setReady(true);
    });
  }, []);

  useEffect(() => {
    setOnUnauthorised(() => {
      setToken(null);
      setS(null);
      saveSession(null);
    });
  }, []);

  const signIn = useCallback(async (role: Role, token: string) => {
    setToken(token);
    setS({ role, token });
    await saveSession({ role, token });
  }, []);

  // Demo page buttons ("switch to parent / child / teacher").
  useEffect(() => {
    if (!demoHost()) return;
    (globalThis as any).__peerpodSwitch = (role: Role | null, token?: string) => {
      setS(null);
      setToken(null);
      setTimeout(() => {
        if (role && token) {
          setToken(token);
          setS({ role, token });
        }
      }, 0);
    };
  }, []);

  useEffect(() => {
    if (!s?.role || !s?.token) return;
    registerForPushNotifications(s.role).catch(() => {});
  }, [s?.role, s?.token]);

  return <Ctx.Provider value={{ ready, role: s?.role ?? null, token: s?.token ?? null, signIn, signOut }}>{children}</Ctx.Provider>;
}

export function useSession() {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSession outside SessionProvider');
  return c;
}

// Live updates from the server. Calls `onEvent` for each event and reconnects
// automatically if the connection drops.
export function useRealtime(onEvent: (e: { type: string; [k: string]: unknown }) => void) {
  const { token } = useSession();
  const handler = useRef(onEvent);
  useEffect(() => {
    handler.current = onEvent;
  });
  useEffect(() => {
    if (!token) return;
    const demo = demoHost();
    if (demo) {
      let off: (() => void) | null = null;
      let gone = false;
      demo.subscribe(token, (e) => handler.current(e)).then((u) => (gone ? u() : (off = u)));
      return () => {
        gone = true;
        off?.();
      };
    }
    let ws: WebSocket | null = null;
    let closed = false;
    let retry: ReturnType<typeof setTimeout>;
    const connect = () => {
      ws = new WebSocket(API_URL.replace(/^http/, 'ws') + `/realtime?token=${encodeURIComponent(token)}`);
      ws.onmessage = (m) => {
        try {
          handler.current(JSON.parse(String(m.data)));
        } catch {}
      };
      ws.onclose = () => {
        if (!closed) retry = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, [token]);
}

// Small helper: load data, reload on demand, track errors.
export function useLoad<T>(fn: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });
  const depsKey = JSON.stringify(deps);
  const reload = useCallback(async () => {
    try {
      setError(null);
      setData(await fnRef.current());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [depsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    let active = true;
    fnRef
      .current()
      .then((res) => {
        if (active) {
          setError(null);
          setData(res);
        }
      })
      .catch((e) => {
        if (active) setError((e as Error).message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [depsKey]);
  return { data, error, loading, reload, setData };
}
