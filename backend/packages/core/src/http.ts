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

export interface RawRequest {
  method: string;
  path: string; // without the /api prefix check done here: pass the full path
  query: Record<string, string>;
  authorization: string | null;
  bodyText: string;
}
export interface RawResponse {
  status: number;
  data: unknown;
}

export const CORS_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, content-type',
  'access-control-allow-methods': 'GET,POST,PUT,DELETE,OPTIONS',
};

/** Transport-agnostic request handler: the Node server and the Cloudflare Worker both call this. */
export function createApp(router: Router, hooks: ServerHooks) {
  return (req: RawRequest): RawResponse => {
    try {
      if (req.method === 'OPTIONS') return { status: 204, data: {} };
      if (!req.path.startsWith('/api/')) return { status: 404, data: { error: 'Not found' } };
      const m = router.match(req.method, req.path.slice(4));
      if (!m) throw notFound('Route not found');
      const auth = req.authorization;
      const user = hooks.authenticate(auth?.startsWith('Bearer ') ? auth.slice(7) : null);
      if (m.route.module !== null) {
        if (!user) throw unauthorized();
        if (!hooks.canAccess(user, m.route.module)) throw forbidden('No access to this module');
      }
      let body: any = {};
      if (['POST', 'PUT'].includes(req.method) && req.bodyText) {
        try {
          body = JSON.parse(req.bodyText);
        } catch {
          throw new HttpError(400, 'Invalid JSON body');
        }
      }
      const out = hooks.runInTx(() => m.route.handler({ params: m.params, query: req.query, body, user }));
      hooks.afterCommit();
      return { status: 200, data: out ?? { ok: true } };
    } catch (e: any) {
      if (e instanceof HttpError) return { status: e.status, data: { error: e.message } };
      console.error(e);
      return { status: 500, data: { error: 'Internal error' } };
    }
  };
}
