import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildErp, parseCsv, toCsv } from '@erp/core';
import { NodeDriver } from '@erp/core/node';
import { ALL_MODULES } from '../src/modules.ts';

const erp = buildErp({ driver: new NodeDriver(':memory:'), modules: ALL_MODULES, seed: true });
let token = '';
async function api(method: string, path: string, body?: any) {
  const u = new URL(`http://x/api${path}`);
  const r = erp.handle({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), authorization: token ? `Bearer ${token}` : null, bodyText: body ? JSON.stringify(body) : '' });
  return { status: r.status, data: r.data as any };
}
token = (await api('POST', '/auth/login', { email: 'admin@demo.local', password: 'demo1234' })).data.token;

test('partial payments: open -> partial -> paid, order paid only when settled', async () => {
  const so = (await api('POST', '/sales/orders', { customer_id: 2, lines: [{ product_id: 2, qty: 3 }] })).data;
  await api('POST', `/sales/orders/${so.id}/confirm`);
  const inv = (await api('GET', `/accounting/invoices?order_ref=${so.number}`)).data.items[0];
  assert.equal(inv.status, 'open'); assert.equal(inv.total, 2242.5);
  let r = await api('POST', `/accounting/invoices/${inv.id}/pay`, { amount: 500 });
  assert.equal(r.status, 200); assert.equal(r.data.status, 'partial'); assert.equal(r.data.paid_amount, 500);
  assert.equal((await api('GET', `/sales/orders/${so.id}`)).data.status, 'confirmed');
  assert.equal((await api('POST', `/accounting/invoices/${inv.id}/pay`, { amount: -1 })).status, 400);
  assert.equal((await api('POST', `/accounting/invoices/${inv.id}/pay`, { amount: 0 })).status, 400);
  assert.equal((await api('POST', `/accounting/invoices/${inv.id}/pay`, { amount: 1742.51 })).status, 400); // overpay by one halala
  assert.equal((await api('POST', `/accounting/invoices/${inv.id}/pay`, { amount: 'abc' })).status, 400);
  r = await api('POST', `/accounting/invoices/${inv.id}/pay`, { amount: 742.5 });
  assert.equal(r.data.status, 'partial'); assert.equal(r.data.paid_amount, 1242.5);
  assert.equal((await api('GET', `/sales/orders/${so.id}`)).data.status, 'confirmed');
  r = await api('POST', `/accounting/invoices/${inv.id}/pay`, {}); // empty = full balance
  assert.equal(r.data.status, 'paid'); assert.equal(r.data.paid_amount, 2242.5);
  assert.equal((await api('GET', `/sales/orders/${so.id}`)).data.status, 'paid');
  assert.equal((await api('POST', `/accounting/invoices/${inv.id}/pay`, { amount: 1 })).status, 409);
  const t = (await api('GET', '/accounting/reports/trial-balance')).data;
  assert.equal(t.totalDebit, t.totalCredit);
});

test('csv parser: quotes, commas, newlines, CRLF, BOM, blank lines', () => {
  assert.deepEqual(parseCsv('a,b\r\n1,2\r\n'), [['a', 'b'], ['1', '2']]);
  assert.deepEqual(parseCsv('\uFEFFname,note\n"Smith, J","say ""hi""\nbye"\n\n'), [['name', 'note'], ['Smith, J', 'say "hi"\nbye']]);
  assert.deepEqual(parseCsv('a,,c'), [['a', '', 'c']]);
  assert.equal(toCsv(['x'], [['a,b'], ['q"r'], [null]]), 'x\n"a,b"\n"q""r"\n');
});

test('csv import: round trip, all-or-nothing, Row N errors, lines excluded', async () => {
  const before = (await api('GET', '/crm/contacts')).data;
  const csv = toCsv(['name', 'company', 'email', 'kind', 'notes'], [
    ['Round, Trip', 'ACME "Co"', 'rt@demo.example', 'customer', 'line1\nline2'], ['Second', '', '', 'lead', '']]);
  const ok = await api('POST', '/crm/contacts/import', { csv });
  assert.equal(ok.status, 200); assert.equal(ok.data.created, 2);
  const list = (await api('GET', '/crm/contacts?limit=500')).data;
  assert.equal(list.total, before.total + 2);
  const rt = list.items.find((c: any) => c.name === 'Round, Trip');
  assert.equal(rt.company, 'ACME "Co"'); assert.equal(rt.notes, 'line1\nline2');
  // export what we have and import the export of a new resource copy: values survive
  const header = ['name', 'company', 'kind'];
  const exported = toCsv(header, list.items.map((c: any) => header.map((h) => c[h])));
  assert.equal(parseCsv(exported).length, list.items.length + 1);
  // all-or-nothing: row 3 invalid -> nothing saved, error names the row
  const bad = await api('POST', '/crm/contacts/import', { csv: 'name,kind\nGood One,customer\nBad,bogus\n' });
  assert.equal(bad.status, 400); assert.match(bad.data.error, /^Row 3: /);
  const missing = await api('POST', '/crm/contacts/import', { csv: 'name,kind\nOk,lead\n,customer\n' });
  assert.match(missing.data.error, /^Row 3: /);
  assert.equal((await api('GET', '/crm/contacts')).data.total, before.total + 2);
  assert.equal((await api('POST', '/crm/contacts/import', { csv: 'name,nope\nX,1' })).status, 400);
  assert.equal((await api('POST', '/crm/contacts/import', { csv: 'name,kind' })).status, 400);
  // an export (with id and read-only columns) imports back: system columns are ignored
  const back = await api('POST', '/crm/contacts/import', { csv: 'id,name,kind,created_at\n99,Exported Back,lead,2020-01-01' });
  assert.equal(back.data.created, 1);
  assert.notEqual((await api('GET', '/crm/contacts?q=Exported')).data.items[0].id, 99);
  // documents with lines and no-create resources have no import
  assert.equal((await api('POST', '/sales/orders/import', { csv: 'a\nb' })).status, 404);
  assert.equal((await api('POST', '/accounting/invoices/import', { csv: 'a\nb' })).status, 404);
  const meta = (await api('GET', '/meta')).data;
  const flags = Object.fromEntries(meta.modules.flatMap((m: any) => m.resources.map((r: any) => [r.path, r.canImport])));
  assert.equal(flags['/crm/contacts'], true); assert.equal(flags['/sales/orders'], false); assert.equal(flags['/accounting/invoices'], false);
});

test('new contact with defaults only (no kind sent) saves', async () => {
  const r = await api('POST', '/crm/contacts', { name: 'Default Kind' });
  assert.equal(r.status, 200);
});
