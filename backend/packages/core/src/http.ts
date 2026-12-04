import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { HttpError, forbidden, notFound, unauthorized } from './errors.ts';
import type { AuthUser } from './auth.ts';

export interface Req {
  params: Record<string, string>;
  query: Record<string, string>;
  body: any;
  user: AuthUser | null;
}
export type Handler = (req: Req) => unknown;
interface Route {
  module: string | null; // null = public/core route
  method: string;
  parts: string[];
  handler: Handler;
}

export class Router {
  routes: Route[] = [];
  /** Register a route owned by a module; the module name gates access by role. */
  add(module: string | null, method: string, path: string, handler: Handler) {
    this.routes.push({ module, method, parts: path.split('/').filter(Boolean), handler });
  }
  scoped(module: string) {
    return {
      get: (p: string, h: Handler) => this.add(module, 'GET', `/${module}${p}`, h),
      post: (p: string, h: Handler) => this.add(module, 'POST', `/${module}${p}`, h),
      put: (p: string, h: Handler) => this.add(module, 'PUT', `/${module}${p}`, h),
      del: (p: string, h: Handler) => this.add(module, 'DELETE', `/${module}${p}`, h),
    };
  }
  match(method: string, path: string): { route: Route; params: Record<string, string> } | null {
    const parts = path.split('/').filter(Boolean);
    for (const route of this.routes) {
      if (route.method !== method || route.parts.length !== parts.length) continue;
      const params: Record<string, string> = {};
      let ok = true;
      for (let i = 0; i < parts.length; i++) {
        const rp = route.parts[i]!;
        if (rp.startsWith(':')) params[rp.slice(1)] = decodeURIComponent(parts[i]!);
        else if (rp !== parts[i]) {
          ok = false;
          break;
        }
      }
      if (ok) return { route, params };
    }
    return null;
  }
}

export interface ServerHooks {
  authenticate(token: string | null): AuthUser | null;
  canAccess(user: AuthUser, module: string): boolean;
  /** Runs the handler inside a transaction and drains the outbox after commit. */
  runInTx<T>(fn: () => T): T;
  afterCommit(): void;
}

async function readBody(req: IncomingMessage): Promise<any> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks).toString('utf8');
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Invalid JSON body');
  }
}

export function createApp(router: Router, hooks: ServerHooks) {
  return async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, data: unknown) => {
      res.writeHead(status, {
        'content-type': 'application/json; charset=utf-8',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': 'authorization, content-type',
        'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
      });
      res.end(JSON.stringify(data));
    };
    try {
      if (req.method === 'OPTIONS') return send(204, {});
      const url = new URL(req.url ?? '/', 'http://x');
      if (!url.pathname.startsWith('/api/')) return send(404, { error: 'Not found' });
      const m = router.match(req.method ?? 'GET', url.pathname.slice(4));
      if (!m) throw notFound('Route not found');
      const auth = req.headers.authorization;
      const user = hooks.authenticate(auth?.startsWith('Bearer ') ? auth.slice(7) : null);
      if (m.route.module !== null) {
        if (!user) throw unauthorized();
        if (!hooks.canAccess(user, m.route.module)) throw forbidden('No access to this module');
      }
      const body = ['POST', 'PUT'].includes(req.method ?? '') ? await readBody(req) : {};
      const query = Object.fromEntries(url.searchParams.entries());
      const out = hooks.runInTx(() => m.route.handler({ params: m.params, query, body, user }));
      hooks.afterCommit();
      send(200, out ?? { ok: true });
    } catch (e: any) {
      if (e instanceof HttpError) return send(e.status, { error: e.message });
      console.error(e);
      send(500, { error: 'Internal error' });
    }
  };
}

export function listen(handler: ReturnType<typeof createApp>, port: number) {
  return createServer(handler).listen(port, '0.0.0.0');
}
