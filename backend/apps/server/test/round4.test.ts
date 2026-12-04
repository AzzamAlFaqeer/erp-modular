import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildErp } from '@erp/core';
import { NodeDriver } from '@erp/core/node';
import { ALL_MODULES } from '../src/modules.ts';
import { decodeTlv } from '@erp/module-accounting/print';

const erp = buildErp({ driver: new NodeDriver(':memory:'), modules: ALL_MODULES, seed: true });
const tokens: Record<string, string> = {};
async function api(role: string, method: string, path: string, body?: any) {
  if (!tokens[role]) {
    const r = erp.handle({ method: 'POST', path: '/api/auth/login', query: {}, authorization: null, bodyText: JSON.stringify({ email: `${role}@demo.local`, password: 'demo1234' }) });
    tokens[role] = (r.data as any).token;
  }
  const u = new URL(`http://x/api${path}`);
  const r = erp.handle({ method, path: u.pathname, query: Object.fromEntries(u.searchParams), authorization: `Bearer ${tokens[role]}`, bodyText: body ? JSON.stringify(body) : '' });
  return { status: r.status, data: r.data as any };
}

test('audit log: per-field old/new values with the acting user, admin only', async () => {
  const c = (await api('sales', 'POST', '/crm/contacts', { name: 'Audit Test', phone: '111' })).data;
  await api('hr', 'GET', '/hr/employees'); // another user acts in between
  await api('admin', 'PUT', `/crm/contacts/${c.id}`, { name: 'Audit Test', phone: '222' });
  const log = (await api('admin', 'GET', '/admin/audit?q=contacts')).data.items.filter((r: any) => r.record_id === c.id);
  const ph = log.find((r: any) => r.field === 'phone');
  assert.equal(ph.old_value, '111'); assert.equal(ph.new_value, '222'); assert.equal(ph.user_email, 'admin@demo.local'); assert.equal(ph.action, 'update');
  assert.equal(log.find((r: any) => r.action === 'create').user_email, 'sales@demo.local');
  assert.equal(log.filter((r: any) => r.field === 'name').length, 0, 'unchanged fields are not logged');
  assert.equal((await api('sales', 'GET', '/admin/audit')).status, 403);
  assert.equal((await api('admin', 'POST', '/admin/audit', {})).status >= 400, true);
  await api('admin', 'DELETE', `/crm/contacts/${c.id}`);
  assert.ok((await api('admin', 'GET', '/admin/audit?q=delete')).data.items.some((r: any) => r.record_id === c.id && r.action === 'delete'));
});

test('multi-warehouse: totals stay, transfers balance, per-warehouse negatives rejected', async () => {
  const stock = (await api('warehouse', 'GET', '/inventory/stock')).data.items;
  const p2 = stock.filter((s: any) => s.product_id === 2);
  assert.deepEqual(p2.map((s: any) => s.qty).sort((a: number, b: number) => a - b), [5, 20]);
  assert.equal((await api('warehouse', 'GET', '/inventory/products/2')).data.on_hand, 25);
  const t = await api('warehouse', 'POST', '/inventory/transfer', { product_id: 2, from_warehouse_id: 2, to_warehouse_id: 1, qty: 3 });
  assert.equal(t.status, 200); assert.equal(t.data.from, 2); assert.equal(t.data.to, 23);
  assert.equal((await api('warehouse', 'GET', '/inventory/products/2')).data.on_hand, 25);
  assert.equal((await api('warehouse', 'POST', '/inventory/transfer', { product_id: 2, from_warehouse_id: 2, to_warehouse_id: 1, qty: 3 })).status, 409);
  assert.equal((await api('warehouse', 'POST', '/inventory/transfer', { product_id: 2, from_warehouse_id: 1, to_warehouse_id: 1, qty: 1 })).status, 400);
  assert.equal((await api('warehouse', 'POST', '/inventory/adjust', { product_id: 2, warehouse_id: 2, qty: -3 })).status, 409);
  assert.equal((await api('warehouse', 'POST', '/inventory/adjust', { product_id: 2, warehouse_id: 2, qty: -2 })).status, 200);
  const sum = erp.ctx.db.get('SELECT SUM(qty) q FROM inv_stock WHERE product_id = 2')!.q;
  assert.equal(sum, (await api('warehouse', 'GET', '/inventory/products/2')).data.on_hand);
  const moves = (await api('warehouse', 'GET', '/inventory/stock_moves?q=TRF')).data.items.filter((m: any) => m.kind === 'transfer');
  assert.ok(moves.length >= 4);
});

test('sales deduction takes the default warehouse first and totals reconcile with warehouses', async () => {
  const before = erp.ctx.db.all('SELECT product_id, SUM(qty) q FROM inv_stock GROUP BY product_id');
  const so = (await api('sales', 'POST', '/sales/orders', { customer_id: 2, lines: [{ product_id: 1, qty: 4 }] })).data;
  assert.equal((await api('sales', 'POST', `/sales/orders/${so.id}/confirm`)).status, 200);
  assert.equal(erp.ctx.db.get('SELECT qty FROM inv_stock WHERE product_id = 1 AND warehouse_id = 1')!.qty, 6);
  for (const r of erp.ctx.db.all('SELECT p.id, p.on_hand, (SELECT SUM(qty) FROM inv_stock s WHERE s.product_id = p.id) q FROM inv_products p')) assert.equal(r.on_hand, r.q);
  assert.ok(before.length > 0);
});

test('approval workflow: big PO needs an admin or accountant before ordering', async () => {
  const small = (await api('warehouse', 'POST', '/purchasing/orders', { vendor_id: 1, lines: [{ product_id: 3, qty: 10, unit_price: 100 }] })).data;
  assert.equal(small.approval, 'not_required');
  const big = (await api('warehouse', 'POST', '/purchasing/orders', { vendor_id: 1, lines: [{ product_id: 1, qty: 5, unit_price: 3000 }] })).data;
  assert.equal(big.approval, 'pending'); assert.ok(big.total >= 10000);
  assert.equal((await api('warehouse', 'POST', `/purchasing/orders/${big.id}/order`)).status, 409);
  assert.equal((await api('warehouse', 'POST', `/purchasing/orders/${big.id}/approve`)).status, 403);
  assert.equal((await api('accountant', 'POST', `/purchasing/orders/${big.id}/approve`)).data.approval, 'approved');
  assert.equal((await api('accountant', 'POST', `/purchasing/orders/${big.id}/approve`)).status, 409);
  assert.equal((await api('warehouse', 'POST', `/purchasing/orders/${big.id}/order`)).data.status, 'ordered');
  const rej = (await api('warehouse', 'POST', '/purchasing/orders', { vendor_id: 1, lines: [{ product_id: 1, qty: 4, unit_price: 3000 }] })).data;
  assert.equal((await api('admin', 'POST', `/purchasing/orders/${rej.id}/reject`)).data.approval, 'rejected');
  assert.equal((await api('warehouse', 'POST', `/purchasing/orders/${rej.id}/order`)).status, 409);
  const kpi = (await api('admin', 'GET', '/dashboard')).data.kpis.find((k: any) => k.key === 'pur.approvals');
  assert.equal(kpi.value, 0);
  const log = (await api('admin', 'GET', '/admin/audit?q=approval')).data.items;
  assert.ok(log.some((r: any) => r.field === 'approval' && r.old_value === 'pending' && r.new_value === 'approved' && r.user_email === 'accountant@demo.local'));
});

test('invoice print: Arabic HTML with an SVG QR whose ZATCA TLV decodes to the invoice values', async () => {
  const inv = (await api('accountant', 'GET', '/accounting/invoices')).data.items[0];
  const r = await api('accountant', 'GET', `/accounting/invoices/${inv.id}/print`);
  assert.equal(r.status, 200);
  assert.match(r.data.html, /dir="rtl"/); assert.match(r.data.html, /<svg/); assert.ok(r.data.html.includes(inv.number));
  const f = decodeTlv(r.data.qr);
  assert.equal(f.length, 5); assert.equal(f[1], '300000000000003'); assert.equal(f[2], `${inv.date}T00:00:00Z`);
  assert.equal(f[3], inv.total.toFixed(2)); assert.equal(f[4], inv.tax.toFixed(2));
  assert.equal((await api('hr', 'GET', `/accounting/invoices/${inv.id}/print`)).status, 403);
});

test('configurable approval rules: highest matching rule decides, edits are role-guarded', async () => {
  const rules = (await api('warehouse', 'GET', '/purchasing/approval_rules')).data.items;
  assert.deepEqual(rules.map((r: any) => [r.min_total, r.approver]), [[10000, 'any'], [50000, 'admin']]);
  const huge = (await api('warehouse', 'POST', '/purchasing/orders', { vendor_id: 1, lines: [{ product_id: 1, qty: 20, unit_price: 3000 }] })).data;
  assert.equal(huge.approval, 'pending'); assert.equal(huge.approver, 'admin');
  assert.equal((await api('accountant', 'POST', `/purchasing/orders/${huge.id}/approve`)).status, 403);
  assert.equal((await api('admin', 'POST', `/purchasing/orders/${huge.id}/approve`)).data.approval, 'approved');
  assert.equal((await api('warehouse', 'POST', '/purchasing/approval_rules', { name: 'x', min_total: 1 })).status, 403);
  assert.equal((await api('accountant', 'POST', '/purchasing/approval_rules', { name: 'x', min_total: 0 })).status, 400);
  const r1 = rules.find((r: any) => r.min_total === 10000);
  assert.equal((await api('accountant', 'PUT', `/purchasing/approval_rules/${r1.id}`, { name: r1.name, min_total: 20000, approver: 'any' })).status, 200);
  const mid = (await api('warehouse', 'POST', '/purchasing/orders', { vendor_id: 1, lines: [{ product_id: 1, qty: 5, unit_price: 3000 }] })).data;
  assert.equal(mid.approval, 'not_required', '17,250 is below the new 20,000 rule');
  const log = (await api('admin', 'GET', '/admin/audit?q=min_total')).data.items;
  assert.ok(log.some((r: any) => r.field === 'min_total' && r.old_value === '10000' && r.new_value === '20000' && r.user_email === 'accountant@demo.local'));
});

test('invoice lines: copied from the order, VAT adds up, print lists every line', async () => {
  const so = (await api('sales', 'POST', '/sales/orders', { customer_id: 2, lines: [{ product_id: 3, qty: 3 }, { product_id: 4, qty: 7, unit_price: 33.33 }, { product_id: 2, qty: 1 }] })).data;
  await api('sales', 'POST', `/sales/orders/${so.id}/confirm`);
  const inv = (await api('accountant', 'GET', `/accounting/invoices?order_ref=${so.number}`)).data.items[0];
  const full = (await api('accountant', 'GET', `/accounting/invoices/${inv.id}`)).data;
  assert.equal(full.lines.length, 3);
  const sum = (k: string) => Math.round(full.lines.reduce((a: number, l: any) => a + l[k], 0) * 100) / 100;
  assert.equal(sum('line_total'), full.subtotal); assert.equal(sum('vat'), full.tax);
  assert.equal(full.lines[1].unit_price, 33.33); assert.equal(full.lines[1].qty, 7);
  const html = (await api('accountant', 'GET', `/accounting/invoices/${inv.id}/print`)).data.html;
  for (const l of full.lines) assert.ok(html.includes(l.name.replace(/"/g, '&quot;')), `line ${l.name} printed`);
  assert.match(html, /الرقم الضريبي/); assert.match(html, /المشتري/);
  // vendor bill carries the PO lines
  const po = (await api('warehouse', 'POST', '/purchasing/orders', { vendor_id: 2, lines: [{ product_id: 3, qty: 2, unit_price: 50 }] })).data;
  await api('warehouse', 'POST', `/purchasing/orders/${po.id}/order`); await api('accountant', 'POST', `/purchasing/orders/${po.id}/receive`);
  const bill = (await api('accountant', 'GET', `/accounting/invoices?order_ref=${po.number}`)).data.items[0];
  assert.equal((await api('accountant', 'GET', `/accounting/invoices/${bill.id}`)).data.lines.length, 1);
});
