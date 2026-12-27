import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';

// Server address. Set EXPO_PUBLIC_API_URL when building (see README).
// On a phone, "localhost" means the phone itself, so use your computer's
// network address in development, e.g. http://192.168.1.20:4000
export const API_URL = (process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000').replace(/\/$/, '');

// DEMO builds (EXPO_PUBLIC_DEMO=1) run the real Peerpod server inside the web page
// with sample data (see demo/README.md). Nothing leaves the browser.
export const DEMO = process.env.EXPO_PUBLIC_DEMO === '1';
type DemoHost = {
  ready: Promise<unknown>;
  fetch: (url: string, init?: RequestInit) => Promise<Response>;
  subscribe: (token: string, fn: (e: any) => void) => Promise<() => void>;
};
export const demoHost = (): DemoHost | null => (DEMO ? ((globalThis as any).__peerpodDemo ?? null) : null);

// fetch() that goes to the in-page server in demo builds.
export async function apiFetch(url: string, init?: RequestInit): Promise<Response> {
  const d = demoHost();
  if (d) {
    await d.ready;
    return d.fetch(url, init);
  }
  return fetch(url, init);
}

export type Role = 'parent' | 'child' | 'teacher' | 'school-admin';

// Sign-in tokens live in the phone's secure keychain (Keychain on iOS, Keystore on Android).
const KEY = 'peerpod.session';
export async function loadSession(): Promise<{ role: Role; token: string } | null> {
  try {
    const raw = Platform.OS === 'web' ? globalThis.localStorage?.getItem(KEY) : await SecureStore.getItemAsync(KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}
export async function saveSession(s: { role: Role; token: string } | null) {
  const raw = s ? JSON.stringify(s) : null;
  if (Platform.OS === 'web') {
    try {
      if (raw) globalThis.localStorage?.setItem(KEY, raw);
      else globalThis.localStorage?.removeItem(KEY);
    } catch {}
    return;
  }
  if (raw) await SecureStore.setItemAsync(KEY, raw);
  else await SecureStore.deleteItemAsync(KEY);
}

export class ApiError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

let currentToken: string | null = null;
let onUnauthorised: (() => void) | null = null;
export const setToken = (t: string | null) => (currentToken = t);
export const setOnUnauthorised = (fn: () => void) => (onUnauthorised = fn);
export const authHeader = (): Record<string, string> => (currentToken ? { authorization: `Bearer ${currentToken}` } : {});

export async function api<T = any>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  let r: Response;
  // Bound every request so a dead connection surfaces the offline message
  // instead of spinning forever (demo mode answers instantly, unaffected).
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), 20_000) : null;
  try {
    r = await apiFetch(API_URL + path, {
      method,
      headers: {
        'content-type': 'application/json',
        ...authHeader(),
        ...(API_URL.includes('ngrok') ? { 'ngrok-skip-browser-warning': '1' } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller?.signal,
    });
  } catch {
    throw new ApiError(0, 'offline', "Can't reach Peerpod. Check your internet connection.");
  } finally {
    if (timer) clearTimeout(timer);
  }
  const json = await r.json().catch(() => null);
  if (r.status === 401 && currentToken) onUnauthorised?.();
  if (!r.ok) {
    const fallback = json === null
      ? `Cannot reach Peerpod server (${API_URL} returned HTTP ${r.status}). Make sure the backend or ngrok is running.`
      : 'Something went wrong.';
    throw new ApiError(r.status, json?.error ?? 'error', json?.message ?? fallback);
  }
  return json as T;
}

export const get = <T = any>(p: string) => api<T>('GET', p);
export const post = <T = any>(p: string, b?: unknown) => api<T>('POST', p, b ?? {});
export const patch = <T = any>(p: string, b: unknown) => api<T>('PATCH', p, b);
export const del = <T = any>(p: string) => api<T>('DELETE', p);
