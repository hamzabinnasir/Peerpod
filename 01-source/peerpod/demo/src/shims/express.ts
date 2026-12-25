// A small Express-compatible router so the real Peerpod routes run in the browser demo.
// Supports what the server uses: app/Router with get/post/patch/delete/put/use,
// ":params", path prefixes, middleware chains, async next(err) and 4-argument error handlers.
import { Buffer } from 'buffer';

type Fn = (...a: any[]) => any;
interface Layer {
  method: string | null;
  re: RegExp;
  keys: string[];
  prefix: boolean;
  fns: Fn[];
}

function compile(path: string, prefix: boolean) {
  const keys: string[] = [];
  const clean = path === '/' ? '' : path.replace(/\/$/, '');
  const src = clean.replace(/[.+*?^${}()|[\]\\]/g, (c) => (c === ':' ? c : '\\' + c)).replace(/:(\w+)/g, (_m, k) => {
    keys.push(k);
    return '([^/]+)';
  });
  return { re: new RegExp('^' + src + (prefix ? '(?=/|$)' : '/?$')), keys };
}

export interface DemoReq {
  method: string;
  url: string;
  path: string;
  baseUrl: string;
  originalUrl: string;
  params: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string>;
  body: any;
  ip: string;
  header(n: string): string | undefined;
  get(n: string): string | undefined;
  [k: string]: any;
}

export function createRouter(): any {
  const stack: Layer[] = [];
  const router: any = (req: DemoReq, res: any, next: Fn) => router.handle(req, res, next);
  const add = (method: string | null, path: string, fns: Fn[], prefix: boolean) => {
    const { re, keys } = compile(path, prefix);
    stack.push({ method, re, keys, prefix, fns: fns.flat() });
    return router;
  };
  for (const m of ['get', 'post', 'patch', 'delete', 'put']) router[m] = (path: string, ...fns: Fn[]) => add(m.toUpperCase(), path, fns, false);
  router.all = (path: string, ...fns: Fn[]) => add(null, path, fns, false);
  router.use = (first: any, ...rest: Fn[]) => (typeof first === 'string' ? add(null, first, rest, true) : add(null, '/', [first, ...rest], true));
  router.set = () => router;
  router.disable = () => router;
  router.handle = (req: DemoReq, res: any, done: Fn) => {
    let i = 0;
    const next = (err?: unknown) => {
      if (err === 'route') err = undefined;
      while (i < stack.length) {
        const layer = stack[i++];
        if (layer.method && layer.method !== req.method && !(layer.method === 'GET' && req.method === 'HEAD')) continue;
        const m = layer.re.exec(req.path);
        if (!m) continue;
        const params: Record<string, string> = {};
        layer.keys.forEach((k, j) => (params[k] = decodeURIComponent(m[j + 1])));
        return runLayer(layer, m[0], params, err);
      }
      done(err);
    };
    const runLayer = (layer: Layer, matched: string, params: Record<string, string>, err: unknown) => {
      let j = 0;
      const savedPath = req.path;
      const savedBase = req.baseUrl;
      const savedParams = req.params;
      const restore = () => {
        req.path = savedPath;
        req.baseUrl = savedBase;
        req.params = savedParams;
      };
      const step = (e?: unknown) => {
        if (e !== undefined) err = e === 'route' ? undefined : e;
        while (j < layer.fns.length) {
          const fn = layer.fns[j++];
          const isErr = fn.length === 4 && !fn.handle;
          if (!!err !== isErr) continue;
          req.params = { ...savedParams, ...params };
          if (layer.prefix && matched && matched !== '/') {
            req.baseUrl = savedBase + matched;
            req.path = savedPath.slice(matched.length) || '/';
          }
          try {
            if (fn.handle) {
              return fn.handle(req, res, (e2?: unknown) => {
                restore();
                step(e2);
              });
            }
            const r = isErr ? fn(err, req, res, (e2?: unknown) => step(e2)) : fn(req, res, (e2?: unknown) => step(e2));
            if (r && typeof r.catch === 'function') r.catch((e3: unknown) => step(e3));
            return;
          } catch (e4) {
            return step(e4);
          }
        }
        restore();
        next(err);
      };
      step();
    };
    next();
  };
  return router;
}

export function Router() {
  return createRouter();
}
const passThrough = () => (_req: unknown, _res: unknown, next: Fn) => next();
function express() {
  return createRouter();
}
express.Router = Router;
express.json = passThrough;
express.raw = passThrough;
express.urlencoded = passThrough;
export default express;

// ----- Request / response objects -----

export interface DemoResult {
  status: number;
  headers: Record<string, string>;
  body: string | Uint8Array | null;
}

export function makeReqRes(method: string, url: string, headers: Record<string, string>, body: unknown) {
  const u = new URL(url, 'http://demo.local');
  const h: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = v;
  const req: DemoReq = {
    method: method.toUpperCase(),
    url: u.pathname + u.search,
    originalUrl: u.pathname + u.search,
    path: u.pathname,
    baseUrl: '',
    params: {},
    query: Object.fromEntries(u.searchParams),
    headers: h,
    body,
    ip: '127.0.0.1',
    header: (n: string) => h[n.toLowerCase()],
    get: (n: string) => h[n.toLowerCase()],
  };
  let resolveDone!: (r: DemoResult) => void;
  const done = new Promise<DemoResult>((r) => (resolveDone = r));
  const res: any = {
    statusCode: 200,
    headers: {} as Record<string, string>,
    headersSent: false,
    status(c: number) {
      res.statusCode = c;
      return res;
    },
    setHeader(k: string, v: string) {
      res.headers[k.toLowerCase()] = String(v);
      return res;
    },
    set(k: string, v: string) {
      return res.setHeader(k, v);
    },
    type(t: string) {
      const map: Record<string, string> = { html: 'text/html', json: 'application/json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
      return res.setHeader('content-type', map[t] ?? t);
    },
    finish(body: string | Uint8Array | null) {
      if (res.headersSent) return;
      res.headersSent = true;
      resolveDone({ status: res.statusCode, headers: res.headers, body });
    },
    json(o: unknown) {
      res.setHeader('content-type', 'application/json');
      res.finish(JSON.stringify(o ?? null));
      return res;
    },
    send(b: unknown) {
      if (b instanceof Uint8Array || Buffer.isBuffer(b)) return res.finish(new Uint8Array(b as Uint8Array)), res;
      if (typeof b === 'object' && b !== null) return res.json(b);
      res.finish(b == null ? '' : String(b));
      return res;
    },
    sendStatus(c: number) {
      res.statusCode = c;
      res.finish(null);
      return res;
    },
    end(b?: unknown) {
      return b === undefined ? (res.finish(null), res) : res.send(b);
    },
  };
  return { req, res, done };
}
