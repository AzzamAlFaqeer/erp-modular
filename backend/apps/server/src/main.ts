import { createServer } from 'node:http';
import { CORS_HEADERS, buildErp } from '@erp/core';
import { NodeDriver } from '@erp/core/node';
import { ALL_MODULES } from './modules.ts';

export function startServer(erp: ReturnType<typeof buildErp>, port: number) {
  return createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const out = erp.handle({
      method: req.method ?? 'GET',
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      authorization: req.headers.authorization ?? null,
      bodyText: Buffer.concat(chunks).toString('utf8'),
    });
    res.writeHead(out.status, CORS_HEADERS);
    res.end(JSON.stringify(out.data));
  }).listen(port, '0.0.0.0');
}

if (import.meta.main) {
  const erp = buildErp({ driver: new NodeDriver(process.env.DB_FILE ?? 'erp.db'), modules: ALL_MODULES, seed: process.env.SEED !== '0' });
  const port = Number(process.env.PORT ?? 3000);
  startServer(erp, port);
  console.log(`ERP API on :${port} (modules: ${erp.modules.map((m) => m.name).join(', ')})`);
}
