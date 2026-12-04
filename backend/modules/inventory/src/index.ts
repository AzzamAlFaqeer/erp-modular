import { HttpError, badRequest, enumOpts, field, notFound, patchRecord, round2 } from '@erp/core';
import type { AppContext, ModuleManifest } from '@erp/core';
import type { InventoryApi } from '@erp/contracts';

const LEDGER_LOCK = () => 'The stock ledger is read-only. Use a stock adjustment instead.';

function move(ctx: AppContext, productId: number, qty: number, kind: 'in' | 'out' | 'adjust', ref: string, note = '') {
  ctx.db.run(
    `UPDATE inv_products SET on_hand = ROUND(on_hand + ?, 4) WHERE id = ?`, qty, productId);
  ctx.db.run(
    `INSERT INTO inv_stock_moves (product_id, qty, kind, ref, note, date) VALUES (?,?,?,?,?,?)`,
    productId, qty, kind, ref, note, ctx.today());
}

export const inventory: ModuleManifest = {
  name: 'inventory',
  label: { en: 'Inventory', ar: 'المخزون' },
  dependsOn: [],
  roles: ['warehouse', 'sales'],
  menu: [
    { key: 'inv-products', path: '/inventory/products', icon: 'inventory', label: { en: 'Products', ar: 'المنتجات' } },
    { key: 'inv-moves', path: '/inventory/stock_moves', icon: 'swap', label: { en: 'Stock moves', ar: 'حركة المخزون' } },
  ],
  resources: [
    {
      name: 'products', table: 'inv_products', label: { en: 'Product', ar: 'منتج' },
      searchable: ['sku', 'name', 'category'], sort: 'name',
      fields: [
        field('sku', 'string', 'SKU', 'رمز المنتج', { required: true, list: true }),
        field('name', 'string', 'Name', 'الاسم', { required: true, list: true }),
        field('category', 'string', 'Category', 'الفئة', { list: true }),
        field('uom', 'string', 'Unit', 'الوحدة', { default: 'pcs' }),
        field('price', 'money', 'Sale price', 'سعر البيع', { required: true, list: true }),
        field('cost', 'money', 'Cost (avg)', 'التكلفة (متوسط)', { default: 0 }),
        field('on_hand', 'number', 'On hand', 'الكمية المتوفرة', { readOnly: true, default: 0, list: true }),
        field('reorder_level', 'int', 'Reorder level', 'حد إعادة الطلب', { default: 5 }),
      ],
      hooks: {
        validate(rec, _l, ctx, existing) {
          if (Number(rec.price) < 0 || Number(rec.cost) < 0) throw badRequest('Price and cost cannot be negative');
          const dup = ctx.db.get('SELECT id FROM inv_products WHERE sku = ? AND id != ?', rec.sku, existing?.id ?? 0);
          if (dup) throw new HttpError(409, `SKU ${rec.sku} already exists`);
        },
      },
      actions: [],
    },
    {
      name: 'stock_moves', table: 'inv_stock_moves', label: { en: 'Stock move', ar: 'حركة مخزون' },
      noCreate: true, noDelete: true, sort: 'id',
      fields: [
        field('date', 'date', 'Date', 'التاريخ', { list: true }),
        field('product_id', 'ref', 'Product', 'المنتج', { list: true, ref: { path: '/inventory/products', label: 'name' } }),
        field('qty', 'number', 'Qty', 'الكمية', { list: true }),
        field('kind', 'enum', 'Type', 'النوع', { list: true, options: enumOpts(['in', 'In', 'دخول'], ['out', 'Out', 'خروج'], ['adjust', 'Adjustment', 'تسوية']) }),
        field('ref', 'string', 'Reference', 'المرجع', { list: true }),
        field('note', 'string', 'Note', 'ملاحظة'),
      ],
      hooks: { lockedReason: LEDGER_LOCK },
    },
  ],
  services(ctx) {
    const api: InventoryApi = {
      getProduct(id) {
        const p = ctx.db.get('SELECT * FROM inv_products WHERE id = ?', id);
        return p && { id: p.id, sku: p.sku, name: p.name, price: p.price, cost: p.cost, onHand: p.on_hand };
      },
      available: (id) => ctx.db.get('SELECT on_hand FROM inv_products WHERE id = ?', id)?.on_hand ?? 0,
    };
    ctx.services.register('inventory', api);
  },
  routes(ctx, router) {
    router.scoped('inventory').post('/adjust', (req) => {
      const { product_id, qty, note } = req.body;
      const q = Number(qty);
      if (!Number.isFinite(q) || q === 0) throw badRequest('qty must be a non-zero number');
      const p = ctx.db.get('SELECT * FROM inv_products WHERE id = ?', product_id);
      if (!p) throw notFound('Product not found');
      if (p.on_hand + q < 0) throw new HttpError(409, 'Adjustment would make stock negative');
      move(ctx, p.id, q, 'adjust', 'ADJ', note ?? '');
      ctx.bus.publish('inventory.stock.adjusted', { ref: `ADJ-${p.sku}`, note: note ?? '', value: round2(q * p.cost) });
      return { ok: true, on_hand: round2(p.on_hand + q) };
    });
  },
  subscriptions(ctx) {
    // A confirmed sale takes stock out and tells accounting what the goods cost.
    ctx.bus.subscribe('sales.order.confirmed', 'inventory.deduct', (e) => {
      let cogs = 0;
      for (const l of e.lines) {
        const p = ctx.db.get('SELECT cost FROM inv_products WHERE id = ?', l.productId);
        if (!p) continue;
        move(ctx, l.productId, -l.qty, 'out', e.number);
        cogs += l.qty * p.cost;
      }
      ctx.bus.publish('inventory.stock.deducted', { orderNumber: e.number, costOfGoods: round2(cogs) });
    });
    // A posted sales return puts the goods back at the current average cost and tells accounting the cost value.
    ctx.bus.subscribe('sales.return.posted', 'inventory.restock', (e) => {
      let cogs = 0;
      for (const l of e.lines) {
        const p = ctx.db.get('SELECT cost FROM inv_products WHERE id = ?', l.productId);
        if (!p) continue;
        move(ctx, l.productId, l.qty, 'in', e.number, `Return of ${e.orderNumber}`);
        cogs += l.qty * p.cost;
      }
      ctx.bus.publish('inventory.stock.returned', { returnNumber: e.number, orderNumber: e.orderNumber, costOfGoods: round2(cogs) });
    });
    // A received purchase brings stock in and updates the weighted-average cost.
    ctx.bus.subscribe('purchasing.order.received', 'inventory.receive', (e) => {
      let value = 0;
      for (const l of e.lines) {
        const p = ctx.db.get('SELECT on_hand, cost FROM inv_products WHERE id = ?', l.productId);
        if (!p) continue;
        const base = Math.max(p.on_hand, 0);
        const newCost = base + l.qty > 0 ? round2((base * p.cost + l.qty * l.unitPrice) / (base + l.qty)) : l.unitPrice;
        patchRecord(ctx.db, 'inv_products', l.productId, { cost: newCost });
        move(ctx, l.productId, l.qty, 'in', e.number);
        value += l.qty * l.unitPrice;
      }
      ctx.bus.publish('inventory.stock.received', { orderNumber: e.number, value: round2(value) });
    });
  },
  kpis(ctx) {
    const r = ctx.db.get(`SELECT COUNT(*) n, COALESCE(SUM(on_hand*cost),0) v,
      COALESCE(SUM(CASE WHEN on_hand <= reorder_level THEN 1 ELSE 0 END),0) low FROM inv_products`)!;
    return [
      { key: 'inv.value', label: { en: 'Stock value', ar: 'قيمة المخزون' }, value: round2(r.v), format: 'money', icon: 'inventory' },
      { key: 'inv.low', label: { en: 'Low stock items', ar: 'أصناف قاربت النفاد' }, value: r.low, format: 'int', icon: 'warning' },
    ];
  },
  seed(ctx) {
    const items: [string, string, string, number, number, number][] = [
      ['LAP-001', 'Business Laptop 15"', 'Electronics', 3200, 2500, 12],
      ['MON-024', 'Monitor 24"', 'Electronics', 650, 480, 25],
      ['KBD-010', 'Wireless Keyboard', 'Accessories', 120, 70, 40],
      ['MOU-011', 'Wireless Mouse', 'Accessories', 70, 38, 60],
      ['CHR-300', 'Ergonomic Chair', 'Furniture', 900, 610, 8],
      ['DSK-200', 'Standing Desk', 'Furniture', 1800, 1250, 3],
    ];
    for (const [sku, name, cat, price, cost, qty] of items) {
      const id = ctx.db.run(`INSERT INTO inv_products (sku,name,category,uom,price,cost,on_hand,reorder_level) VALUES (?,?,?,?,?,?,0,5)`,
        sku, name, cat, 'pcs', price, cost).id;
      move(ctx, id, qty, 'in', 'OPENING', 'Opening stock (demo data)');
    }
  },
};
