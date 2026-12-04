import { HttpError, badRequest, docLineFields, docTotals, enumOpts, field, getRecord, patchRecord, priceDocument, round2, vatOf } from '@erp/core';
import type { AppContext, ModuleManifest, ResourceDef } from '@erp/core';

const orders: ResourceDef = {
  name: 'orders', table: 'sal_orders', label: { en: 'Sales order', ar: 'أمر بيع' },
  searchable: ['number', 'customer_name'], numbering: { field: 'number', prefix: 'SO' },
  fields: [
    field('number', 'string', 'Number', 'الرقم', { readOnly: true, list: true }),
    field('customer_id', 'ref', 'Customer', 'العميل', { required: true,
      ref: { path: '/crm/contacts', label: 'name', filter: { kind: 'customer' } } }),
    field('customer_name', 'string', 'Customer', 'العميل', { readOnly: true, list: true }),
    field('order_date', 'date', 'Date', 'التاريخ', { list: true }),
    field('status', 'enum', 'Status', 'الحالة', { readOnly: true, default: 'draft', list: true,
      options: enumOpts(['draft', 'Draft', 'مسودة'], ['confirmed', 'Confirmed', 'مؤكد'], ['paid', 'Paid', 'مدفوع'], ['cancelled', 'Cancelled', 'ملغي']) }),
    ...docTotals(),
    field('notes', 'text', 'Notes', 'ملاحظات'),
  ],
  lines: { table: 'sal_order_lines', fk: 'order_id', fields: docLineFields() },
  actions: [
    { key: 'confirm', label: { en: 'Confirm order', ar: 'تأكيد الأمر' }, method: 'POST', path: '/sales/orders/:id/confirm',
      when: { field: 'status', in: ['draft'] }, style: 'primary' },
    { key: 'cancel', label: { en: 'Cancel', ar: 'إلغاء' }, method: 'POST', path: '/sales/orders/:id/cancel',
      when: { field: 'status', in: ['draft'] }, style: 'danger', confirm: true },
  ],
  hooks: {
    lockedReason: (o) => (o.status === 'draft' ? null : 'Only draft orders can be changed'),
    validate(rec, _lines, ctx) {
      const c = ctx.services.get('crm').getCustomer(Number(rec.customer_id));
      if (!c) throw badRequest('Customer not found');
      if (c.kind !== 'customer') throw badRequest('Convert the lead to a customer first');
    },
    beforeSave(rec, lines, ctx) {
      const crm = ctx.services.get('crm');
      const inv = ctx.services.get('inventory');
      rec.customer_name = crm.getCustomer(Number(rec.customer_id))!.name;
      rec.order_date ??= ctx.today();
      priceDocument(rec, lines, (id) => {
        const p = inv.getProduct(id);
        return p && { name: p.name, defaultPrice: p.price };
      });
    },
  },
};

const returns: ResourceDef = {
  name: 'returns', table: 'sal_returns', label: { en: 'Sales return', ar: 'مرتجع مبيعات' },
  searchable: ['number', 'order_number', 'customer_name'], numbering: { field: 'number', prefix: 'SR' },
  fields: [
    field('number', 'string', 'Number', 'الرقم', { readOnly: true, list: true }),
    field('order_id', 'ref', 'Sales order', 'أمر البيع', { required: true,
      ref: { path: '/sales/orders', label: 'number' } }),
    field('order_number', 'string', 'Order', 'الأمر', { readOnly: true, list: true }),
    field('customer_name', 'string', 'Customer', 'العميل', { readOnly: true, list: true }),
    field('date', 'date', 'Date', 'التاريخ', { list: true }),
    field('reason', 'string', 'Reason', 'السبب'),
    field('status', 'enum', 'Status', 'الحالة', { readOnly: true, default: 'draft', list: true,
      options: enumOpts(['draft', 'Draft', 'مسودة'], ['posted', 'Posted', 'مرحّل'], ['cancelled', 'Cancelled', 'ملغي']) }),
    ...docTotals(),
  ],
  lines: { table: 'sal_return_lines', fk: 'return_id', fields: docLineFields() },
  actions: [
    { key: 'post', label: { en: 'Post return', ar: 'ترحيل المرتجع' }, method: 'POST', path: '/sales/returns/:id/post',
      when: { field: 'status', in: ['draft'] }, style: 'primary', confirm: true },
    { key: 'cancel', label: { en: 'Cancel', ar: 'إلغاء' }, method: 'POST', path: '/sales/returns/:id/cancel',
      when: { field: 'status', in: ['draft'] }, style: 'danger', confirm: true },
  ],
  hooks: {
    lockedReason: (r) => (r.status === 'draft' ? null : 'Only draft returns can be changed'),
    validate(rec, lines, ctx, existing) {
      const o = ctx.db.get('SELECT * FROM sal_orders WHERE id = ?', rec.order_id);
      if (!o) throw badRequest('Sales order not found');
      if (!['confirmed', 'paid'].includes(o.status)) throw badRequest('Only confirmed or paid orders can have returns');
      checkReturnable(ctx, o.id, lines ?? [], existing?.id ?? 0);
    },
    beforeSave(rec, lines, ctx) {
      const o = ctx.db.get('SELECT * FROM sal_orders WHERE id = ?', rec.order_id)!;
      rec.order_number = o.number;
      rec.customer_name = o.customer_name;
      rec.date ??= ctx.today();
      const price = soldPrices(ctx, o.id);
      priceDocument(rec, lines, (id) => {
        const p = price.get(id);
        return p && { name: p.name, defaultPrice: p.unit };
      });
      // A return is always priced at what the customer was charged, whatever the client sent.
      for (const l of lines!) {
        l.unit_price = price.get(Number(l.product_id))!.unit;
        l.line_total = round2(l.qty * l.unit_price);
      }
      rec.subtotal = round2(lines!.reduce((s, l) => s + l.line_total, 0));
      rec.tax = vatOf(rec.subtotal);
      rec.total = round2(rec.subtotal + rec.tax);
    },
  },
};

/** Quantity sold per product on an order and the average price charged. */
function soldPrices(ctx: AppContext, orderId: number) {
  const m = new Map<number, { name: string; qty: number; unit: number }>();
  for (const l of ctx.db.all('SELECT product_id, name, qty, line_total FROM sal_order_lines WHERE order_id = ?', orderId)) {
    const e = m.get(l.product_id) ?? { name: l.name, qty: 0, unit: 0, total: 0 } as any;
    e.qty += l.qty; e.total = (e.total ?? 0) + l.line_total; e.unit = round2(e.total / e.qty);
    m.set(l.product_id, e);
  }
  return m;
}

function checkReturnable(ctx: AppContext, orderId: number, lines: any[], excludeReturnId: number) {
  const sold = soldPrices(ctx, orderId);
  const back = new Map<number, number>();
  for (const r of ctx.db.all(`SELECT l.product_id, SUM(l.qty) q FROM sal_return_lines l JOIN sal_returns r ON r.id = l.return_id
      WHERE r.order_id = ? AND r.status = 'posted' AND r.id != ? GROUP BY l.product_id`, orderId, excludeReturnId))
    back.set(r.product_id, r.q);
  const want = new Map<number, number>();
  for (const l of lines) {
    const pid = Number(l.product_id);
    if (!sold.has(pid)) throw badRequest(`Product ${pid} is not on this order`);
    want.set(pid, (want.get(pid) ?? 0) + Number(l.qty));
  }
  for (const [pid, q] of want) {
    const left = sold.get(pid)!.qty - (back.get(pid) ?? 0);
    if (q > left) throw new HttpError(409, `Cannot return ${q} of ${sold.get(pid)!.name}: only ${left} left to return on this order`);
  }
}

function postReturn(ctx: AppContext, id: string) {
  const r = getRecord(ctx.db, returns, id);
  if (r.status !== 'draft') throw new HttpError(409, 'Only draft returns can be posted');
  checkReturnable(ctx, r.order_id, r.lines, r.id);
  patchRecord(ctx.db, 'sal_returns', r.id, { status: 'posted' });
  ctx.bus.publish('sales.return.posted', {
    returnId: r.id, number: r.number, orderNumber: r.order_number, customerName: r.customer_name,
    lines: r.lines.map((l: any) => ({ productId: l.product_id, name: l.name, qty: l.qty, unitPrice: l.unit_price })),
    subtotal: r.subtotal, tax: r.tax, total: r.total,
  });
  return getRecord(ctx.db, returns, r.id);
}

function confirm(ctx: AppContext, id: string) {
  const o = getRecord(ctx.db, orders, id);
  if (o.status !== 'draft') throw new HttpError(409, 'Only draft orders can be confirmed');
  const inv = ctx.services.get('inventory');
  // Stock check goes through the inventory contract, never its tables.
  const need = new Map<number, number>();
  for (const l of o.lines) need.set(l.product_id, (need.get(l.product_id) ?? 0) + l.qty);
  for (const [pid, qty] of need) {
    const have = inv.available(pid);
    if (have < qty) throw new HttpError(409, `Not enough stock for ${inv.getProduct(pid)?.name}: need ${qty}, have ${have}`);
  }
  patchRecord(ctx.db, 'sal_orders', o.id, { status: 'confirmed' });
  ctx.bus.publish('sales.order.confirmed', {
    orderId: o.id, number: o.number, customerId: o.customer_id, customerName: o.customer_name,
    lines: o.lines.map((l: any) => ({ productId: l.product_id, name: l.name, qty: l.qty, unitPrice: l.unit_price })),
    subtotal: o.subtotal, tax: o.tax, total: o.total,
  });
  return getRecord(ctx.db, orders, o.id);
}

export const sales: ModuleManifest = {
  name: 'sales',
  label: { en: 'Sales', ar: 'المبيعات' },
  dependsOn: ['crm', 'inventory'],
  roles: ['sales'],
  menu: [
    { key: 'sal-orders', path: '/sales/orders', icon: 'receipt', label: { en: 'Sales orders', ar: 'أوامر البيع' } },
    { key: 'sal-returns', path: '/sales/returns', icon: 'swap', label: { en: 'Sales returns', ar: 'مرتجعات المبيعات' } },
  ],
  resources: [orders, returns],
  routes(ctx, router) {
    const api = router.scoped('sales');
    api.post('/orders/:id/confirm', (req) => confirm(ctx, req.params.id!));
    api.post('/returns/:id/post', (req) => postReturn(ctx, req.params.id!));
    api.post('/returns/:id/cancel', (req) => {
      const r = getRecord(ctx.db, returns, req.params.id!);
      if (r.status !== 'draft') throw new HttpError(409, 'Only draft returns can be cancelled');
      patchRecord(ctx.db, 'sal_returns', r.id, { status: 'cancelled' });
      return getRecord(ctx.db, returns, r.id);
    });
    api.post('/orders/:id/cancel', (req) => {
      const o = getRecord(ctx.db, orders, req.params.id!);
      if (o.status !== 'draft') throw new HttpError(409, 'Only draft orders can be cancelled');
      patchRecord(ctx.db, 'sal_orders', o.id, { status: 'cancelled' });
      return getRecord(ctx.db, orders, o.id);
    });
  },
  subscriptions(ctx) {
    ctx.bus.subscribe('accounting.invoice.paid', 'sales.mark-paid', (e) => {
      if (e.kind !== 'customer') return;
      const o = ctx.db.get('SELECT id FROM sal_orders WHERE number = ?', e.orderNumber);
      if (o) patchRecord(ctx.db, 'sal_orders', o.id, { status: 'paid' });
    });
  },
  kpis(ctx) {
    const r = ctx.db.get(`SELECT COALESCE(SUM(CASE WHEN status IN ('confirmed','paid') THEN total END),0)
      - (SELECT COALESCE(SUM(total),0) FROM sal_returns WHERE status = 'posted') sold,
      COALESCE(SUM(CASE WHEN status='draft' THEN 1 END),0) drafts FROM sal_orders`)!;
    return [
      { key: 'sal.sold', label: { en: 'Net sales (after returns)', ar: 'صافي المبيعات بعد المرتجعات' }, value: r.sold, format: 'money', icon: 'receipt' },
      { key: 'sal.drafts', label: { en: 'Draft orders', ar: 'أوامر مسودة' }, value: r.drafts, format: 'int', icon: 'edit' },
    ];
  },
  seed(ctx) {
    // Two demo orders go through the real flow: create draft, confirm (events do the rest).
    const mk = (customer: number, lines: [number, number][]) => {
      const rec: any = { customer_id: customer };
      const ls: any[] = lines.map(([product_id, qty]) => ({ product_id, qty }));
      orders.hooks!.beforeSave!(rec, ls, ctx);
      rec.status = 'draft';
      rec.number = ctx.nextNumber('SO');
      const keys = Object.keys(rec);
      const id = ctx.db.run(`INSERT INTO sal_orders (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...keys.map((k) => rec[k])).id;
      for (const l of ls)
        ctx.db.run('INSERT INTO sal_order_lines (order_id,product_id,name,qty,unit_price,line_total) VALUES (?,?,?,?,?,?)', id, l.product_id, l.name, l.qty, l.unit_price, l.line_total);
      return id;
    };
    confirm(ctx, String(mk(1, [[1, 2], [3, 2]])));
    mk(2, [[2, 4], [4, 4]]);
  },
};
