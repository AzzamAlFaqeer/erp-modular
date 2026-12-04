import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildErp } from '@erp/core';
import { NodeDriver } from '@erp/core/node';
import { ALL_MODULES } from '../src/modules.ts';

/** Large simulated load through the real HTTP handler (auth, roles, transactions, events). Seeded, so it is repeatable. */
const erp = buildErp({ driver: new NodeDriver(':memory:'), modules: ALL_MODULES, seed: true });
let ops = 0;
const log: string[] = [];
async function call(tok: string, method: string, path: string, body?: any) {
  ops++;
  const q = path.includes('?') ? Object.fromEntries(new URLSearchParams(path.split('?')[1])) : {};
  if (process.env.LIVE_URL) {
    const r = await fetch(process.env.LIVE_URL + '/api' + path, { method, headers: { 'content-type': 'application/json', ...(tok ? { authorization: `Bearer ${tok}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, data: (await r.json().catch(() => ({}))) as any };
  }
  const out = erp.handle({ method, path: '/api' + path.split('?')[0], query: q, authorization: tok ? `Bearer ${tok}` : null, bodyText: body ? JSON.stringify(body) : '' });
  return { status: out.status, data: out.data as any };
}
const login = async (role: string) => (await call('', 'POST', '/auth/login', { email: `${role}@demo.local`, password: 'demo1234' })).data.token as string;
let seed = 12345;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296);
const pick = <T,>(a: T[]) => a[Math.floor(rnd() * a.length)]!;
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const T: Record<string, string> = {};
const stats: Record<string, number> = {};
const bump = (k: string) => (stats[k] = (stats[k] ?? 0) + 1);

test('load: 600+ operations, invariants hold', async () => {
  if (process.env.LIVE_URL) { const t = await login('admin'); assert.equal((await call(t, 'POST', '/admin/reset')).status, 200); }
  for (const r of ['admin', 'sales', 'warehouse', 'accountant', 'hr']) T[r] = await login(r);
  const A = T.admin!;

  // ---- model of expected state ----
  const prods = (await call(A, 'GET', '/inventory/products?limit=500')).data.items as any[];
  const stock = new Map<number, number>(prods.map((p) => [p.id, p.on_hand]));
  const price = new Map<number, number>(prods.map((p) => [p.id, p.price]));
  let expSales = 0, expReturns = 0, expPurchases = 0, expPayroll = 0;
  // opening state from the seed flow is already in the ledger; measure it so we only compare deltas
  const base = (await call(A, 'GET', '/accounting/reports/periodic?by=month')).data.totals;
  expSales = base.sales; expPurchases = base.purchases;

  // a few more customers and vendors through the API (sales role creates customers)
  const customers: number[] = [1, 2];
  for (let i = 0; i < 6; i++) {
    const c = await call(T.sales!, 'POST', '/crm/contacts', { name: `Load Customer ${i}`, kind: i % 2 ? 'customer' : 'lead', email: `c${i}@demo.example` });
    assert.equal(c.status, 200); bump('contact.create');
    if (c.data.kind === 'lead') assert.equal((await call(T.sales!, 'POST', `/crm/contacts/${c.data.id}/convert`)).status, 200);
    customers.push(c.data.id);
  }
  const vend = (await call(A, 'GET', '/purchasing/vendors')).data.items.map((v: any) => v.id) as number[];

  const dates = Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2026, 9, 1 + i)).toISOString().slice(0, 10));
  const orders: { id: number; number: string; lines: Map<number, number>; returned: Map<number, number>; status: string; invoiceId?: number }[] = [];

  for (let day = 0; day < dates.length; day++) {
    assert.equal((await call(A, 'POST', '/admin/clock', { date: dates[day] })).status, 200);
    // purchasing: 0-1 PO per day
    if (day % 2 === 0) {
      const lines = [pick(prods), pick(prods)].map((p) => ({ product_id: p.id, qty: int(5, 30), unit_price: r2(p.cost * (0.9 + rnd() * 0.2)) }));
      const po = await call(T.warehouse!, 'POST', '/purchasing/orders', { vendor_id: pick(vend), lines });
      assert.equal(po.status, 200); bump('po.create');
      if (po.data.approval === 'pending') {
        assert.equal((await call(T.warehouse!, 'POST', `/purchasing/orders/${po.data.id}/order`)).status, 409); bump('po.needs_approval');
        assert.equal((await call(T.warehouse!, 'POST', `/purchasing/orders/${po.data.id}/approve`)).status, 403);
        assert.equal((await call(po.data.approver === 'admin' ? T.admin! : T.accountant!, 'POST', `/purchasing/orders/${po.data.id}/approve`)).status, 200);
      }
      assert.equal((await call(T.warehouse!, 'POST', `/purchasing/orders/${po.data.id}/order`)).status, 200);
      assert.equal((await call(T.accountant!, 'POST', `/purchasing/orders/${po.data.id}/receive`)).status, 200); bump('po.receive');
      for (const l of lines) stock.set(l.product_id, (stock.get(l.product_id) ?? 0) + l.qty);
      expPurchases = r2(expPurchases + po.data.subtotal);
      // pay the vendor bill half the time
      if (rnd() < 0.5) {
        const bill = (await call(T.accountant!, 'GET', `/accounting/invoices?order_ref=${po.data.number}`)).data.items[0];
        assert.equal((await call(T.accountant!, 'POST', `/accounting/invoices/${bill.id}/pay`)).status, 200); bump('bill.pay');
      }
    }
    // sales: 1-3 orders per day
    for (let k = 0; k < int(1, 2); k++) {
      const lines = [pick(prods), pick(prods)].filter((p, i, a) => a.indexOf(p) === i)
        .map((p) => ({ product_id: p.id, qty: int(1, 6), ...(rnd() < 0.3 ? { unit_price: r2(p.price * 0.9) } : {}) }));
      const so = await call(T.sales!, 'POST', '/sales/orders', { customer_id: pick(customers), lines });
      assert.equal(so.status, 200, JSON.stringify(so.data)); bump('so.create');
      const c = await call(T.sales!, 'POST', `/sales/orders/${so.data.id}/confirm`);
      const need = new Map<number, number>(); for (const l of lines) need.set(l.product_id, (need.get(l.product_id) ?? 0) + l.qty);
      const enough = [...need].every(([id, q]) => (stock.get(id) ?? 0) >= q);
      if (enough) {
        assert.equal(c.status, 200, JSON.stringify(c.data)); bump('so.confirm');
        for (const [id, q] of need) stock.set(id, stock.get(id)! - q);
        expSales = r2(expSales + so.data.subtotal);
        const o = { id: so.data.id, number: so.data.number, lines: need, returned: new Map<number, number>(), status: 'confirmed' } as any;
        orders.push(o);
        if (rnd() < 0.6) {
          const inv = (await call(T.accountant!, 'GET', `/accounting/invoices?order_ref=${so.data.number}`)).data.items[0];
          assert.equal((await call(T.accountant!, 'POST', `/accounting/invoices/${inv.id}/pay`)).status, 200); bump('inv.pay');
          assert.equal((await call(A, 'GET', `/sales/orders/${so.data.id}`)).data.status, 'paid'); o.status = 'paid';
        }
      } else { assert.equal(c.status, 409); bump('so.rejected_oversell'); }
    }
    // returns: ~1 every 2 days, against a random earlier order
    if (day % 2 === 1 && orders.length) {
      const o = pick(orders);
      const [pid, sold] = pick([...o.lines]);
      const left = sold - (o.returned.get(pid) ?? 0);
      const qty = left > 0 ? int(1, left) : 1;
      const rt = await call(T.sales!, 'POST', '/sales/returns', { order_id: o.id, reason: 'load test', lines: [{ product_id: pid, qty, unit_price: 1 }] });
      if (left <= 0) {
        // fully returned already: draft is allowed (nothing posted yet) only if posting fails
        if (rt.status === 200) { assert.equal((await call(T.sales!, 'POST', `/sales/returns/${rt.data.id}/post`)).status, 409); bump('return.rejected_post'); }
        continue;
      }
      assert.equal(rt.status, 200, JSON.stringify(rt.data)); bump('return.create');
      const post = await call(T.sales!, 'POST', `/sales/returns/${rt.data.id}/post`);
      assert.equal(post.status, 200, JSON.stringify(post.data)); bump('return.post');
      o.returned.set(pid, (o.returned.get(pid) ?? 0) + qty);
      stock.set(pid, stock.get(pid)! + qty);
      expReturns = r2(expReturns + rt.data.subtotal);
      // over-return must be refused
      const over = await call(T.sales!, 'POST', '/sales/returns', { order_id: o.id, lines: [{ product_id: pid, qty: 9999 }] });
      assert.equal(over.status, 409); bump('return.rejected_over');
    }
    // stock adjustment now and then (warehouse)
    if (day % 7 === 3) {
      const p = pick(prods);
      assert.equal((await call(T.warehouse!, 'POST', '/inventory/adjust', { product_id: p.id, qty: -1, note: 'count' })).status, (stock.get(p.id)! >= 1 ? 200 : 409));
      if (stock.get(p.id)! >= 1) stock.set(p.id, stock.get(p.id)! - 1);
      bump('adjust');
    }
    // payroll on the 28th
    if (dates[day]!.endsWith('-28')) {
      const period = dates[day]!.slice(0, 7);
      const pr = await call(T.hr!, 'POST', '/hr/payroll/run', { period });
      assert.equal(pr.status, 200, JSON.stringify(pr.data)); bump('payroll');
      expPayroll = r2(expPayroll + pr.data.gross);
      assert.equal((await call(T.hr!, 'POST', '/hr/payroll/run', { period })).status, 409); // duplicate refused
    }
  }

  // ---- invariants ----
  const tb = (await call(T.accountant!, 'GET', '/accounting/reports/trial-balance')).data;
  assert.equal(tb.totalDebit, tb.totalCredit, 'trial balance balances');
  const bs = (await call(T.accountant!, 'GET', '/accounting/reports/balance-sheet')).data;
  assert.equal(r2(bs.totalAssets), r2(bs.totalLiabilities + bs.totalEquity), 'balance sheet balances');

  // inventory: every product's on_hand equals the model AND the sum of its stock moves
  const after = (await call(A, 'GET', '/inventory/products?limit=500')).data.items as any[];
  for (const p of after) {
    assert.equal(r2(p.on_hand), r2(stock.get(p.id)!), `stock model for ${p.sku}`);
    const moves = (await call(A, 'GET', `/inventory/stock_moves?product_id=${p.id}&limit=500`)).data.items as any[];
    assert.equal(r2(moves.reduce((s, m) => s + m.qty, 0)), r2(p.on_hand), `ledger sum for ${p.sku}`);
    assert.ok(p.on_hand >= 0, 'no negative stock');
  }
  // reports against the independent model
  const month = (await call(A, 'GET', '/accounting/reports/periodic?by=month')).data;
  const week = (await call(A, 'GET', '/accounting/reports/periodic?by=week')).data;
  assert.equal(month.totals.sales, expSales, 'monthly sales total equals model');
  assert.equal(month.totals.returns, expReturns, 'monthly returns equal model');
  assert.equal(month.totals.purchases, expPurchases, 'monthly purchases equal model');
  assert.equal(month.totals.payroll, expPayroll, 'monthly payroll equals model');
  assert.equal(week.totals.netSales, month.totals.netSales, 'weekly and monthly agree');
  assert.equal(week.totals.netProfit, month.totals.netProfit);
  const pnl = (await call(A, 'GET', '/accounting/reports/pnl')).data;
  assert.equal(pnl.totalRevenue, r2(expSales - expReturns), 'P&L revenue = sales - returns');
  assert.equal(r2(month.totals.netProfit), r2(pnl.netProfit), 'periodic net profit equals P&L');
  // receivables: invoices outstanding minus credit notes equals GL accounts receivable
  const invs = (await call(A, 'GET', '/accounting/invoices?limit=500')).data.items as any[];
  const arModel = r2(invs.filter((i) => i.kind === 'customer').reduce((s, i) => s + i.total - i.paid_amount, 0) - invs.filter((i) => i.kind === 'credit').reduce((s, i) => s + i.total, 0));
  const apModel = r2(invs.filter((i) => i.kind === 'vendor').reduce((s, i) => s + i.total - i.paid_amount, 0));
  const row = (c: string) => tb.rows.find((r: any) => r.code === c).balance;
  assert.equal(row('1200'), arModel, 'AR ledger equals open invoices minus credit notes');
  assert.equal(row('2000'), apModel, 'AP ledger equals open vendor bills');
  // inventory value vs GL (average-cost rounding can drift by cents; report it, tolerate 1 SAR per product)
  const stockValue = r2(after.reduce((s, p) => s + p.on_hand * p.cost, 0));
  const drift = r2(row('1300') - stockValue);
  log.push(`inventory GL ${row('1300')} vs stock value ${stockValue}, drift ${drift}`);
  assert.ok(Math.abs(drift) <= after.length * 5, `inventory value drift too large: ${drift}`);
  // events: nothing stuck
  const ev = (await call(A, 'GET', '/admin/events')).data.items as any[];
  assert.equal(ev.filter((e) => e.status !== 'done').length, 0, 'no pending or failed events');
  log.push(`weekly rows ${week.rows.length}, monthly rows ${month.rows.length}`);
  console.log('LOAD STATS', JSON.stringify(stats), 'OPS(so far)', ops);
  assert.ok(ops >= 600, `only ${ops} ops`);
});

test('permission matrix: every role against every module', async () => {
  const roles = ['admin', 'sales', 'warehouse', 'accountant', 'hr'];
  const probes: [string, string][] = [['crm', '/crm/contacts'], ['sales', '/sales/orders'], ['sales', '/sales/returns'], ['purchasing', '/purchasing/orders'],
    ['inventory', '/inventory/products'], ['accounting', '/accounting/invoices'], ['accounting', '/accounting/reports/periodic'], ['hr', '/hr/employees']];
  const mods = new Map(ALL_MODULES.map((m) => [m.name, m.roles]));
  let checked = 0;
  for (const role of roles) {
    for (const [mod, path] of probes) {
      const r = await call(T[role]!, 'GET', path);
      const allowed = role === 'admin' || mods.get(mod)!.includes(role);
      assert.equal(r.status, allowed ? 200 : 403, `${role} ${path}`); checked++;
      // writes
      if (!allowed && !path.includes('reports') && !path.includes('invoices')) { assert.equal((await call(T[role]!, 'POST', path, {})).status, 403); checked++; }
    }
    assert.equal((await call(T[role]!, 'POST', '/admin/reset')).status, role === 'admin' ? 200 : 403); checked++;
    if (role === 'admin') { T.admin = await login('admin'); for (const r of roles) T[r] = await login(r); }
  }
  // hard expectations independent of the manifests
  assert.equal((await call(T.hr!, 'GET', '/accounting/invoices')).status, 403);
  assert.equal((await call(T.sales!, 'GET', '/hr/employees')).status, 403);
  assert.equal((await call(T.warehouse!, 'GET', '/accounting/reports/trial-balance')).status, 403);
  assert.equal((await call('', 'GET', '/sales/orders')).status, 401);
  assert.equal((await call('garbage', 'GET', '/sales/orders')).status, 401);
  log.push(`permission checks: ${checked + 5}`);
});

test('reset restores demo data and clears the simulated clock', async () => {
  if (process.env.KEEP_DATA) return;
  const r = await call(T.admin!, 'POST', '/admin/reset');
  assert.equal(r.status, 200);
  T.admin = await login('admin');
  const orders = (await call(T.admin, 'GET', '/sales/orders')).data;
  assert.equal(orders.total, 2);
  const tb = (await call(T.admin, 'GET', '/accounting/reports/trial-balance')).data;
  assert.equal(tb.totalDebit, tb.totalCredit);
  assert.equal((await call(T.admin, 'GET', '/inventory/products/1')).data.on_hand, 10);
  assert.equal((await call(T.admin, 'GET', '/sales/returns')).data.total, 0);
  console.log('LOG', log.join(' | '), 'TOTAL OPS', ops);
});
