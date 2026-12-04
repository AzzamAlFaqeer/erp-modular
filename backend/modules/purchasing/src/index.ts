import { HttpError, docLineFields, docTotals, enumOpts, field, getRecord, patchRecord, priceDocument } from '@erp/core';
import type { AppContext, ModuleManifest, ResourceDef } from '@erp/core';
import type { PurchasingApi } from '@erp/contracts';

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
    field('notes', 'text', 'Notes', 'ملاحظات'),
  ],
  lines: { table: 'pur_order_lines', fk: 'order_id', fields: docLineFields() },
  actions: [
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
  menu: [
    { key: 'pur-orders', path: '/purchasing/orders', icon: 'cart', label: { en: 'Purchase orders', ar: 'أوامر الشراء' } },
    { key: 'pur-vendors', path: '/purchasing/vendors', icon: 'store', label: { en: 'Vendors', ar: 'الموردون' } },
  ],
  resources: [orders, vendors],
  services(ctx) {
    const api: PurchasingApi = {
      getVendor: (id) => ctx.db.get('SELECT id, name FROM pur_vendors WHERE id = ?', id) as any,
    };
    ctx.services.register('purchasing', api);
  },
  routes(ctx, router) {
    const api = router.scoped('purchasing');
    api.post('/orders/:id/order', (req) => {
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
    const r = ctx.db.get(`SELECT COALESCE(SUM(CASE WHEN status='ordered' THEN 1 END),0) open_po,
      COALESCE(SUM(CASE WHEN status='ordered' THEN total END),0) open_val FROM pur_orders`)!;
    return [{ key: 'pur.open', label: { en: 'Open purchase orders', ar: 'أوامر شراء مفتوحة' }, value: r.open_po, format: 'int', icon: 'cart' }];
  },
  seed(ctx) {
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
