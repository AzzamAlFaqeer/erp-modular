import { DurableObject } from 'cloudflare:workers';
import { CORS_HEADERS, DoDriver, buildErp } from '@erp/core';
import { ALL_MODULES } from '../../server/src/modules.ts';

/** One Durable Object holds the whole ERP database (SQLite) for the demo. Same modules, same core as the Node server. */
export class ErpDO extends DurableObject {
  erp!: ReturnType<typeof buildErp>;
  constructor(ctx: DurableObjectState, env: unknown) {
    super(ctx, env);
    ctx.blockConcurrencyWhile(async () => {
      this.erp = buildErp({ driver: new DoDriver(ctx.storage as any), modules: ALL_MODULES, seed: true });
    });
  }
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const out = this.erp.handle({
      method: request.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      authorization: request.headers.get('authorization'),
      bodyText: ['POST', 'PUT'].includes(request.method) ? await request.text() : '',
    });
    return new Response(out.status === 204 ? null : JSON.stringify(out.data), { status: out.status, headers: CORS_HEADERS });
  }
}

export default {
  fetch(request: Request, env: { ERP: DurableObjectNamespace; ASSETS: Fetcher }) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) return env.ERP.get(env.ERP.idFromName('main')).fetch(request);
    return env.ASSETS.fetch(request);
  },
};
