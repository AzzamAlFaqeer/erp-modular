import { open, labels, tap } from './lib.mjs';
const BASE = 'https://erp.alazzamdev.com/api';
const login = async (role) => (await (await fetch(BASE + '/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${role}@demo.local`, password: 'demo1234' }) })).json()).token;
const api = async (m, path, tok, body) => { const r = await fetch(BASE + path, { method: m, headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tok }, body: body && JSON.stringify(body) }); return r.json(); };
const tok = await login('admin'), wtok = await login('warehouse');
const log = (s) => console.log('[admin] ' + s);
const { b, ctxPage } = {}; 
const { b: br, p } = await open('admin');
const ctx = p.context(); await p.setViewportSize({ width: 1280, height: 1100 }); await p.waitForTimeout(1500);
// 1 valid CSV import
const before = (await api('GET', '/crm/contacts?limit=500', tok)).total;
await tap(p, 'جهات الاتصال', 'button');
await tap(p, 'استيراد CSV', 'button');
await p.locator('textarea').last().focus(); await p.waitForTimeout(700);
await p.keyboard.type('name,kind\nCSV Import One,customer\nCSV Import Two,lead', { delay: 5 });
await p.screenshot({ path: '/tmp/shots/r4-csv-valid-filled.png' });
await tap(p, 'استيراد', 'button'); await p.waitForTimeout(2500);
const after = (await api('GET', '/crm/contacts?limit=500', tok));
log(`valid CSV import via UI: contacts ${before} -> ${after.total}; both found=${['CSV Import One','CSV Import Two'].every(n => after.items.some(c => c.name === n))}`);
await p.screenshot({ path: '/tmp/shots/r4-csv-valid-after.png' });
// 2 overpay
const inv = (await api('GET', '/accounting/invoices?limit=500', tok)).items.find(i => i.kind === 'customer' && ['open','partial'].includes(i.status));
const bal = Math.round((inv.total - inv.paid_amount) * 100) / 100;
await tap(p, 'الفواتير', 'button');
await tap(p, inv.number, 'row');
await tap(p, 'تسجيل دفعة', 'button');
await p.keyboard.type(String(bal + 1000));
await tap(p, 'تأكيد', 'button'); await p.waitForTimeout(1500);
const errs = (await labels(p)).filter(x => /more than|balance|أكبر|المتبقي/i.test(x));
const a = await api('GET', `/accounting/invoices/${inv.id}`, tok);
log(`overpay via UI on ${inv.number} (balance ${bal}, tried ${bal + 1000}): UI text=${JSON.stringify(errs.slice(0,2))}; paid_amount ${inv.paid_amount} -> ${a.paid_amount} (unchanged=${a.paid_amount === inv.paid_amount})`);
await p.screenshot({ path: '/tmp/shots/r4-overpay-error.png' });
await p.keyboard.press('Escape'); await p.waitForTimeout(800);
// 3 print
const pop = ctx.waitForEvent('popup', { timeout: 15000 }).catch(() => null);
await tap(p, 'طباعة / PDF', 'button');
const w = await pop;
if (w) {
  await w.waitForTimeout(1500);
  await w.screenshot({ path: '/tmp/shots/r4-invoice-print.png' });
  await w.pdf({ path: '/tmp/shots/invoice-' + inv.number + '.pdf', format: 'A4' });
  log(`print button opened popup: title=${await w.title()}, has svg QR=${await w.evaluate(() => !!document.querySelector('svg'))}`);
} else log('print popup did NOT open');
await p.screenshot({ path: '/tmp/shots/r4-invoice-detail.png' });
// 4 warehouses stock + audit
await tap(p, 'المخزون حسب المستودع', 'button');
await p.screenshot({ path: '/tmp/shots/r4-stock-by-warehouse.png' });
log('stock page labels with Jeddah/جدة: ' + (await labels(p)).filter(x => /جدة|Jeddah|Main|الرئيسي/.test(x)).length);
// 5 approval
const po = await api('POST', '/purchasing/orders', wtok, { vendor_id: 1, lines: [{ product_id: 1, qty: 5, unit_price: 3000 }] });
log(`big PO ${po.number} created by warehouse: approval=${po.approval}, total=${po.total}`);
const tryOrder = await fetch(BASE + `/purchasing/orders/${po.id}/order`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: 'Bearer ' + wtok }, body: '{}' });
log(`warehouse tries to order before approval: HTTP ${tryOrder.status}`);
await tap(p, 'أوامر الشراء', 'button');
await tap(p, po.number, 'row');
await p.screenshot({ path: '/tmp/shots/r4-po-pending-approval.png' });
await tap(p, 'موافقة', 'button'); await p.waitForTimeout(1500);
const po2 = await api('GET', `/purchasing/orders/${po.id}`, tok);
log(`admin clicked Approve in UI: approval ${po.approval} -> ${po2.approval}`);
await p.screenshot({ path: '/tmp/shots/r4-po-approved.png' });
// 6 audit page
await tap(p, 'سجل التغييرات', 'button'); await p.waitForTimeout(1000);
await p.screenshot({ path: '/tmp/shots/r4-audit-log.png' });
const au = await api('GET', '/admin/audit?q=approval&limit=5', tok);
log('audit rows for approval: ' + JSON.stringify(au.items.slice(0, 2).map(r => [r.user_email, r.field, r.old_value, r.new_value])));
await br.close();
