import { HttpError, badRequest, forbidden, round2, vatOf, sum, VAT_RATE, docLineFields, docTotals, enumOpts, field, getRecord, patchRecord, priceDocument } from '@erp/core';
import type { AppContext, ModuleManifest, ResourceDef } from '@erp/core';
import type { PurchasingApi } from '@erp/contracts';

/** Approval rules are data: the matching rule with the highest "from total" decides who must approve. Default seed: 10,000 SAR, admin or accountant. */
const rules: ResourceDef = {
  name: 'approval_rules', table: 'pur_approval_rules', label: { en: 'Approval rule', ar: 'قاعدة موافقة' },
  sort: 'min_total', writeRoles: ['accountant'],
  fields: [
    field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
    field('min_total', 'money', 'From total (SAR)', 'من إجمالي (ر.س)', { required: true, list: true }),
    field('approver', 'enum', 'Approved by', 'يعتمدها', { required: true, default: 'any', list: true,
      options: enumOpts(['any', 'Admin or accountant', 'المدير أو المحاسب'], ['admin', 'Admin only', 'المدير فقط']) }),
  ],
  hooks: { validate(rec) { if (Number(rec.min_total) <= 0) throw new HttpError(400, 'From total must be above zero'); } },
};
const ruleFor = (ctx: AppContext, total: number) =>
  ctx.db.get('SELECT * FROM pur_approval_rules WHERE min_total <= ? ORDER BY min_total DESC LIMIT 1', total);

/** A reviewed purchase receipt. Created only by POST /purchasing/receipts/confirm (after a person checked it), never edited afterwards. */
const receipts: ResourceDef = {
  name: 'receipts', table: 'pur_receipts', label: { en: 'Purchase receipt', ar: 'إيصال شراء' },
  searchable: ['number', 'vendor_name', 'invoice_no'], numbering: { field: 'number', prefix: 'RCP' }, noCreate: true, noDelete: true,
  fields: [
    field('number', 'string', 'Number', 'الرقم', { readOnly: true, list: true }),
    field('vendor_id', 'ref', 'Supplier', 'المورّد', { readOnly: true, ref: { path: '/purchasing/vendors', label: 'name' } }),
    field('vendor_name', 'string', 'Supplier', 'المورّد', { readOnly: true, list: true }),
    field('invoice_no', 'string', 'Supplier invoice no.', 'رقم فاتورة المورّد', { readOnly: true, list: true }),
    field('receipt_date', 'date', 'Date', 'التاريخ', { readOnly: true, list: true }),
    field('subtotal', 'money', 'Subtotal', 'المجموع قبل الضريبة', { readOnly: true }),
    field('tax', 'money', 'VAT', 'الضريبة', { readOnly: true }),
    field('total', 'money', 'Total', 'الإجمالي', { readOnly: true, list: true }),
    field('stated_total', 'money', 'Total printed on receipt', 'الإجمالي المطبوع', { readOnly: true }),
    field('warnings', 'text', 'Accepted warnings', 'تنبيهات تم قبولها', { readOnly: true }),
  ],
  lines: { table: 'pur_receipt_lines', fk: 'receipt_id', fields: [
    field('code', 'string', 'Code', 'الرمز'),
    field('name', 'string', 'Item', 'البند'),
    field('product_id', 'ref', 'Stock product', 'منتج المخزون', { ref: { path: '/inventory/products', label: 'name' } }),
    field('qty', 'number', 'Qty', 'الكمية'),
    field('unit_price', 'money', 'Unit price', 'سعر الوحدة'),
    field('line_total', 'money', 'Total', 'الإجمالي'),
  ] },
  hooks: { lockedReason: () => 'Confirmed receipts are final. Correct mistakes with a new entry.' },
};

const num = (v: unknown) => (v === null || v === undefined || v === '' ? NaN : Number(v));

/** Check a reviewed receipt: normalise numbers, recompute totals, list every mismatch. Pure reads; used by both "check" and "confirm". */
function evaluateReceipt(ctx: AppContext, b: any) {
  const supplier = String(b.supplier ?? '').trim();
  if (!supplier) throw badRequest('Supplier name is required');
  const date = String(b.date ?? '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw badRequest('Date must be YYYY-MM-DD');
  if (!Array.isArray(b.lines) || b.lines.length === 0) throw badRequest('Add at least one line');
  const inv = ctx.services.get('inventory');
  const warnings: string[] = [];
  const lines = b.lines.map((l: any, i: number) => {
    const n = i + 1;
    const qty = num(l.qty), price = num(l.unit_price);
    if (!Number.isFinite(qty) || qty <= 0) throw badRequest(`Line ${n}: quantity must be greater than zero`);
    if (!Number.isFinite(price) || price < 0) throw badRequest(`Line ${n}: unit price is invalid`);
    const given = num(l.line_total);
    const lineTotal = Number.isFinite(given) ? round2(given) : round2(qty * price);
    if (Math.abs(round2(qty * price) - lineTotal) > 0.011) warnings.push(`Line ${n}: ${qty} x ${price} = ${round2(qty * price)} but the line total is ${lineTotal}`);
    let productId: number | null = null;
    if (l.product_id !== undefined && l.product_id !== null && l.product_id !== '') {
      productId = Number(l.product_id);
      if (!inv.getProduct(productId)) throw badRequest(`Line ${n}: product ${l.product_id} not found`);
    }
    const name = String(l.name ?? '').trim() || String(l.code ?? '').trim();
    if (!name) throw badRequest(`Line ${n}: item name or code is required`);
    return { productId, name, code: String(l.code ?? '').trim() || null, qty, unitPrice: round2(price), lineTotal };
  });
  const vatGiven = num(b.vat), stated = num(b.stated_total), statedSub = num(b.stated_subtotal);
  const inclusive = b.prices_include_vat === true;
  let subtotal: number, tax: number, total: number;
  if (inclusive) {
    // Supermarket style: every printed line price already contains 15% VAT. The printed grand total wins over the line sum when they differ by rounding only.
    const gross = sum(lines.map((l: any) => l.lineTotal));
    total = gross;
    if (Number.isFinite(stated)) {
      if (Math.abs(stated - gross) > 0.05) warnings.push(`Lines add up to ${gross} but the receipt total is ${round2(stated)}`);
      else total = round2(stated);
    }
    subtotal = round2(total / (1 + VAT_RATE));
    tax = round2(total - subtotal);
    if (Number.isFinite(vatGiven) && Math.abs(tax - vatGiven) > 0.02) warnings.push(`VAT works out to ${tax} but the receipt says ${round2(vatGiven)}`);
    if (Number.isFinite(statedSub) && Math.abs(statedSub - subtotal) > 0.02) warnings.push(`Subtotal works out to ${subtotal} but the receipt says ${round2(statedSub)}`);
    // Store lines before VAT; the last line absorbs rounding so lines add up to the subtotal.
    let left = subtotal;
    lines.forEach((l: any, i: number) => {
      const net = i === lines.length - 1 ? round2(left) : round2(l.lineTotal / (1 + VAT_RATE));
      left = round2(left - net);
      l.unitPrice = round2(net / l.qty);
      l.lineTotal = net;
    });
  } else {
    subtotal = sum(lines.map((l: any) => l.lineTotal));
    tax = Number.isFinite(vatGiven) ? round2(vatGiven) : vatOf(subtotal);
    if (Math.abs(tax - vatOf(subtotal)) > 0.02) warnings.push(`VAT ${tax} is not 15% of ${subtotal} (expected ${vatOf(subtotal)})`);
    total = round2(subtotal + tax);
    if (Number.isFinite(stated) && Math.abs(stated - total) > 0.011) warnings.push(`Subtotal + VAT = ${total} but the receipt total is ${round2(stated)}`);
    if (Number.isFinite(statedSub) && Math.abs(statedSub - subtotal) > 0.011) warnings.push(`Lines add up to ${subtotal} but the receipt subtotal is ${round2(statedSub)}`);
  }
  const vat = String(b.vat_number ?? '').replace(/\s/g, '');
  const vendor = (vat && ctx.db.get('SELECT id, name FROM pur_vendors WHERE vat_number = ?', vat))
    || ctx.db.get('SELECT id, name FROM pur_vendors WHERE lower(name) = lower(?)', supplier);
  const invoiceNo = String(b.invoice_no ?? '').trim() || null;
  const duplicate = vendor && invoiceNo ? ctx.db.get('SELECT number FROM pur_receipts WHERE vendor_id = ? AND invoice_no = ?', vendor.id, invoiceNo) : null;
  return { supplier, vat, date, invoiceNo, lines, subtotal, tax, total, stated: Number.isFinite(stated) ? round2(stated) : null, warnings, vendor: vendor ?? null, duplicate: duplicate?.number ?? null };
}

const vendors: ResourceDef = {
  name: 'vendors', table: 'pur_vendors', label: { en: 'Vendor', ar: 'مورّد' },
  searchable: ['name', 'email', 'phone'], sort: 'name',
  fields: [
    field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
    field('email', 'string', 'Email', 'البريد الإلكتروني', { list: true }),
    field('phone', 'string', 'Phone', 'الجوال', { list: true }),
    field('city', 'string', 'City', 'المدينة', { list: true }),
    field('vat_number', 'string', 'VAT number', 'الرقم الضريبي'),
  ],
};

const orders: ResourceDef = {
  name: 'orders', table: 'pur_orders', label: { en: 'Purchase order', ar: 'أمر شراء' },
  searchable: ['number', 'vendor_name'], numbering: { field: 'number', prefix: 'PO' },
  fields: [
    field('number', 'string', 'Number', 'الرقم', { readOnly: true, list: true }),
    field('vendor_id', 'ref', 'Vendor', 'المورّد', { required: true, ref: { path: '/purchasing/vendors', label: 'name' } }),
    field('vendor_name', 'string', 'Vendor', 'المورّد', { readOnly: true, list: true }),
    field('order_date', 'date', 'Date', 'التاريخ', { list: true }),
    field('status', 'enum', 'Status', 'الحالة', { readOnly: true, default: 'draft', list: true,
      options: enumOpts(['draft', 'Draft', 'مسودة'], ['ordered', 'Ordered', 'تم الطلب'], ['received', 'Received', 'تم الاستلام'], ['cancelled', 'Cancelled', 'ملغي']) }),
    ...docTotals(),
    field('approval', 'enum', 'Approval', 'الموافقة', { readOnly: true, default: 'not_required', list: true,
      options: enumOpts(['not_required', 'Not required', 'غير مطلوبة'], ['pending', 'Pending approval', 'بانتظار الموافقة'], ['approved', 'Approved', 'تمت الموافقة'], ['rejected', 'Rejected', 'مرفوض']) }),
    field('notes', 'text', 'Notes', 'ملاحظات'),
  ],
  lines: { table: 'pur_order_lines', fk: 'order_id', fields: docLineFields() },
  actions: [
    { key: 'approve', label: { en: 'Approve', ar: 'موافقة' }, method: 'POST', path: '/purchasing/orders/:id/approve',
      when: { field: 'approval', in: ['pending'] }, style: 'primary' },
    { key: 'reject', label: { en: 'Reject', ar: 'رفض' }, method: 'POST', path: '/purchasing/orders/:id/reject',
      when: { field: 'approval', in: ['pending'] }, style: 'danger', confirm: true },
    { key: 'order', label: { en: 'Place order', ar: 'إرسال الطلب' }, method: 'POST', path: '/purchasing/orders/:id/order',
      when: { field: 'status', in: ['draft'] }, style: 'primary' },
    { key: 'receive', label: { en: 'Receive goods', ar: 'استلام البضاعة' }, method: 'POST', path: '/purchasing/orders/:id/receive',
      when: { field: 'status', in: ['ordered'] }, style: 'primary' },
    { key: 'cancel', label: { en: 'Cancel', ar: 'إلغاء' }, method: 'POST', path: '/purchasing/orders/:id/cancel',
      when: { field: 'status', in: ['draft', 'ordered'] }, style: 'danger', confirm: true },
  ],
  hooks: {
    lockedReason: (o) => (o.status === 'draft' ? null : 'Only draft orders can be changed'),
    beforeSave(rec, lines, ctx) {
      const v = ctx.db.get('SELECT name FROM pur_vendors WHERE id = ?', rec.vendor_id);
      if (!v) throw new HttpError(400, 'Vendor not found');
      rec.vendor_name = v.name;
      rec.order_date ??= ctx.today();
      const inv = ctx.services.get('inventory');
      // For purchases the default price is the product's current cost.
      priceDocument(rec, lines, (id) => {
        const p = inv.getProduct(id);
        return p && { name: p.name, defaultPrice: p.cost };
      });
      // Big orders need a manager's sign-off; editing a draft starts the approval over.
      const rule = ruleFor(ctx, rec.total);
      rec.approval = rule ? 'pending' : 'not_required';
      rec.approver = rule?.approver ?? null;
    },
  },
};

function setStatus(ctx: AppContext, id: string, from: string[], to: string) {
  const o = getRecord(ctx.db, orders, id);
  if (!from.includes(o.status)) throw new HttpError(409, `Order is ${o.status}; cannot move to ${to}`);
  patchRecord(ctx.db, 'pur_orders', o.id, { status: to });
  return o;
}

export const purchasing: ModuleManifest = {
  name: 'purchasing',
  label: { en: 'Purchasing', ar: 'المشتريات' },
  dependsOn: ['inventory'],
  roles: ['warehouse', 'accountant'],
  migrations: ["ALTER TABLE pur_orders ADD COLUMN approval TEXT DEFAULT 'not_required'", 'ALTER TABLE pur_orders ADD COLUMN approver TEXT',
    `INSERT INTO pur_approval_rules (name, min_total, approver) SELECT 'Default (10,000+)', 10000, 'any' WHERE EXISTS (SELECT 1 FROM pur_orders) AND NOT EXISTS (SELECT 1 FROM pur_approval_rules)`],
  menu: [
    { key: 'pur-orders', path: '/purchasing/orders', icon: 'cart', label: { en: 'Purchase orders', ar: 'أوامر الشراء' } },
    { key: 'pur-receipts', path: '/purchasing/receipts', icon: 'receipt', label: { en: 'Purchase receipts', ar: 'إيصالات الشراء' } },
    { key: 'pur-scan', path: '/purchasing/scan', icon: 'camera', label: { en: 'Scan a receipt (AI)', ar: 'مسح إيصال (ذكاء اصطناعي)' } },
    { key: 'pur-rules', path: '/purchasing/approval_rules', icon: 'edit', label: { en: 'Approval rules', ar: 'قواعد الموافقة' } },
    { key: 'pur-vendors', path: '/purchasing/vendors', icon: 'store', label: { en: 'Vendors', ar: 'الموردون' } },
  ],
  resources: [orders, vendors, receipts, rules],
  services(ctx) {
    const api: PurchasingApi = {
      getVendor: (id) => ctx.db.get('SELECT id, name FROM pur_vendors WHERE id = ?', id) as any,
    };
    ctx.services.register('purchasing', api);
  },
  routes(ctx, router) {
    const api = router.scoped('purchasing');
    // Review step: nothing is saved. Returns the recomputed totals and every mismatch so the person can fix or accept them.
    api.post('/receipts/check', (req) => {
      const r = evaluateReceipt(ctx, req.body);
      return { subtotal: r.subtotal, vat: r.tax, total: r.total, warnings: r.warnings, supplier_exists: !!r.vendor, duplicate_of: r.duplicate };
    });
    // Confirm step: a person reviewed the numbers. Creates the supplier if new, then announces the receipt; inventory and accounting react.
    api.post('/receipts/confirm', (req) => {
      const r = evaluateReceipt(ctx, req.body);
      if (r.duplicate) throw new HttpError(409, `This supplier invoice was already entered as ${r.duplicate}`);
      if (r.warnings.length && req.body.accept_warnings !== true) throw new HttpError(409, `Check the receipt: ${r.warnings.join('; ')}`);
      const vendorId = r.vendor?.id ?? ctx.db.run('INSERT INTO pur_vendors (name, vat_number) VALUES (?, ?)', r.supplier, r.vat || null).id;
      if (!r.vendor) ctx.db.audit?.log('pur_vendors', vendorId, 'create', null, { name: r.supplier, vat_number: r.vat });
      const vendorName = r.vendor?.name ?? r.supplier;
      const number = ctx.nextNumber('RCP');
      const rec = { number, vendor_id: vendorId, vendor_name: vendorName, invoice_no: r.invoiceNo, receipt_date: r.date, subtotal: r.subtotal, tax: r.tax, total: r.total,
        stated_total: r.stated, warnings: r.warnings.join('; ') || null };
      const keys = Object.keys(rec);
      const id = ctx.db.run(`INSERT INTO pur_receipts (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...keys.map((k) => (rec as any)[k])).id;
      ctx.db.audit?.log('pur_receipts', id, 'create', null, rec);
      for (const l of r.lines)
        ctx.db.run('INSERT INTO pur_receipt_lines (receipt_id, product_id, name, code, qty, unit_price, line_total) VALUES (?,?,?,?,?,?,?)', id, l.productId, l.name, l.code, l.qty, l.unitPrice, l.lineTotal);
      const stockSubtotal = sum(r.lines.filter((l: any) => l.productId !== null).map((l: any) => l.lineTotal));
      ctx.bus.publish('purchasing.receipt.confirmed', {
        receiptId: id, number, vendorName, invoiceNo: r.invoiceNo, date: r.date,
        lines: r.lines.map((l: any) => ({ productId: l.productId, name: l.name, qty: l.qty, unitPrice: l.unitPrice, lineTotal: l.lineTotal })),
        stockSubtotal, expenseSubtotal: round2(r.subtotal - stockSubtotal), subtotal: r.subtotal, tax: r.tax, total: r.total,
      });
      return { ...getRecord(ctx.db, receipts, id), vendor_created: !r.vendor };
    });
    const decide = (id: string, role: string | undefined, to: 'approved' | 'rejected') => {
      const o = getRecord(ctx.db, orders, id);
      const who = o.approver ?? 'any';
      if (role !== 'admin' && !(who === 'any' && role === 'accountant')) throw forbidden(who === 'admin' ? 'Only an admin can approve this order' : 'Only an admin or accountant can approve purchase orders');
      if (o.status !== 'draft' || o.approval !== 'pending') throw new HttpError(409, 'This order is not waiting for approval');
      patchRecord(ctx.db, 'pur_orders', o.id, { approval: to });
      return getRecord(ctx.db, orders, o.id);
    };
    api.post('/orders/:id/approve', (req) => decide(req.params.id!, req.user?.role, 'approved'));
    api.post('/orders/:id/reject', (req) => decide(req.params.id!, req.user?.role, 'rejected'));
    api.post('/orders/:id/order', (req) => {
      const cur = getRecord(ctx.db, orders, req.params.id!);
      if (cur.approval === 'pending') throw new HttpError(409, 'Needs approval before it can be ordered');
      if (cur.approval === 'rejected') throw new HttpError(409, 'Approval was rejected; edit the order to ask again');
      setStatus(ctx, req.params.id!, ['draft'], 'ordered');
      return getRecord(ctx.db, orders, req.params.id!);
    });
    api.post('/orders/:id/cancel', (req) => {
      setStatus(ctx, req.params.id!, ['draft', 'ordered'], 'cancelled');
      return getRecord(ctx.db, orders, req.params.id!);
    });
    api.post('/orders/:id/receive', (req) => {
      const o = setStatus(ctx, req.params.id!, ['ordered'], 'received');
      ctx.bus.publish('purchasing.order.received', {
        orderId: o.id, number: o.number, vendorId: o.vendor_id, vendorName: o.vendor_name,
        lines: o.lines.map((l: any) => ({ productId: l.product_id, name: l.name, qty: l.qty, unitPrice: l.unit_price })),
        subtotal: o.subtotal, tax: o.tax, total: o.total,
      });
      return getRecord(ctx.db, orders, o.id);
    });
  },
  kpis(ctx) {
    const pend = ctx.db.get("SELECT COUNT(*) n FROM pur_orders WHERE approval = 'pending' AND status = 'draft'")!.n;
    const r = ctx.db.get(`SELECT COALESCE(SUM(CASE WHEN status='ordered' THEN 1 END),0) open_po,
      COALESCE(SUM(CASE WHEN status='ordered' THEN total END),0) open_val FROM pur_orders`)!;
    return [{ key: 'pur.open', label: { en: 'Open purchase orders', ar: 'أوامر شراء مفتوحة' }, value: r.open_po, format: 'int', icon: 'cart' },
      { key: 'pur.approvals', label: { en: 'Orders awaiting approval', ar: 'أوامر بانتظار الموافقة' }, value: pend, format: 'int', icon: 'warning' }];
  },
  seed(ctx) {
    ctx.db.run("INSERT INTO pur_approval_rules (name, min_total, approver) VALUES ('Default (10,000+)', 10000, 'any'), ('Very large (50,000+)', 50000, 'admin')");
    const v: [string, string, string, string][] = [
      ['Gulf Electronics Supply', 'orders@gulf-demo.example', '0110000001', 'Riyadh'],
      ['Eastern Furniture House', 'sales@eastern-demo.example', '0130000002', 'Dammam'],
    ];
    for (const [name, email, phone, city] of v)
      ctx.db.run('INSERT INTO pur_vendors (name,email,phone,city,vat_number) VALUES (?,?,?,?,?)', name, email, phone, city, '300000000000003');
    const rec: any = { vendor_id: 1 };
    const lines: any[] = [{ product_id: 3, qty: 20 }, { product_id: 4, qty: 30 }];
    orders.hooks!.beforeSave!(rec, lines, ctx);
    rec.status = 'ordered';
    rec.number = ctx.nextNumber('PO');
    const keys = Object.keys(rec);
    const id = ctx.db.run(`INSERT INTO pur_orders (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})`, ...keys.map((k) => rec[k])).id;
    for (const l of lines)
      ctx.db.run('INSERT INTO pur_order_lines (order_id,product_id,name,qty,unit_price,line_total) VALUES (?,?,?,?,?,?)', id, l.product_id, l.name, l.qty, l.unit_price, l.line_total);
  },
};
