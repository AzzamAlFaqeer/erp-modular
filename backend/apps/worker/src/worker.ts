import { DurableObject } from 'cloudflare:workers';
import { CORS_HEADERS, DoDriver, buildErp } from '@erp/core';
import { readReceipt } from './receipt-ai.ts';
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

const JSON_HEADERS = { ...CORS_HEADERS, 'content-type': 'application/json' };
const MAX_IMAGE_BYTES = 4_000_000;

export default {
  async fetch(request: Request, env: { ERP: DurableObjectNamespace; ASSETS: Fetcher; AI: { run(m: string, i: unknown): Promise<any> } }) {
    const url = new URL(request.url);
    const erp = env.ERP.get(env.ERP.idFromName('main'));
    if (url.pathname === '/api/ai/receipt' && request.method === 'POST') {
      // Auth is checked by the ERP itself (same token, same roles as purchasing); the AI call happens here because only the Worker has the AI binding.
      const me = await erp.fetch(new Request(new URL('/api/purchasing/vendors?limit=1', url), { headers: { authorization: request.headers.get('authorization') ?? '' } }));
      if (me.status !== 200) return new Response(JSON.stringify({ error: me.status === 401 ? 'Not signed in' : 'No access to purchasing' }), { status: me.status, headers: JSON_HEADERS });
      const body: any = await request.json().catch(() => ({}));
      const image = String(body.image ?? '');
      if (!/^data:image\/(jpeg|png|webp);base64,/.test(image)) return new Response(JSON.stringify({ error: 'Send a JPEG, PNG or WebP image as a data URL' }), { status: 400, headers: JSON_HEADERS });
      if (image.length * 0.75 > MAX_IMAGE_BYTES) return new Response(JSON.stringify({ error: 'Image is larger than 4 MB' }), { status: 413, headers: JSON_HEADERS });
      try {
        const r = await readReceipt(env.AI, image, body.model);
        return new Response(JSON.stringify(r), { headers: JSON_HEADERS });
      } catch (e: any) {
        return new Response(JSON.stringify({ error: `AI could not read the receipt: ${e.message}` }), { status: 502, headers: JSON_HEADERS });
      }
    }
    if (url.pathname.startsWith('/api/')) return erp.fetch(request);
    return env.ASSETS.fetch(request);
  },
};
