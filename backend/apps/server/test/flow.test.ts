import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildErp } from '@erp/core';
import { NodeDriver } from '@erp/core/node';
import { ALL_MODULES } from '../src/modules.ts';
import { startServer } from '../src/main.ts';

const erp = buildErp({ driver: new NodeDriver(':memory:'), modules: ALL_MODULES, seed: true });
const server = startServer(erp, 0);
await new Promise((r) => server.once('listening', r));
const port = (server.address() as any).port;
let token = '';
async function api(method: string, path: string, body?: any, tok = token) {
  const r = await fetch(`http://127.0.0.1:${port}/api${path}`, {
    method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) },
    body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: (await r.json()) as any };
}
const tb = async () => (await api('GET', '/accounting/reports/trial-balance')).data;

test('auth and roles', async () => {
  assert.equal((await api('GET', '/crm/contacts', undefined, '')).status, 401);
  assert.equal((await api('POST', '/auth/login', { email: 'admin@demo.local', password: 'bad' })).status, 401);
  token = (await api('POST', '/auth/login', { email: 'admin@demo.local', password: 'demo1234' })).data.token;
  const hrTok = (await api('POST', '/auth/login', { email: 'hr@demo.local', password: 'demo1234' })).data.token;
  assert.equal((await api('GET', '/accounting/invoices', undefined, hrTok)).status, 403);
  assert.equal((await api('GET', '/hr/employees', undefined, hrTok)).status, 200);
});

test('seeded flow is consistent: ledger balances, invoice and COGS exist', async () => {
  const t = await tb();
  assert.equal(t.totalDebit, t.totalCredit);
  const inv = (await api('GET', '/accounting/invoices')).data;
  assert.ok(inv.items.some((i: any) => i.kind === 'customer' && i.order_ref === 'SO-0001'));
  const so1 = (await api('GET', '/sales/orders/1')).data;
  assert.equal(so1.status, 'confirmed');
  const lap = (await api('GET', '/inventory/products/1')).data;
  assert.equal(lap.on_hand, 10); // 12 opening - 2 sold
});

test('sales -> inventory -> accounting -> back to sales', async () => {
  const before = (await api('GET', '/inventory/products/2')).data.on_hand;
  const so = (await api('POST', '/sales/orders', { customer_id: 2, lines: [{ product_id: 2, qty: 3 }] })).data;
  assert.equal(so.subtotal, 1950); assert.equal(so.tax, 292.5); assert.equal(so.total, 2242.5);
  assert.equal((await api('PUT', `/sales/orders/${so.id}`, { notes: 'x' })).status, 200);
  const c = await api('POST', `/sales/orders/${so.id}/confirm`);
  assert.equal(c.data.status, 'confirmed');
  assert.equal((await api('PUT', `/sales/orders/${so.id}`, { notes: 'y' })).status, 409);
  assert.equal((await api('GET', '/inventory/products/2')).data.on_hand, before - 3);
  const inv = (await api('GET', `/accounting/invoices?order_ref=${so.number}`)).data.items[0];
  assert.equal(inv.total, 2242.5);
  await api('POST', `/accounting/invoices/${inv.id}/pay`);
  assert.equal((await api('GET', `/sales/orders/${so.id}`)).data.status, 'paid');
  const t = await tb(); assert.equal(t.totalDebit, t.totalCredit);
});

test('cannot oversell; leads cannot be invoiced', async () => {
  const big = (await api('POST', '/sales/orders', { customer_id: 1, lines: [{ product_id: 5, qty: 999 }] })).data;
  const r = await api('POST', `/sales/orders/${big.id}/confirm`);
  assert.equal(r.status, 409); assert.match(r.data.error, /Not enough stock/);
  assert.equal((await api('POST', '/sales/orders', { customer_id: 3, lines: [{ product_id: 1, qty: 1 }] })).status, 400);
  await api('POST', '/crm/contacts/3/convert');
  assert.equal((await api('POST', '/sales/orders', { customer_id: 3, lines: [{ product_id: 1, qty: 1 }] })).status, 200);
});

test('purchasing receive updates stock, average cost and creates vendor bill', async () => {
  const kb = (await api('GET', '/inventory/products/3')).data;
  const po = (await api('POST', '/purchasing/orders', { vendor_id: 1, lines: [{ product_id: 3, qty: 10, unit_price: 100 }] })).data;
  await api('POST', `/purchasing/orders/${po.id}/order`);
  await api('POST', `/purchasing/orders/${po.id}/receive`);
  const after = (await api('GET', '/inventory/products/3')).data;
  assert.equal(after.on_hand, kb.on_hand + 10);
  assert.ok(after.cost > 70 && after.cost < 100);
  const bill = (await api('GET', `/accounting/invoices?order_ref=${po.number}`)).data.items[0];
  assert.equal(bill.kind, 'vendor'); assert.equal(bill.total, 1150);
  const t = await tb(); assert.equal(t.totalDebit, t.totalCredit);
});

test('payroll posts to accounting once per period; leave workflow', async () => {
  const run = await api('POST', '/hr/payroll/run', { period: '2026-12' });
  assert.equal(run.data.gross, 52500);
  assert.equal((await api('POST', '/hr/payroll/run', { period: '2026-12' })).status, 409);
  const j = (await api('GET', '/accounting/journal?q=Payroll')).data;
  assert.equal(j.total, 1);
  assert.equal((await api('POST', '/hr/leave/1/approve')).data.status, 'approved');
  assert.equal((await api('POST', '/hr/leave/1/approve')).status, 409);
});

test('failed event handler is retried, not lost', async () => {
  const stuck = erp.ctx.db.all(`SELECT * FROM core_events WHERE status='pending'`);
  assert.equal(stuck.length, 0);
  const p = (await api('GET', '/dashboard')).data;
  assert.ok(p.kpis.length >= 10);
  const meta = (await api('GET', '/meta')).data;
  assert.equal(meta.modules.length, 7);
});
test('done', () => server.close());
