import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { buildErp } from '@erp/core';
import { NodeDriver } from '@erp/core/node';
import { ALL_MODULES } from '../src/modules.ts';
import { startServer } from '../src/main.ts';

// Many simultaneous users over real HTTP must not oversell stock.
const erp = buildErp({ driver: new NodeDriver(':memory:'), modules: ALL_MODULES, seed: true });
const srv = startServer(erp, 0);
await new Promise((r) => srv.once('listening', r));
const base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}/api`;

async function call(method: string, path: string, body?: unknown, token = '') {
  const r = await fetch(base + path, {
    method,
    headers: { authorization: token ? `Bearer ${token}` : '', 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, data: (await r.json().catch(() => null)) as any };
}

test('60 concurrent users confirming orders never oversell stock', async () => {
  const token = (await call('POST', '/auth/login', { email: 'admin@demo.local', password: 'demo1234' })).data.token;
  const sumQty = async () =>
    (await call('GET', '/inventory/stock', undefined, token)).data.items
      .filter((s: any) => s.product_id === 2)
      .reduce((a: number, s: any) => a + s.qty, 0);
  const before = await sumQty();
  const per = 5;
  const results = await Promise.all(
    Array.from({ length: 60 }, async () => {
      const so = await call('POST', '/sales/orders', { customer_id: 2, lines: [{ product_id: 2, qty: per }] }, token);
      assert.equal(so.status, 200);
      return (await call('POST', `/sales/orders/${so.data.id}/confirm`, undefined, token)).status;
    }),
  );
  const ok = results.filter((s) => s === 200).length;
  assert.ok(results.every((s) => s === 200 || s === 409), 'only 200 or 409 expected');
  assert.equal(ok, Math.floor(before / per));
  assert.equal(await sumQty(), before - ok * per);
  srv.close();
});
